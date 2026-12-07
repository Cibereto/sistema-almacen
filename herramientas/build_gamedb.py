#!/usr/bin/env python3
"""Genera las bases de datos del emulador a partir de libretro-database:
  db/id-<consola>.js   CRC32 (cartuchos) o número de serie (discos) -> nombre oficial + región
  db/cht-<consola>.js  trucos por juego (códigos tal cual los usa cada núcleo)
Los archivos son scripts que definen window.AAREtroDB.<clave> = {z: base64(deflate-raw(JSON))}; el navegador los
descomprime con DecompressionStream, así que funcionan con doble clic (file://).
Uso: build_gamedb.py RUTA/libretro-database SALIDA/db [id|cht|all]"""
import base64, json, os, re, sys, zlib, unicodedata
REPO, OUT = sys.argv[1], sys.argv[2]
WHAT = sys.argv[3] if len(sys.argv) > 3 else 'all'
os.makedirs(OUT, exist_ok=True)

# consola -> (lista de .dat, ¿serie?)
ID = {
 'nes':  (['no-intro/Nintendo - Nintendo Entertainment System.dat', 'headered/Nintendo - Nintendo Entertainment System.dat', 'no-intro/Nintendo - Family Computer Disk System.dat'], False),
 'snes': (['no-intro/Nintendo - Super Nintendo Entertainment System.dat', 'no-intro/Nintendo - Sufami Turbo.dat'], False),
 'gb':   (['no-intro/Nintendo - Game Boy.dat'], False),
 'gbc':  (['no-intro/Nintendo - Game Boy Color.dat'], False),
 'gba':  (['no-intro/Nintendo - Game Boy Advance.dat'], False),
 'n64':  (['no-intro/Nintendo - Nintendo 64.dat', 'no-intro/Nintendo - Nintendo 64DD.dat'], False),
 'nds':  (['no-intro/Nintendo - Nintendo DS.dat'], False),
 'md':   (['no-intro/Sega - Mega Drive - Genesis.dat', 'headered/Sega - Mega Drive - Genesis.dat'], False),
 'sms':  (['no-intro/Sega - Master System - Mark III.dat'], False),
 'gg':   (['no-intro/Sega - Game Gear.dat'], False),
 's32x': (['no-intro/Sega - 32X.dat'], False),
 'pce':  (['no-intro/NEC - PC Engine - TurboGrafx 16.dat', 'no-intro/NEC - PC Engine SuperGrafx.dat'], False),
 'a2600':(['no-intro/Atari - 2600.dat'], False),
 'a7800':(['no-intro/Atari - 7800.dat', 'headered/Atari - 7800.dat'], False),
 'lynx': (['no-intro/Atari - Lynx.dat', 'headered/Atari - Lynx.dat'], False),
 'jag':  (['no-intro/Atari - Jaguar.dat'], False),
 'ngp':  (['no-intro/SNK - Neo Geo Pocket.dat', 'no-intro/SNK - Neo Geo Pocket Color.dat'], False),
 'ws':   (['no-intro/Bandai - WonderSwan.dat', 'no-intro/Bandai - WonderSwan Color.dat'], False),
 'vb':   (['no-intro/Nintendo - Virtual Boy.dat'], False),
 'psx':  (['redump/Sony - PlayStation.dat'], True),
 'ps2':  (['redump/Sony - PlayStation 2.dat'], True),
 'psp':  (['redump/Sony - PlayStation Portable.dat'], True),
 'xbox': (['redump/Microsoft - Xbox.dat'], True),
 'dc':   (['redump/Sega - Dreamcast.dat'], True),
}
CHT = {  # consola -> carpetas de cht
 'nes': ['Nintendo - Nintendo Entertainment System', 'Nintendo - Family Computer Disk System'],
 'snes': ['Nintendo - Super Nintendo Entertainment System'], 'gb': ['Nintendo - Game Boy'], 'gbc': ['Nintendo - Game Boy Color'],
 'gba': ['Nintendo - Game Boy Advance'], 'n64': ['Nintendo - Nintendo 64', 'Nintendo - Nintendo 64 (Unreleased)'],
 'md': ['Sega - Mega Drive - Genesis'], 'sms': ['Sega - Master System - Mark III'], 'gg': ['Sega - Game Gear'],
 's32x': ['Sega - 32X'], 'pce': ['NEC - PC Engine - TurboGrafx 16', 'NEC - PC Engine SuperGrafx'],
 'psx': ['Sony - PlayStation'], 'nds': ['Nintendo - Nintendo DS'], 'psp': ['Sony - PlayStation Portable'],
 'lynx': ['Atari - Lynx'], 'jag': ['Atari - Jaguar'], 'ngp': ['SNK - Neo Geo Pocket', 'SNK - Neo Geo Pocket Color'], 'ws': ['Bandai - WonderSwan', 'Bandai - WonderSwan Color'], 'vb': ['Nintendo - Virtual Boy'],
}

