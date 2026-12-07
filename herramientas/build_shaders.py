#!/usr/bin/env python3
"""Empaqueta filtros de imagen (shaders) de libretro/glsl-shaders en el formato de EmulatorJS:
 addons/emulatorjs/shaders/extra.js  -> window.EJSShaderPack = {shaders:{clave:{shader,resources}}}
 y añade la lista (clave, nombre, categoría) al manifiesto.  Uso: build_shaders.py RUTA/glsl-shaders addons/emulatorjs [lista.json]"""
import base64, json, os, re, sys
REPO, OUT = sys.argv[1], sys.argv[2]
LIST = json.load(open(sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(__file__), 'shader_list.json'), encoding='utf-8'))

def parse_preset(path):
    """devuelve (líneas del preset, [(clave, ruta_relativa_al_preset, es_binario)])"""
    text = open(path, encoding='utf-8', errors='replace').read().replace('\r\n', '\n')
    out = []; refs = []
    keys = {}
    for line in text.split('\n'):
        m = re.match(r'^\s*([A-Za-z_0-9]+)\s*=\s*"?([^"]*)"?\s*$', line)
        if m: keys[m.group(1)] = m.group(2)
    texnames = [t for t in (keys.get('textures', '').split(';')) if t]
    for line in text.split('\n'):
        m = re.match(r'^\s*([A-Za-z_0-9]+)\s*=\s*"?([^"]*)"?\s*$', line)
        if m and (re.fullmatch(r'shader\d+', m.group(1)) or m.group(1) in texnames):
            refs.append((m.group(1), m.group(2), m.group(1) in texnames))
    return text, refs


def split_args(body):
    """separa por comas de primer nivel (respeta paréntesis/corchetes)"""
    out, depth, cur = [], 0, ''
    for ch in body:
        if ch in '([': depth += 1
        elif ch in ')]': depth -= 1
        if ch == ',' and depth == 0: out.append(cur.strip()); cur = ''
        else: cur += ch
    if cur.strip(): out.append(cur.strip())
    return out

ARR = re.compile(r'(?P<const>\bconst\s+)?(?P<type>\b(?:float|vec2|vec3|vec4|int|ivec2)\b)\s+(?P<name>\w+)\s*\[\s*(?P<n>\w*)\s*\]\s*=\s*(?P=type)\s*\[\s*\w*\s*\]\s*\(', re.S)

def es1_compat(data):
    """El motor compila los filtros como GLSL ES 1.00 (WebGL1/2): se quita «#version» y se reescriben los inicializadores
    de arreglos (float a[3] = float[](..)) que solo existen en ES 3.00 / GLSL 1.20+."""
    t = data.decode('utf-8', 'replace')
    t = re.sub(r'^[ \t]*#version[^\n]*\r?\n?', '', t, flags=re.M)
    deferred = []
    pos = 0; res = ''; depth = 0
    while True:
        m = ARR.search(t, pos)
        if not m: res += t[pos:]; break
        chunk = t[pos:m.start()]
        depth += chunk.count('{') - chunk.count('}')
        res += chunk
        # cierra paréntesis del constructor
        i = m.end(); d = 1
        while d and i < len(t):
            if t[i] == '(': d += 1
            elif t[i] == ')': d -= 1
            i += 1
        body = t[m.end():i - 1]
        j = i
        while j < len(t) and t[j] in ' \t': j += 1
        if j >= len(t) or t[j] != ';': res += t[m.start():i]; pos = i; continue
        vals = split_args(body)
        n = m.group('n') or str(len(vals))
        decl = '%s %s[%s];' % (m.group('type'), m.group('name'), n)
        assigns = ' '.join('%s[%d]=%s;' % (m.group('name'), k, v) for k, v in enumerate(vals))
        if depth == 0:
            res += decl; deferred.append(assigns)
        else:
            res += decl + ' ' + assigns
        depth += 0
        pos = j + 1
    if deferred:
        mm = list(re.finditer(r'void\s+main\s*\(\s*(?:void)?\s*\)\s*\{', res))
        if mm: k = mm[-1].end(); res = res[:k] + ' ' + ' '.join(deferred) + ' ' + res[k:]
        else: print('AVISO: sin main() para inicializar arreglos')
    return res.encode('utf-8')

shaders = {}; meta = []; total = 0
for it in LIST:
    key, label, cat, rel = it['key'], it['label'], it['cat'], it['preset']
    pp = os.path.join(REPO, rel)
    if not os.path.exists(pp): print('FALTA', rel); continue
    text, refs = parse_preset(pp)
    base = os.path.dirname(pp); resources = []; new = text
    for k, r, binary in refs:
        fp = os.path.normpath(os.path.join(base, r))
        if not os.path.exists(fp): raise SystemExit('falta %s (en %s)' % (r, rel))
        flat = key + '__' + os.path.basename(r)
        data = open(fp, 'rb').read()
        if not binary and re.search(rb'^\s*#include', data, re.M): print('AVISO: #include en', fp)
        if not binary:
            # el motor compila en WebGL (GLSL ES): él mismo añade la cabecera de versión; una línea «#version 130» propia rompe la compilación
            data = es1_compat(data)
        resources.append({'name': flat, 'type': 'base64', 'value': base64.b64encode(data).decode('ascii')})
        new = re.sub(r'(^\s*%s\s*=\s*)"?%s"?' % (re.escape(k), re.escape(r)), lambda m: m.group(1) + '"' + flat + '"', new, flags=re.M)
        total += len(data)
    shaders[key] = {'shader': {'type': 'text', 'value': new}, 'resources': resources}
    meta.append({'key': key, 'label': label, 'cat': cat})
os.makedirs(os.path.join(OUT, 'shaders'), exist_ok=True)
with open(os.path.join(OUT, 'shaders', 'extra.js'), 'w', encoding='utf-8') as fh:
    fh.write('/* Filtros de imagen de libretro/glsl-shaders (licencias de cada autor: GPL/MIT/dominio público; ver README del repositorio) */\n')
    fh.write('window.EJSShaderPack=%s;\n' % json.dumps({'shaders': shaders}, ensure_ascii=False))
# manifiesto
mp = os.path.join(OUT, 'manifest.js'); man = json.loads(open(mp, encoding='utf-8').read()[len('window.EJSManifest='):].rstrip().rstrip(';'))
man['shaderPack'] = 'shaders/extra.js'; man['shaderMeta'] = meta
man['shaders'] = [s for s in man['shaders'] if s not in shaders] + [m['key'] for m in meta]
json.dump(man, open(os.path.join(OUT, 'cores.json'), 'w'), indent=1)
open(mp, 'w', encoding='utf-8').write('window.EJSManifest=%s;\n' % json.dumps(man))
print('filtros añadidos:', len(meta), '| bytes de código GLSL:', total)
