#!/usr/bin/env python3
"""Lee libretro-database/dat/System.dat y escribe addons/games/retro/db/bios.js (nombre, tamaño y CRC32 de cada BIOS conocida).
Uso: build_bios.py RUTA/System.dat salida.js"""
import json, re, sys
src, out = sys.argv[1], sys.argv[2]
sections, cur = [], None
for line in open(src, encoding='utf-8', errors='replace'):
    m = re.match(r'^\s*comment "(.*)"\s*$', line)
    if m and m.group(1) not in ('System',) and not m.group(1).startswith('System, firmware'):
        cur = [m.group(1), []]; sections.append(cur); continue
    m = re.match(r'^\s*rom \( name (.+?) size (\d+) crc ([0-9A-Fa-f]+)', line)
    if m and cur is not None:
        cur[1].append([m.group(1).strip('"'), int(m.group(2)), m.group(3).upper()])
sections = [s for s in sections if s[1]]
n = sum(len(s[1]) for s in sections)
with open(out, 'w', encoding='utf-8') as fh:
    fh.write('/* BIOS y firmware conocidos (libretro-database, System.dat): sirven solo para VERIFICAR los archivos que tú aportes; no se incluye ninguna BIOS. */\n')
    fh.write('window.AdminAddonsRetro=window.AdminAddonsRetro||{};window.AdminAddonsRetro.biosDB=%s;\n' % json.dumps(sections, ensure_ascii=False, separators=(',', ':')))
print('secciones', len(sections), 'entradas', n)
