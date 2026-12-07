#!/usr/bin/env python3
"""Servidor local mínimo para jugar PSP (y usar los núcleos multihilo) en el emulador.

Por qué existe: PPSSPP (PSP) y los núcleos «-thread-» exigen que el navegador active el modo «aislado»
(cabeceras COOP/COEP), y eso no es posible abriendo el HTML con doble clic. Este programa sirve la carpeta del
sistema SOLO en tu equipo (127.0.0.1, nadie más en la red lo ve) y añade esas cabeceras.

Uso: doble clic en Iniciar_Servidor_Local.bat (Windows) o `python3 Iniciar_Servidor_Local.py`.
Deja la ventana abierta mientras juegas; ciérrala (o Ctrl+C) para detenerlo.

IMPORTANTE: el navegador guarda los datos (inventario, usuarios, partidas) POR DIRECCIÓN. Lo que guardaste abriendo el HTML con
doble clic NO aparece en http://127.0.0.1:PUERTO y al revés. Por eso el puerto es fijo (8765) y se avisa si hubo que cambiarlo."""
import http.server, os, socket, socketserver, sys, threading, webbrowser

AQUI = os.path.dirname(os.path.abspath(__file__))
RAIZ = os.path.dirname(AQUI) if os.path.basename(AQUI).lower() in ('herramientas', 'tools') else AQUI
PUERTO = int(os.environ.get('PUERTO', '8765'))
PAGINA = next((f for f in sorted(os.listdir(RAIZ)) if f.lower().endswith('.html') and f.lower().startswith('sistema')), None) \
    or next((f for f in sorted(os.listdir(RAIZ)) if f.lower().endswith('.html')), '')


class Manejador(http.server.SimpleHTTPRequestHandler):
    extensions_map = dict(http.server.SimpleHTTPRequestHandler.extensions_map)
    extensions_map.update({'.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json',
                           '.data': 'application/octet-stream', '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml'})

    def __init__(self, *a, **k):
        super().__init__(*a, directory=RAIZ, **k)

    def end_headers(self):
        self.send_header('Cross-Origin-Opener-Policy', 'same-origin')
        self.send_header('Cross-Origin-Embedder-Policy', 'require-corp')
        self.send_header('Cross-Origin-Resource-Policy', 'same-origin')
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, fmt, *args):      # silencioso: solo errores
        if args and str(args[1]).startswith(('4', '5')):
            sys.stderr.write('  ! %s %s\n' % (args[0], args[1]))


class Servidor(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def abrir():
    for p in range(PUERTO, PUERTO + 11):
        try:
            return Servidor(('127.0.0.1', p), Manejador), p
        except OSError:
            continue
    return None, 0


if __name__ == '__main__':
    srv, port = abrir()
    if not srv:
        print('No pude abrir ningún puerto entre %d y %d. Cierra otros programas e inténtalo de nuevo.' % (PUERTO, PUERTO + 10)); input('Enter para salir'); sys.exit(1)
    url = 'http://127.0.0.1:%d/%s' % (port, PAGINA)
    print('=' * 64); print(' Servidor local listo (solo en tu equipo)'); print(' Carpeta : ' + RAIZ); print(' Dirección: ' + url)
    if port != PUERTO:
        print('\n AVISO: el puerto %d estaba ocupado y se usó el %d. Tus datos guardados en el puerto %d no aparecerán aquí.' % (PUERTO, port, PUERTO))
    print('\n Aviso: los datos guardados aquí NO son los del HTML abierto con doble clic.\n Deja esta ventana abierta mientras juegas. Ctrl+C para detener.'); print('=' * 64)
    if os.environ.get('NO_ABRIR') != '1':
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print('\nDetenido.')
