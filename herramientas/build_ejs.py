#!/usr/bin/env python3
"""Arma addons/emulatorjs/ a partir del paquete oficial EmulatorJS 4.2.3 (carpeta `data/`).
 data/  : cargador, motor, estilos, textos (para abrir por http/https)
 pack/  : motor y núcleos envueltos en .js (base64) para que funcionen con doble clic (file://)
Núcleos: cada uno en la variante que el motor pide por defecto (WebGL2 o «legacy») y, en los pesados,
también la multihilo. Grupos: principal (consolas) y extra (arcade, computadoras, etc.).
Uso: build_ejs2.py RUTA/data SALIDA_PRINCIPAL SALIDA_EXTRA
"""
import base64, json, os, shutil, sys, hashlib, re
SRC, OUT, OUTX = sys.argv[1], sys.argv[2], sys.argv[3]
MAIN = ['fceumm','nestopia','snes9x','gambatte','mgba','mupen64plus_next','pcsx_rearmed','mednafen_psx_hw','melonds','desmume','desmume2015',
        'genesis_plus_gx','picodrive','smsplus','mednafen_pce','stella2014','prosystem','handy','virtualjaguar','mednafen_ngp','mednafen_wswan',
        'beetle_vb','yabause','opera','gearcoleco','a5200','mednafen_pcfx','ppsspp']
THREADS = ['mupen64plus_next','pcsx_rearmed','melonds','ppsspp']          # variante multihilo incluida
THREAD_ONLY = ['ppsspp','dosbox_pure']
reports = {}
for f in os.listdir(SRC + '/cores/reports'):
    reports[f[:-5]] = json.load(open(os.path.join(SRC, 'cores/reports', f)))
allcores = sorted(reports)
EXTRA = [c for c in allcores if c not in MAIN]

def b64(path):
    with open(path, 'rb') as fh: return base64.b64encode(fh.read()).decode('ascii')

def variant(core):
    o = reports[core].get('options') or {}
    return '' if (o.get('defaultWebGL2') or o.get('requireThreads')) else '-legacy'

def files_for(core):
    v = variant(core); out = []
    if core not in THREAD_ONLY: out.append('%s%s-wasm.data' % (core, v))
    if core in THREADS or core in THREAD_ONLY: out.append('%s-thread%s-wasm.data' % (core, v))
    return out

for o in (OUT, OUTX):
    if os.path.exists(o): shutil.rmtree(o)
    os.makedirs(o + '/pack/cores')
os.makedirs(OUT + '/data/localization'); os.makedirs(OUT + '/data/compression')

# --- data/
for f in ['loader.js', 'emulator.min.js', 'emulator.min.css', 'version.json']:
    shutil.copy(os.path.join(SRC, f), OUT + '/data/' + f)
LOC = ['es-ES.json', 'en-US.json', 'pt-BR.json']
for f in LOC: shutil.copy(os.path.join(SRC, 'localization', f), OUT + '/data/localization/' + f)
for f in ['extract7z.js', 'extractzip.js', 'libunrar.js', 'libunrar.wasm']:
    shutil.copy(os.path.join(SRC, 'compression', f), OUT + '/data/compression/' + f)

# --- pack/engine.js
with open(OUT + '/pack/engine.js', 'w', encoding='utf-8') as fh:
    fh.write('/* EmulatorJS 4.2.3 · recursos auxiliares empaquetados (GPL-3.0) */\n(function(){var P=window.EJSPack=window.EJSPack||{};\n')
    for name, path in [('extract7z.js','compression/extract7z.js'),('extractzip.js','compression/extractzip.js'),('libunrar.js','compression/libunrar.js'),
                       ('libunrar.wasm','compression/libunrar.wasm'),('es-ES','localization/es-ES.json'),('en-US','localization/en-US.json'),('pt-BR','localization/pt-BR.json')]:
        fh.write('P[%s]=%s;\n' % (json.dumps(name), json.dumps(b64(os.path.join(SRC, path)))))
    fh.write('})();\n')

# --- núcleos
entries = []; sizes = {'main': 0, 'extra': 0}
def emit(core, group):
    dest = OUT if group == 'main' else OUTX
    for fn in files_for(core):
        p = os.path.join(SRC, 'cores', fn)
        if not os.path.exists(p): raise SystemExit('falta ' + fn)
        with open(dest + '/pack/cores/' + fn[:-5] + '.js', 'w') as fh:
            fh.write('(window.EJSPack=window.EJSPack||{})[%s]=%s;\n' % (json.dumps(fn), json.dumps(b64(p))))
        sizes[group] += os.path.getsize(p)
        entries.append({'file': fn, 'name': core, 'thread': '-thread-' in fn, 'legacy': '-legacy' in fn, 'bytes': os.path.getsize(p), 'group': group,
                        'sha1': hashlib.sha1(open(p, 'rb').read()).hexdigest()[:12]})
for c in MAIN: emit(c, 'main')
for c in EXTRA: emit(c, 'extra')
# datos de PPSSPP (fuentes y recursos que necesita el núcleo)
ap = os.path.join(SRC, 'cores/ppsspp-assets.zip')
with open(OUT + '/pack/cores/ppsspp-assets.js', 'w') as fh:
    fh.write('(window.EJSPack=window.EJSPack||{})["ppsspp-assets.zip"]=%s;\n' % json.dumps(b64(ap)))
sizes['main'] += os.path.getsize(ap)
entries.append({'file': 'ppsspp-assets.zip', 'name': 'ppsspp', 'thread': False, 'legacy': False, 'bytes': os.path.getsize(ap), 'group': 'main', 'assets': True})

shaders = ['disabled'] + re.findall(r'^    "([^"]+)":', open(os.path.join(SRC, 'src/shaders.js'), encoding='utf-8').read(), re.M)
man = {'engine': 'EmulatorJS', 'version': '4.2.3', 'shaders': shaders, 'source': 'https://github.com/EmulatorJS/EmulatorJS/releases/tag/v4.2.3',
       'reports': {c: {'options': reports[c].get('options') or {}, 'buildStart': reports[c].get('buildStart')} for c in allcores},
       'threadOnly': THREAD_ONLY, 'cores': [e for e in entries if e['group'] == 'main']}
manx = dict(man); manx['cores'] = entries
for dest, m in ((OUT, man), (OUTX, manx)):
    json.dump(m, open(dest + '/cores.json', 'w'), indent=1)
    with open(dest + '/manifest.js', 'w') as fh: fh.write('window.EJSManifest=%s;\n' % json.dumps(m))
LIC = os.path.join(os.path.dirname(os.path.abspath(SRC)), 'LICENSE')      # el LICENSE del paquete de EmulatorJS, junto a la carpeta data/
for d in (OUT, OUTX): shutil.copy(LIC, d + '/LICENSE-EmulatorJS.txt')
print('principal: %d archivos, %.1f MB | extra: %d archivos, %.1f MB' % (sum(1 for e in entries if e['group']=='main'), sizes['main']/1e6, sum(1 for e in entries if e['group']=='extra'), sizes['extra']/1e6))
