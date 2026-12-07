#!/usr/bin/env python3
"""Extractor mínimo de .7z (LZMA / LZMA2 / Copy) solo con la biblioteca estándar. Uso: un7z.py archivo.7z carpeta_destino"""
import sys, os, struct, lzma, zlib

def rd_num(b, i):
    first = b[i]; i += 1; mask = 0x80; v = 0
    for k in range(8):
        if first & mask == 0:
            hi = first & (mask - 1)
            return v | (hi << (8 * k)), i
        v |= b[i] << (8 * k); i += 1; mask >>= 1
    return v, i

class R:
    def __init__(s, b): s.b = b; s.i = 0
    def byte(s): v = s.b[s.i]; s.i += 1; return v
    def num(s): v, s.i = rd_num(s.b, s.i); return v
    def take(s, n): v = s.b[s.i:s.i + n]; s.i += n; return v
    def bits(s, n):
        out = []; mask = 0; cur = 0
        for k in range(n):
            if mask == 0: cur = s.byte(); mask = 0x80
            out.append(bool(cur & mask)); mask >>= 1
        return out
    def digests(s, n):
        allok = s.byte()
        d = [True] * n if allok else s.bits(n)
        crc = []
        for x in d: crc.append(struct.unpack('<I', s.take(4))[0] if x else None)
        return crc

def read_streams(r):
    pack_pos = 0; pack_sizes = []; folders = []; unpack = []; subs = None
    while True:
        t = r.byte()
        if t == 0: break
        if t == 6:
            pack_pos = r.num(); n = r.num()
            while True:
                t2 = r.byte()
                if t2 == 0: break
                if t2 == 9: pack_sizes = [r.num() for _ in range(n)]
                elif t2 == 0x0A: r.digests(n)
        elif t == 7:
            assert r.byte() == 0x0B
            nf = r.num(); assert r.byte() == 0
            for _ in range(nf):
                nc = r.num(); coders = []; tin = tout = 0
                for _c in range(nc):
                    fl = r.byte(); idsz = fl & 15; cid = bytes(r.take(idsz)); ni = no = 1
                    if fl & 0x10: ni = r.num(); no = r.num()
                    props = bytes(r.take(r.num())) if fl & 0x20 else b''
                    coders.append((cid, ni, no, props)); tin += ni; tout += no
                nb = tout - 1; binds = [(r.num(), r.num()) for _ in range(nb)]
                np_ = tin - nb
                packed = [r.num() for _ in range(np_)] if np_ > 1 else None
                folders.append({'coders': coders, 'binds': binds, 'packed': packed, 'tout': tout})
            assert r.byte() == 0x0C
            for f in folders: f['sizes'] = [r.num() for _ in range(f['tout'])]
            while True:
                t2 = r.byte()
                if t2 == 0: break
                if t2 == 0x0A:
                    crcs = r.digests(nf)
                    for f, c in zip(folders, crcs): f['crc'] = c
        elif t == 8:
            n_each = [1] * len(folders); sizes = None
            while True:
                t2 = r.byte()
                if t2 == 0: break
                if t2 == 0x0D: n_each = [r.num() for _ in folders]
                elif t2 == 9:
                    sizes = []
                    for f, n in zip(folders, n_each):
                        if n == 0: continue
                        tot = 0
                        for _ in range(n - 1): s_ = r.num(); sizes.append(s_); tot += s_
                        sizes.append(out_size(f) - tot)
                elif t2 == 0x0A:
                    cnt = sum(1 if (len(folders) and folders[i].get('crc') is not None and n_each[i] == 1) else n_each[i] for i in range(len(folders)))
                    unk = sum(n_each[i] if not (n_each[i] == 1 and folders[i].get('crc') is not None) else 0 for i in range(len(folders)))
                    r.digests(unk)
            if sizes is None:
                sizes = [out_size(f) for f in folders for _ in range(1)]
            subs = (n_each, sizes)
    return pack_pos, pack_sizes, folders, subs

def out_size(f):
    bound_out = {o for _, o in f['binds']}
    for k in range(f['tout']):
        if k not in bound_out: return f['sizes'][k]
    return f['sizes'][-1]

