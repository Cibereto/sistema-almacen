/* Alternativa sin Python: node Iniciar_Servidor_Local.js (ver Iniciar_Servidor_Local.py para el porqué y los avisos). */
const http = require('http'), fs = require('fs'), path = require('path'), cp = require('child_process');
const AQUI = __dirname, RAIZ = /^(herramientas|tools)$/i.test(path.basename(AQUI)) ? path.dirname(AQUI) : AQUI;
const PUERTO = +(process.env.PUERTO || 8765);
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.wasm': 'application/wasm', '.data': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };
const htmls = fs.readdirSync(RAIZ).filter(f => /\.html$/i.test(f)).sort();
const PAGINA = htmls.find(f => /^sistema/i.test(f)) || htmls[0] || '';
const H = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'no-cache' };
const srv = http.createServer((req, res) => {
  let p; try { p = decodeURIComponent(req.url.split('?')[0]); } catch (e) { res.writeHead(400, H); return res.end('mal'); }
  if (p.endsWith('/')) p += 'index.html';
  const f = path.normalize(path.join(RAIZ, p));
  if (f !== RAIZ && !f.startsWith(RAIZ + path.sep)) { res.writeHead(403, H); return res.end('no'); }
  fs.stat(f, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404, H); return res.end('no encontrado'); }
    res.writeHead(200, Object.assign({ 'Content-Type': TIPOS[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Content-Length': st.size }, H));
    fs.createReadStream(f).pipe(res);
  });
});
let port = PUERTO;
srv.on('error', e => { if (e.code === 'EADDRINUSE' && port < PUERTO + 10) { port++; srv.listen(port, '127.0.0.1'); } else { console.log('No pude abrir el puerto: ' + e.message); process.exit(1); } });
srv.on('listening', () => {
  const url = 'http://127.0.0.1:' + port + '/' + PAGINA;
  console.log('='.repeat(64) + '\n Servidor local listo (solo en tu equipo)\n Carpeta  : ' + RAIZ + '\n Dirección: ' + url);
  if (port !== PUERTO) console.log('\n AVISO: el puerto ' + PUERTO + ' estaba ocupado y se usó el ' + port + '. Tus datos guardados en el otro puerto no aparecerán aquí.');
  console.log('\n Aviso: los datos guardados aquí NO son los del HTML abierto con doble clic.\n Deja esta ventana abierta mientras juegas. Ctrl+C para detener.\n' + '='.repeat(64));
  if (process.env.NO_ABRIR !== '1') { const c = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : (process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]]); try { cp.spawn(c[0], c[1], { stdio: 'ignore', detached: true }).unref(); } catch (e) { /* abre la dirección a mano */ } }
});
srv.listen(port, '127.0.0.1');