def pack(obj):
    raw = json.dumps(obj, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    c = zlib.compressobj(9, zlib.DEFLATED, -15); z = c.compress(raw) + c.flush()
    return base64.b64encode(z).decode('ascii'), len(raw), len(z)

def write(key, obj, extra=None):
    b64, raw, z = pack(obj)
    fn = os.path.join(OUT, key + '.js')
    with open(fn, 'w', encoding='utf-8') as fh:
        fh.write('/* libretro-database (No-Intro / Redump / cht). Datos de referencia; cada nombre pertenece a sus autores. */\n')
        fh.write('(window.AAREtroDB=window.AAREtroDB||{})[%s]={z:"%s"};\n' % (json.dumps(key), b64))
    return raw, z, os.path.getsize(fn)

def parse_dat(path):
    t = open(path, encoding='utf-8', errors='replace').read()
    for m in re.finditer(r'^game \(\s*\n(.*?)^\)', t, re.S | re.M):
        blk = m.group(1)
        name = (re.search(r'^\s*name "(.*)"', blk, re.M) or [None, ''])[1]
        reg = (re.search(r'^\s*region "(.*)"', blk, re.M) or [None, ''])[1]
        ser = (re.search(r'^\s*serial "(.*)"', blk, re.M) or [None, ''])[1]
        roms = re.findall(r'rom \( name "(.*?)" size (\d+) crc ([0-9A-Fa-f]{8})(?: md5 [0-9A-Fa-f]+)?(?: sha1 [0-9A-Fa-f]+)?(?: serial "(.*?)")?', blk)
        yield name, reg, ser, roms

def norm_serial(s):
    return re.sub(r'[^A-Z0-9]', '', s.upper())

def build_id():
    tot = 0
    for key, (files, serial) in ID.items():
        names = []; nidx = {}; regs = []; ridx = {}
        rows = {}      # clave -> (idx nombre, idx región)
        extra = {}
        for rel in files:
            p = os.path.join(REPO, 'metadat', rel)
            if not os.path.exists(p): print('  (falta)', rel); continue
            for name, reg, ser, roms in parse_dat(p):
                if not name: continue
                ni = nidx.get(name)
                if ni is None: ni = nidx[name] = len(names); names.append(name)
                ri = ridx.get(reg)
                if ri is None: ri = ridx[reg] = len(regs); regs.append(reg)
                if serial:
                    ks = set()
                    for s in re.split(r'[,;/ ]+', ser or ''):
                        if s: ks.add(norm_serial(s))
                    for r in roms:
                        if len(r) > 3 and r[3]:
                            for s in re.split(r'[,;/ ]+', r[3]): 
                                if s: ks.add(norm_serial(s))
                    for k in ks:
                        if k and k not in rows: rows[k] = (ni, ri)
                else:
                    for r in roms:
                        k = r[2].upper()
                        if k not in rows: rows[k] = (ni, ri)
        keys = sorted(rows)
        obj = {'n': names, 'r': regs, 'k': keys, 'i': [rows[k][0] for k in keys], 'g': [rows[k][1] for k in keys], 's': 1 if serial else 0}
        raw, z, fs = write('id-' + key, obj)
        tot += fs
        print('id-%-6s entradas=%6d nombres=%6d  json=%7d  zip=%7d  js=%7d' % (key, len(keys), len(names), raw, z, fs))
    print('TOTAL id:', tot)

def norm_title(s):
    s = re.sub(r'\[[^\]]*\]', ' ', s)
    s = re.sub(r'\([^)]*\)', ' ', s)
    s = unicodedata.normalize('NFKD', s); s = ''.join(c for c in s if not unicodedata.combining(c)).lower()
    s = s.replace('&', ' and ')
    s = s.strip(' ,-')
    m = re.match(r'^(.*?), (the|a|an|le|la|les|el|los|las|der|die|das|il|lo)(?= - |: |$)(.*)$', s)
    if m: s = m.group(2) + ' ' + m.group(1) + m.group(3)
    return re.sub(r'[^a-z0-9]+', '', s)

REG_TAGS = [('usa', 'USA'), ('europe', 'Europe'), ('japan', 'Japan'), ('world', 'World'), ('germany', 'Germany'), ('france', 'France'), ('spain', 'Spain'), ('italy', 'Italy'), ('australia', 'Australia'), ('korea', 'Korea'), ('asia', 'Asia'), ('brazil', 'Brazil'), ('china', 'China'), ('netherlands', 'Netherlands'), ('sweden', 'Sweden'), ('canada', 'Canada'), ('russia', 'Russia'), ('taiwan', 'Taiwan')]
BR = {'JP': 'Japan', 'US': 'USA', 'EU': 'Europe', 'AS': 'Asia', 'KR': 'Korea', 'HK': 'Asia', 'UK': 'Europe', 'DE': 'Germany', 'FR': 'France', 'ES': 'Spain', 'IT': 'Italy', 'AU': 'Australia'}
def region_of(fn):
    m = re.search(r'\[(JP|US|EU|AS|KR|HK|UK|DE|FR|ES|IT|AU)\]', fn)
    if m: return BR[m.group(1)]
    low = fn.lower()
    for tag, name in REG_TAGS:
        if re.search(r'\((?:[^)]*, ?)?' + tag + r'(?:,[^)]*)?\)', low): return name
    return ''
def source_of(fn):
    m = re.findall(r'\(([^)]*)\)', fn)
    for x in m:
        if re.search(r'game ?buster|xploder|game ?shark|action replay|code ?breaker|game ?genie|pro action|par\b|cheat', x, re.I): return x
    return ''

def build_cht():
    tot = 0
    for key, dirs in CHT.items():
        games = []
        for d in dirs:
            base = os.path.join(REPO, 'cht', d)
            if not os.path.isdir(base): continue
            for fn in sorted(os.listdir(base)):
                if not fn.endswith('.cht'): continue
                t = open(os.path.join(base, fn), encoding='utf-8', errors='replace').read()
                items = []
                for m in re.finditer(r'cheat(\d+)_desc\s*=\s*"(.*?)"\s*\ncheat\1_code\s*=\s*"(.*?)"', t, re.S):
                    desc, code = m.group(2).strip(), m.group(3).strip()
                    if code: items.append([desc[:120], code])
                if not items: continue
                ms = re.search(r'\[([A-Z]{4}-\d{5})\]', fn)
                games.append([norm_title(fn[:-4]), fn[:-4], region_of(fn), source_of(fn), items] + ([ms.group(1).replace('-', '')] if ms else []))
        if not games: continue
        obj = {'g': games}
        raw, z, fs = write('cht-' + key, obj)
        tot += fs
        print('cht-%-6s juegos=%5d  json=%8d  zip=%8d  js=%8d' % (key, len(games), raw, z, fs))
    print('TOTAL cht:', tot)

if WHAT in ('id', 'all'): build_id()
if WHAT in ('cht', 'all'): build_cht()