def decoder(coder):
    cid, ni, no, props = coder
    if cid == b'\x21':
        b = props[0]; dsz = (2 | (b & 1)) << (b // 2 + 11) if b < 40 else 0xFFFFFFFF
        return lzma.LZMADecompressor(lzma.FORMAT_RAW, filters=[{'id': lzma.FILTER_LZMA2, 'dict_size': dsz}])
    if cid == b'\x03\x01\x01':
        d = props[0]; lc = d % 9; d //= 9; lp = d % 5; pb = d // 5; dsz = struct.unpack('<I', props[1:5])[0]
        return lzma.LZMADecompressor(lzma.FORMAT_RAW, filters=[{'id': lzma.FILTER_LZMA1, 'dict_size': max(dsz, 4096), 'lc': lc, 'lp': lp, 'pb': pb}])
    if cid == b'\x00':
        class C:
            eof = False
            def decompress(s, d, max_length=-1): return d
        return C()
    raise SystemExit('códec no soportado: %s' % cid.hex())

def decode_folder(fh, base, f, packsize, out_cb):
    assert len(f['coders']) == 1, 'cadena de códecs no soportada'
    dec = decoder(f['coders'][0]); fh.seek(base); left = packsize; total = 0
    while left > 0:
        chunk = fh.read(min(1 << 20, left)); left -= len(chunk)
        data = dec.decompress(chunk)
        if data: out_cb(data)
        while not getattr(dec, 'needs_input', True) and not getattr(dec, 'eof', True):
            data = dec.decompress(b'')
            if not data: break
            out_cb(data)

def main(path, dest):
    fh = open(path, 'rb'); sig = fh.read(32)
    assert sig[:6] == b"7z\xbc\xaf'\x1c", 'no es .7z'
    off, size = struct.unpack('<QQ', sig[12:28]); fh.seek(32 + off); hdr = fh.read(size)
    r = R(hdr)
    if r.byte() == 0x17:
        pp, ps, folders, subs = read_streams(r)
        buf = bytearray(); fh.seek(32 + pp)
        decode_folder(fh, 32 + pp, folders[0], ps[0], buf.extend)
        r = R(bytes(buf)); assert r.byte() == 0x01
    streams = None; files = []
    while True:
        t = r.byte()
        if t == 0: break
        if t == 4: streams = read_streams(r)
        elif t == 5:
            n = r.num(); empty = [False] * n; emptyfile = None
            while True:
                t2 = r.byte()
                if t2 == 0: break
                sz = r.num(); end = r.i + sz
                if t2 == 0x0E: empty = r.bits(n)
                elif t2 == 0x0F: emptyfile = r.bits(sum(empty))
                elif t2 == 0x11:
                    assert r.byte() == 0
                    raw = bytes(r.b[r.i:end]).decode('utf-16-le').split('\x00')[:n]
                    files = raw
                r.i = end
            info = (empty, emptyfile)
    pp, ps, folders, subs = streams
    n_each, sizes = subs
    names = files; empty, emptyfile = info
    # lista de entradas con datos
    data_names = [nm for nm, e in zip(names, empty) if not e]
    # crear directorios y archivos vacíos
    k = 0
    for nm, e in zip(names, empty):
        full = os.path.join(dest, nm)
        if e:
            if emptyfile and emptyfile[k]: os.makedirs(os.path.dirname(full) or '.', exist_ok=True); open(full, 'wb').close()
            else: os.makedirs(full, exist_ok=True)
            k += 1
    pos = 0; si = 0; base = 32 + pp
    for fi, f in enumerate(folders):
        cnt = n_each[fi]; targets = list(zip(data_names[si:si + cnt], sizes[si:si + cnt])); si += cnt
        state = {'t': 0, 'cur': None, 'left': 0}
        def nxt():
            if state['cur']: state['cur'].close(); state['cur'] = None
            if state['t'] >= len(targets): return False
            nm, sz = targets[state['t']]; state['t'] += 1
            full = os.path.join(dest, nm); os.makedirs(os.path.dirname(full) or '.', exist_ok=True)
            state['cur'] = open(full, 'wb'); state['left'] = sz; return True
        nxt()
        def out(data):
            mv = memoryview(data)
            while len(mv):
                while state['cur'] is not None and state['left'] == 0: nxt()
                if state['cur'] is None: return
                n = min(len(mv), state['left']); state['cur'].write(mv[:n]); state['left'] -= n; mv = mv[n:]
        decode_folder(fh, base, f, ps[fi], out)
        while state['cur'] is not None: 
            if state['left'] == 0 and not nxt(): break
            elif state['left'] > 0: break
        if state['cur']: state['cur'].close()
        base += ps[fi]
    print('extraído:', len(names), 'entradas')

if __name__ == '__main__': main(sys.argv[1], sys.argv[2])
