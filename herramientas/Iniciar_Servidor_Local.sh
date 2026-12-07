#!/bin/sh
cd "$(dirname "$0")"
if command -v python3 >/dev/null 2>&1; then exec python3 Iniciar_Servidor_Local.py; fi
if command -v node >/dev/null 2>&1; then exec node Iniciar_Servidor_Local.js; fi
echo "Instala Python 3 o Node.js para usar el servidor local."
