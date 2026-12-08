/*
 * Sistema Almacén · v1.14 · Visor y editor de PDF (antes de cada carga)
 * ------------------------------------------------------------------
 * Cada vez que se carga un PDF en el sistema (Nota de entrada, Leer factura, Excel desde
 * factura, Salida manual…) primero se abre este editor:
 *   - Miniaturas: ordenar (arrastrar o ▲▼), girar y quitar páginas.
 *   - Ajustar: girar 90°, enderezar fino (−15° a 15°) y enderezado automático.
 *   - Recortar: dibujar el área útil o recorte automático de márgenes.
 *   - Imagen: brillo, contraste, escala de grises y blanco y negro (mejora el OCR).
 *   - OCR: reconoce el texto de la página o de todas (Windows OCR en las PC con el
 *     lanzador; ML Kit de Google en la APK) y lo incrusta en el PDF como texto
 *     invisible, para que el sistema lo lea perfecto.
 *   - Guardar: reemplaza el PDF que se abrió (en las PC, por el explorador propio).
 *     Guardar copia: crea "nombre (editado).pdf" junto al original (o lo descarga).
 *     Usar en el sistema: entrega el PDF editado a la función que lo pidió.
 * Las páginas sin cambios de imagen se copian tal cual (texto digital intacto); las que
 * se enderezan, se filtran o llevan OCR se convierten en imagen de alta resolución.
 */
(function () {
  'use strict';
  if (window.SistemaAlmacenEditorPdf) return;

  var BASE = (function () { try { return document.baseURI; } catch (e) { return location.href; } })();
  var PDFJS_URL = new URL('recursos/pdfjs/pdf.min.mjs', BASE).href;
  var WORKER_URL = new URL('recursos/pdfjs/pdf.worker.min.mjs', BASE).href;
  var FONTS_URL = new URL('recursos/pdfjs/standard_fonts/', BASE).href;
  var PDFLIB_URL = new URL('recursos/pdf-lib/pdf-lib.min.js', BASE).href;
  var MAX_PAGINAS = 80;
  var ESCALA_EXPORT = 2.5;     // ≈ 180 ppp para las páginas que se convierten en imagen
  var OCR_ANCHO = 2400;        // ancho de la imagen que se manda al OCR

  var revisados = typeof WeakSet === 'function' ? new WeakSet() : { has: function () { return false; }, add: function () {} };
  var pdfjs = null, pdfLibPromesa = null;

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function esPdf(f) { return f && (/\.pdf$/i.test(f.name || '') || f.type === 'application/pdf'); }
  function aceptaPdf(inp) { var a = String(inp.accept || '').toLowerCase(); return a.indexOf('pdf') >= 0; }
  function hayLanzador() { return /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(location.hostname) && location.protocol === 'http:'; }
  function ocrDisponible() { try { return !!(window.SistemaAlmacenEnlace && window.SistemaAlmacenEnlace.activo()); } catch (e) { return false; } }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function cargarPdfJs() {
    if (pdfjs) return pdfjs;
    if (location.protocol === 'file:') throw new Error('El editor de PDF necesita abrir el sistema con el acceso directo "Sistema Almacén".');
    var m = await import(PDFJS_URL);
    m.GlobalWorkerOptions.workerSrc = WORKER_URL;
    pdfjs = m; return m;
  }
  function cargarPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (!pdfLibPromesa) pdfLibPromesa = new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = PDFLIB_URL;
      s.onload = function () { window.PDFLib ? res(window.PDFLib) : rej(new Error('No se cargó pdf-lib.')); };
      s.onerror = function () { pdfLibPromesa = null; rej(new Error('No se pudo cargar recursos/pdf-lib/pdf-lib.min.js.')); };
      document.head.appendChild(s);
    });
    return pdfLibPromesa;
  }

  /* ================================================================ */
  /* Estilos                                                           */
  /* ================================================================ */
  var CSS = '' +
    '#epdf{position:fixed;inset:0;z-index:2147482000;display:none;flex-direction:column;background:#0b1220;color:#e2e8f0;font:13px Inter,Arial,sans-serif}' +
    '#epdf.abierto{display:flex}' +
    '#epdf button{font:inherit;cursor:pointer}' +
    '#epdf button:disabled{opacity:.4;cursor:not-allowed}' +
    '#epdf .eb{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid #334155;background:#1e293b;color:#e2e8f0;border-radius:8px;padding:7px 11px;font-weight:700;white-space:nowrap}' +
    '#epdf .eb:hover:not(:disabled){background:#273449;border-color:#475569}' +
    '#epdf .eb.act{background:#1d4ed8;border-color:#3b82f6;color:#fff}' +
    '#epdf .eb.pri{background:#059669;border-color:#10b981;color:#fff}' +
    '#epdf .eb.pri:hover:not(:disabled){background:#047857}' +
    '#epdf .eb.azul{background:#1d4ed8;border-color:#3b82f6;color:#fff}' +
    '#epdf .eb.peligro{color:#fca5a5}' +
    '#epdf .eb.ic{padding:7px 9px}' +
    '#epdfTop{display:flex;align-items:center;gap:8px;padding:8px 12px;background:#0f172a;border-bottom:1px solid #1e293b;flex-wrap:wrap}' +
    '#epdfTop .tit{margin-right:auto;min-width:0}' +
    '#epdfTop .tit b{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:46vw}' +
    '#epdfTop .tit span{font-size:11px;color:#94a3b8}' +
    '#epdfCuerpo{flex:1;display:grid;grid-template-columns:150px 1fr 310px;min-height:0}' +
    '#epdfMini{overflow:auto;background:#0f172a;border-right:1px solid #1e293b;padding:10px 8px}' +
    '#epdfMini .mi{position:relative;margin:0 auto 12px;width:118px;cursor:pointer;border-radius:6px;padding:4px;border:2px solid transparent;background:#111a2b}' +
    '#epdfMini .mi.sel{border-color:#3b82f6;background:#13233f}' +
    '#epdfMini .mi.arrastre{opacity:.4}' +
    '#epdfMini .mi.sobre{box-shadow:0 -3px 0 #60a5fa}' +
    '#epdfMini .mi canvas{display:block;width:100%;height:auto;background:#fff;box-shadow:0 2px 6px rgba(0,0,0,.5)}' +
    '#epdfMini .mi .num{display:flex;justify-content:space-between;align-items:center;font-size:10px;color:#94a3b8;margin-top:3px}' +
    '#epdfMini .mi .acc{display:none;position:absolute;top:6px;right:6px;gap:2px;flex-direction:column}' +
    '#epdfMini .mi:hover .acc,#epdfMini .mi.sel .acc{display:flex}' +
    '#epdfMini .mi .acc button{width:22px;height:22px;border-radius:5px;border:0;background:rgba(15,23,42,.85);color:#e2e8f0;font-size:10px}' +
    '#epdfMini .mi .acc button:hover{background:#1d4ed8}' +
    '#epdfMini .mi .acc button.x:hover{background:#b91c1c}' +
    '#epdfMini .mi .marca{position:absolute;left:8px;top:8px;background:#7c3aed;color:#fff;border-radius:4px;font-size:9px;font-weight:800;padding:1px 4px}' +
    '#epdfCentro{display:flex;flex-direction:column;min-width:0;min-height:0;background:#111827}' +
    '#epdfBarra{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:7px 10px;border-bottom:1px solid #1e293b;background:#0f172a}' +
    '#epdfBarra .sep{width:1px;height:22px;background:#334155;margin:0 2px}' +
    '#epdfBarra .zoomtxt{min-width:44px;text-align:center;font-weight:700;color:#cbd5e1}' +
    '#epdfLienzo{flex:1;overflow:auto;position:relative;padding:18px;text-align:center}' +
    '#epdfHoja{position:relative;display:inline-block;box-shadow:0 6px 24px rgba(0,0,0,.6);background:#fff;touch-action:none;vertical-align:top}' +
    '#epdfHoja canvas{display:block}' +
    '#epdfHoja .sombra{position:absolute;background:rgba(2,6,23,.55);pointer-events:none}' +
    '#epdfHoja .rec{position:absolute;border:2px dashed #38bdf8;box-shadow:0 0 0 1px rgba(255,255,255,.6) inset;pointer-events:none}' +
    '#epdfHoja .pal{position:absolute;background:rgba(250,204,21,.22);border:1px solid rgba(234,179,8,.8);pointer-events:none}' +
    '#epdfHoja.recortando{cursor:crosshair}' +
    '#epdfLado{overflow:auto;background:#0f172a;border-left:1px solid #1e293b;display:flex;flex-direction:column}' +
    '#epdfTabs{display:grid;grid-template-columns:repeat(4,1fr);border-bottom:1px solid #1e293b}' +
    '#epdfTabs button{background:none;border:0;border-bottom:3px solid transparent;color:#94a3b8;padding:10px 4px;font-weight:800;font-size:11px}' +
    '#epdfTabs button.act{color:#fff;border-bottom-color:#3b82f6}' +
    '#epdfPanel{padding:12px;display:flex;flex-direction:column;gap:12px}' +
    '#epdfPanel h4{margin:0;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#93c5fd}' +
    '#epdfPanel .grupo{display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid #1e293b;border-radius:10px;background:#0b1325}' +
    '#epdfPanel .fila{display:flex;gap:6px;flex-wrap:wrap}' +
    '#epdfPanel label.rng{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#cbd5e1}' +
    '#epdfPanel label.rng span{display:flex;justify-content:space-between}' +
    '#epdfPanel input[type=range]{width:100%;accent-color:#3b82f6}' +
    '#epdfPanel label.chk{display:flex;align-items:center;gap:8px;font-size:12px;color:#cbd5e1}' +
    '#epdfPanel .nota{font-size:11px;color:#94a3b8;line-height:1.45}' +
    '#epdfPanel textarea{width:100%;min-height:210px;box-sizing:border-box;background:#020617;color:#e2e8f0;border:1px solid #334155;border-radius:8px;padding:8px;font:12px/1.45 ui-monospace,Consolas,monospace;resize:vertical}' +
    '#epdfPanel .est{font-size:11px;font-weight:700;padding:6px 8px;border-radius:6px;background:#111c33;color:#bfdbfe}' +
    '#epdfPie{display:flex;align-items:center;gap:8px;padding:6px 12px;border-top:1px solid #1e293b;background:#0f172a;font-size:11px;color:#94a3b8;min-height:30px}' +
    '#epdfPie .ocupado{color:#fde68a;font-weight:700}' +
    '#epdfAviso{position:absolute;left:50%;bottom:48px;transform:translateX(-50%);background:#065f46;color:#fff;padding:9px 14px;border-radius:10px;font-weight:700;box-shadow:0 8px 24px rgba(0,0,0,.5);display:none;max-width:90vw;z-index:5}' +
    '#epdfAviso.err{background:#991b1b}' +
    '#epdfCubre{position:absolute;inset:0;background:rgba(2,6,23,.55);display:none;align-items:center;justify-content:center;z-index:6;font-weight:800;font-size:14px;color:#fff;text-align:center;padding:20px}' +
    '@media (max-width:860px){' +
      '#epdfCuerpo{grid-template-columns:1fr;grid-template-rows:1fr auto auto}' +
      '#epdfMini{order:3;display:flex;gap:8px;overflow-x:auto;overflow-y:hidden;border-right:0;border-top:1px solid #1e293b;padding:6px;max-height:96px}' +
      '#epdfMini .mi{flex:0 0 52px;width:52px;margin:0;padding:2px}' +
      '#epdfMini .mi .num{display:none}' +
      '#epdfMini .mi .acc{display:none!important}' +
      '#epdfLado{order:2;border-left:0;border-top:1px solid #1e293b;max-height:34vh}' +
      '#epdfCentro{order:1;min-height:0}' +
      '#epdfBarra{gap:4px;padding:5px 6px}' +
      '#epdfBarra .eb{padding:6px 8px}' +
      '#epdfBarra .sep{display:none}' +
      '#epdfPanel{padding:8px;gap:8px}' +
      '#epdfPanel textarea{min-height:110px}' +
      '#epdfTop .tit b{max-width:60vw}' +
      '#epdfLienzo{padding:8px}' +
    '}';

  /* ================================================================ */
  /* Estado                                                            */
  /* ================================================================ */
  var st = null;    // editor abierto
  var ui = null;

  function nuevaPagina(i) {
    return { orig: i, rot: 0, ang: 0, recorte: null, brillo: 100, contraste: 100, gris: false, bn: 0, ocr: null, texto: null, letras: -1 };
  }
  function firma(p) { return [p.orig, p.rot, p.ang, p.recorte ? p.recorte.map(function (v) { return v.toFixed(4); }).join(',') : '', p.brillo, p.contraste, p.gris ? 1 : 0, p.bn].join('|'); }
  function tieneFiltros(p) { return p.brillo !== 100 || p.contraste !== 100 || p.gris || p.bn > 0; }
  function pag() { return st.paginas[st.actual]; }
  function marcarCambio() { st.cambios = true; pintarBotones(); }

  /* ================================================================ */
  /* Dibujo de páginas                                                  */
  /* ================================================================ */
  var cacheBase = { clave: '', canvas: null };
  async function baseRotada(p, escala) {
    var page = await st.pdf.getPage(p.orig + 1);
    var rotTotal = (page.rotate + p.rot) % 360;
    var clave = st.id + ':' + p.orig + ':' + rotTotal + ':' + escala.toFixed(3);
    if (cacheBase.clave === clave && cacheBase.canvas) return cacheBase.canvas;
    var vp = page.getViewport({ scale: escala, rotation: rotTotal });
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(vp.width)); c.height = Math.max(1, Math.round(vp.height));
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise;
    cacheBase = { clave: clave, canvas: c };
    return c;
  }
  function filtroCss(p) {
    var f = [];
    if (p.brillo !== 100) f.push('brightness(' + p.brillo + '%)');
    if (p.contraste !== 100) f.push('contrast(' + p.contraste + '%)');
    if (p.gris || p.bn > 0) f.push('grayscale(100%)');
    return f.length ? f.join(' ') : 'none';
  }
  // Página como se verá: giro 90°, enderezado, filtros y (si se pide) recorte.
  async function vista(p, escala, conRecorte) {
    var base = await baseRotada(p, escala);
    var c = document.createElement('canvas');
    c.width = base.width; c.height = base.height;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.save();
    ctx.filter = filtroCss(p);
    if (p.ang) {
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(p.ang * Math.PI / 180);
      ctx.drawImage(base, -base.width / 2, -base.height / 2);
    } else ctx.drawImage(base, 0, 0);
    ctx.restore();
    if (p.bn > 0) umbral(c, p.bn);
    if (conRecorte && p.recorte) {
      var r = p.recorte, x = Math.round(r[0] * c.width), y = Math.round(r[1] * c.height);
      var w = Math.max(1, Math.round((r[2] - r[0]) * c.width)), h = Math.max(1, Math.round((r[3] - r[1]) * c.height));
      var c2 = document.createElement('canvas'); c2.width = w; c2.height = h;
      c2.getContext('2d').drawImage(c, x, y, w, h, 0, 0, w, h);
      return c2;
    }
    return c;
  }
  function umbral(c, nivel) {
    var ctx = c.getContext('2d'), img = ctx.getImageData(0, 0, c.width, c.height), d = img.data;
    var corte = 255 - nivel * 2.2;   // nivel 1..100
    for (var i = 0; i < d.length; i += 4) {
      var v = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) < corte ? 0 : 255;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
  }

  /* ================================================================ */
  /* Interfaz                                                           */
  /* ================================================================ */
  function construir() {
    if (ui) return ui;
    if (!$('epdfCss')) { var s = document.createElement('style'); s.id = 'epdfCss'; s.textContent = CSS; document.head.appendChild(s); }
    var m = document.createElement('div');
    m.id = 'epdf'; m.className = 'no-print'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'Editor de PDF');
    m.innerHTML =
      '<div id="epdfTop">' +
        '<i class="fas fa-file-pdf" style="color:#f87171;font-size:20px"></i>' +
        '<div class="tit"><b id="epdfNombre">PDF</b><span id="epdfSub">Revisa y ajusta el PDF antes de cargarlo</span></div>' +
        '<button type="button" class="eb" id="epdfGuardar" title="Reemplaza el PDF que abriste con los cambios"><i class="fas fa-floppy-disk"></i><span>Guardar</span></button>' +
        '<button type="button" class="eb" id="epdfCopia" title="Guarda los cambios en un PDF nuevo, sin tocar el original"><i class="fas fa-copy"></i><span>Guardar copia</span></button>' +
        '<button type="button" class="eb pri" id="epdfUsar"><i class="fas fa-check"></i><span>Usar en el sistema</span></button>' +
        '<button type="button" class="eb ic" id="epdfCerrar" title="Cancelar la carga"><i class="fas fa-xmark"></i></button>' +
      '</div>' +
      '<div id="epdfCuerpo">' +
        '<div id="epdfMini" aria-label="Páginas"></div>' +
        '<div id="epdfCentro">' +
          '<div id="epdfBarra">' +
            '<button type="button" class="eb ic" id="epdfAnt" title="Página anterior"><i class="fas fa-chevron-up"></i></button>' +
            '<span id="epdfPagTxt" class="zoomtxt">1 / 1</span>' +
            '<button type="button" class="eb ic" id="epdfSig" title="Página siguiente"><i class="fas fa-chevron-down"></i></button>' +
            '<span class="sep"></span>' +
            '<button type="button" class="eb ic" id="epdfMenos" title="Alejar"><i class="fas fa-magnifying-glass-minus"></i></button>' +
            '<span id="epdfZoomTxt" class="zoomtxt">100%</span>' +
            '<button type="button" class="eb ic" id="epdfMas" title="Acercar"><i class="fas fa-magnifying-glass-plus"></i></button>' +
            '<button type="button" class="eb" id="epdfAjustar" title="Ajustar a la pantalla"><i class="fas fa-expand"></i></button>' +
            '<span class="sep"></span>' +
            '<button type="button" class="eb ic" id="epdfGirI" title="Girar a la izquierda"><i class="fas fa-rotate-left"></i></button>' +
            '<button type="button" class="eb ic" id="epdfGirD" title="Girar a la derecha"><i class="fas fa-rotate-right"></i></button>' +
            '<button type="button" class="eb ic" id="epdfModoRec" title="Recortar"><i class="fas fa-crop-simple"></i></button>' +
            '<button type="button" class="eb ic peligro" id="epdfBorrarPag" title="Quitar esta página"><i class="fas fa-trash"></i></button>' +
          '</div>' +
          '<div id="epdfLienzo"><div id="epdfHoja"><canvas id="epdfCanvas"></canvas></div></div>' +
        '</div>' +
        '<div id="epdfLado">' +
          '<div id="epdfTabs"><button type="button" data-t="ajustar" class="act">Ajustar</button><button type="button" data-t="recortar">Recortar</button><button type="button" data-t="imagen">Imagen</button><button type="button" data-t="ocr">OCR</button></div>' +
          '<div id="epdfPanel"></div>' +
        '</div>' +
      '</div>' +
      '<div id="epdfPie"><span id="epdfEstado">Listo.</span></div>' +
      '<div id="epdfAviso" role="status"></div>' +
      '<div id="epdfCubre"></div>';
    document.body.appendChild(m);
    ui = { raiz: m, canvas: $('epdfCanvas'), hoja: $('epdfHoja'), lienzo: $('epdfLienzo'), panel: $('epdfPanel'), mini: $('epdfMini') };

    $('epdfCerrar').onclick = function () { cerrar(null); };
    $('epdfUsar').onclick = usar;
    $('epdfGuardar').onclick = function () { guardar('reemplazar'); };
    $('epdfCopia').onclick = function () { guardar('copia'); };
    $('epdfAnt').onclick = function () { irA(st.actual - 1); };
    $('epdfSig').onclick = function () { irA(st.actual + 1); };
    $('epdfMenos').onclick = function () { zoom(st.zoom / 1.2); };
    $('epdfMas').onclick = function () { zoom(st.zoom * 1.2); };
    $('epdfAjustar').onclick = function () { st.zoomAjuste = true; dibujar(); };
    $('epdfGirI').onclick = function () { girar(st.actual, -90); };
    $('epdfGirD').onclick = function () { girar(st.actual, 90); };
    $('epdfModoRec').onclick = function () { tab('recortar'); st.recortando = !st.recortando; dibujar(); pintarPanel(); };
    $('epdfBorrarPag').onclick = function () { quitar(st.actual); };
    m.querySelectorAll('#epdfTabs button').forEach(function (b) { b.onclick = function () { tab(b.getAttribute('data-t')); }; });
    m.addEventListener('keydown', function (e) {
      if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
      if (e.key === 'Escape') { e.preventDefault(); cerrar(null); }
      else if (e.key === 'PageDown' || e.key === 'ArrowDown') { e.preventDefault(); irA(st.actual + 1); }
      else if (e.key === 'PageUp' || e.key === 'ArrowUp') { e.preventDefault(); irA(st.actual - 1); }
    });
    window.addEventListener('resize', function () { if (st && st.zoomAjuste) dibujar(); });
    instalarRecorte();
    return ui;
  }

  function aviso(txt, error) {
    var a = $('epdfAviso'); if (!a) return;
    a.textContent = txt; a.className = error ? 'err' : ''; a.style.display = 'block';
    clearTimeout(aviso.t); aviso.t = setTimeout(function () { a.style.display = 'none'; }, error ? 7000 : 3500);
  }
  function estado(txt, ocupado) { var e = $('epdfEstado'); if (e) { e.textContent = txt; e.className = ocupado ? 'ocupado' : ''; } }
  function cubrir(txt) { var c = $('epdfCubre'); if (!c) return; if (txt) { c.textContent = txt; c.style.display = 'flex'; } else c.style.display = 'none'; }

  function pintarBotones() {
    var puedeReemplazar = !!(st.ruta && hayLanzador());
    var g = $('epdfGuardar');
    g.disabled = !st.cambios || !puedeReemplazar;
    g.title = puedeReemplazar ? 'Reemplaza el PDF que abriste (' + st.ruta + ') con los cambios' :
      'Aquí no se puede reemplazar el archivo original (solo en las computadoras, al abrirlo con el explorador del sistema). Usa "Guardar copia".';
    $('epdfCopia').disabled = !st.paginas.length;
    $('epdfUsar').disabled = !st.paginas.length;
    $('epdfUsar').querySelector('span').textContent = st.cambios ? 'Usar en el sistema' : 'Usar sin cambios';
    $('epdfBorrarPag').disabled = st.paginas.length <= 1;
    $('epdfAnt').disabled = st.actual <= 0;
    $('epdfSig').disabled = st.actual >= st.paginas.length - 1;
    $('epdfPagTxt').textContent = (st.actual + 1) + ' / ' + st.paginas.length;
    $('epdfModoRec').classList.toggle('act', !!st.recortando);
  }

  /* ---------------- Miniaturas ---------------- */
  var arrastrando = -1;
  function pintarMiniaturas() {
    var cont = ui.mini; cont.innerHTML = '';
    st.paginas.forEach(function (p, i) {
      var d = document.createElement('div');
      d.className = 'mi' + (i === st.actual ? ' sel' : ''); d.draggable = true; d.setAttribute('data-i', i);
      d.innerHTML = '<canvas></canvas><div class="num"><span>' + (i + 1) + '</span><span>' + (p.orig + 1 !== i + 1 ? 'orig. ' + (p.orig + 1) : '') + '</span></div>' +
        (p.ocr ? '<span class="marca">OCR</span>' : '') +
        '<div class="acc"><button type="button" data-a="sube" title="Subir"><i class="fas fa-arrow-up"></i></button><button type="button" data-a="baja" title="Bajar"><i class="fas fa-arrow-down"></i></button>' +
        '<button type="button" data-a="gir" title="Girar"><i class="fas fa-rotate-right"></i></button><button type="button" class="x" data-a="quitar" title="Quitar página"><i class="fas fa-trash"></i></button></div>';
      d.onclick = function (e) {
        var b = e.target.closest('button');
        if (b) {
          e.stopPropagation();
          var a = b.getAttribute('data-a');
          if (a === 'sube') mover(i, i - 1); else if (a === 'baja') mover(i, i + 1);
          else if (a === 'gir') girar(i, 90); else if (a === 'quitar') quitar(i);
          return;
        }
        irA(i);
      };
      d.addEventListener('dragstart', function (e) { arrastrando = i; d.classList.add('arrastre'); try { e.dataTransfer.setData('text/plain', String(i)); e.dataTransfer.effectAllowed = 'move'; } catch (x) { /* noop */ } });
      d.addEventListener('dragend', function () { arrastrando = -1; d.classList.remove('arrastre'); cont.querySelectorAll('.sobre').forEach(function (x) { x.classList.remove('sobre'); }); });
      d.addEventListener('dragover', function (e) { if (arrastrando < 0) return; e.preventDefault(); d.classList.add('sobre'); });
      d.addEventListener('dragleave', function () { d.classList.remove('sobre'); });
      d.addEventListener('drop', function (e) { e.preventDefault(); e.stopPropagation(); d.classList.remove('sobre'); if (arrastrando >= 0 && arrastrando !== i) mover(arrastrando, i); });
      cont.appendChild(d);
    });
    renderMiniaturas();
    var sel = cont.querySelector('.mi.sel'); if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  var turnoMini = 0;
  async function renderMiniaturas(soloIndice) {
    var turno = ++turnoMini, idActual = st.id;
    var lista = ui.mini.querySelectorAll('.mi');
    for (var i = 0; i < st.paginas.length; i++) {
      if (soloIndice != null && i !== soloIndice) continue;
      if (turno !== turnoMini || !st || st.id !== idActual) return;
      var cv = lista[i] && lista[i].querySelector('canvas'); if (!cv) continue;
      try {
        var p = st.paginas[i];
        var page = await st.pdf.getPage(p.orig + 1);
        var vp1 = page.getViewport({ scale: 1, rotation: (page.rotate + p.rot) % 360 });
        var esc1 = 220 / Math.max(vp1.width, vp1.height);
        var guardado = cacheBase; cacheBase = { clave: '', canvas: null };   // no ensuciar la caché de la vista grande
        var c = await vista(p, esc1, true);
        cacheBase = guardado;
        cv.width = c.width; cv.height = c.height; cv.getContext('2d').drawImage(c, 0, 0);
      } catch (e) { /* noop */ }
    }
  }
  function mover(de, a) {
    if (a < 0 || a >= st.paginas.length || de === a) return;
    var p = st.paginas.splice(de, 1)[0];
    st.paginas.splice(a, 0, p);
    if (st.actual === de) st.actual = a; else if (de < st.actual && a >= st.actual) st.actual--; else if (de > st.actual && a <= st.actual) st.actual++;
    marcarCambio(); pintarMiniaturas(); dibujar();
  }
  function girar(i, g) {
    var p = st.paginas[i]; p.rot = (p.rot + g + 360) % 360; p.recorte = null; p.ocr = null;
    marcarCambio(); renderMiniaturas(i); if (i === st.actual) dibujar(); pintarPanel();
  }
  function quitar(i) {
    if (st.paginas.length <= 1) { aviso('El PDF debe conservar al menos una página.', true); return; }
    if (!confirm('¿Quitar la página ' + (i + 1) + ' del PDF?')) return;
    st.paginas.splice(i, 1);
    if (st.actual >= st.paginas.length) st.actual = st.paginas.length - 1;
    marcarCambio(); pintarMiniaturas(); dibujar(); pintarPanel();
  }
  function irA(i) {
    if (!st || i < 0 || i >= st.paginas.length) return;
    st.actual = i; st.recortando = false;
    ui.mini.querySelectorAll('.mi').forEach(function (d, k) { d.classList.toggle('sel', k === i); });
    var sel = ui.mini.querySelector('.mi.sel'); if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    dibujar(); pintarPanel();
  }

  /* ---------------- Vista principal ---------------- */
  var turnoDibujo = 0;
  function zoom(z) { st.zoomAjuste = false; st.zoom = Math.max(0.25, Math.min(5, z)); dibujar(); }
  async function dibujar() {
    if (!st || !st.paginas.length) return;
    var turno = ++turnoDibujo;
    var p = pag();
    try {
      var page = await st.pdf.getPage(p.orig + 1);
      var vp1 = page.getViewport({ scale: 1, rotation: (page.rotate + p.rot) % 360 });
      if (st.zoomAjuste) {
        var aw = Math.max(200, ui.lienzo.clientWidth - 40), ah = Math.max(200, ui.lienzo.clientHeight - 40);
        st.zoom = Math.max(0.2, Math.min(aw / vp1.width, ah / vp1.height, 3));
      }
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      var c = await vista(p, st.zoom * dpr, false);
      if (turno !== turnoDibujo) return;
      var cv = ui.canvas;
      cv.width = c.width; cv.height = c.height;
      cv.style.width = Math.round(c.width / dpr) + 'px'; cv.style.height = Math.round(c.height / dpr) + 'px';
      cv.getContext('2d').drawImage(c, 0, 0);
      $('epdfZoomTxt').textContent = Math.round(st.zoom * 100) + '%';
      pintarCapas();
      pintarBotones();
    } catch (e) { estado('No se pudo dibujar la página: ' + (e.message || e)); }
  }
  // Recorte (sombras + marco) y cajas del OCR sobre la hoja.
  function pintarCapas() {
    var h = ui.hoja;
    h.querySelectorAll('.sombra,.rec,.pal').forEach(function (x) { x.remove(); });
    h.classList.toggle('recortando', !!st.recortando);
    var p = pag(), W = ui.canvas.clientWidth, Hh = ui.canvas.clientHeight;
    var r = st.recDibujo || p.recorte;
    function caja(cls, x, y, w, hh) { var d = document.createElement('div'); d.className = cls; d.style.left = x + 'px'; d.style.top = y + 'px'; d.style.width = Math.max(0, w) + 'px'; d.style.height = Math.max(0, hh) + 'px'; h.appendChild(d); }
    var rx = 0, ry = 0, rw = W, rh = Hh;
    if (r) {
      rx = r[0] * W; ry = r[1] * Hh; rw = (r[2] - r[0]) * W; rh = (r[3] - r[1]) * Hh;
      caja('sombra', 0, 0, W, ry); caja('sombra', 0, ry + rh, W, Hh - ry - rh);
      caja('sombra', 0, ry, rx, rh); caja('sombra', rx + rw, ry, W - rx - rw, rh);
      caja('rec', rx, ry, rw, rh);
    }
    if (p.ocr && st.verCajas && p.ocr.firma === firma(p) && !st.recDibujo) {
      p.ocr.palabras.forEach(function (w) { caja('pal', rx + w.x * rw, ry + w.y * rh, w.w * rw, w.h * rh); });
    }
  }
  function instalarRecorte() {
    var h = ui.hoja, ini = null;
    function punto(e) {
      var b = ui.canvas.getBoundingClientRect();
      return [Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)), Math.max(0, Math.min(1, (e.clientY - b.top) / b.height))];
    }
    h.addEventListener('pointerdown', function (e) {
      if (!st || !st.recortando) return;
      e.preventDefault(); ini = punto(e); st.recDibujo = [ini[0], ini[1], ini[0], ini[1]];
      try { h.setPointerCapture(e.pointerId); } catch (x) { /* noop */ }
    });
    h.addEventListener('pointermove', function (e) {
      if (!ini) return;
      var q = punto(e);
      st.recDibujo = [Math.min(ini[0], q[0]), Math.min(ini[1], q[1]), Math.max(ini[0], q[0]), Math.max(ini[1], q[1])];
      pintarCapas();
    });
    function fin() {
      if (!ini) return;
      ini = null;
      var r = st.recDibujo; st.recDibujo = null;
      if (r && (r[2] - r[0]) > 0.03 && (r[3] - r[1]) > 0.03) { aplicarRecorte(r, st.recTodas); }
      pintarCapas();
    }
    h.addEventListener('pointerup', fin);
    h.addEventListener('pointercancel', fin);
  }
  function aplicarRecorte(r, todas) {
    (todas ? st.paginas : [pag()]).forEach(function (p) { p.recorte = r ? r.slice() : null; p.ocr = null; });
    marcarCambio(); renderMiniaturas(todas ? null : st.actual); pintarCapas(); pintarPanel();
  }

  /* ---------------- Panel lateral ---------------- */
  function tab(t) {
    st.tab = t;
    ui.raiz.querySelectorAll('#epdfTabs button').forEach(function (b) { b.classList.toggle('act', b.getAttribute('data-t') === t); });
    if (t !== 'recortar' && st.recortando) { st.recortando = false; pintarCapas(); }
    pintarPanel();
  }
  var temporizador = null;
  function cambiarVista(todas, fn) {
    (todas ? st.paginas : [pag()]).forEach(function (p) { fn(p); p.ocr = null; });
    marcarCambio();
    clearTimeout(temporizador);
    temporizador = setTimeout(function () { dibujar(); renderMiniaturas(todas ? null : st.actual); }, 60);
  }
  function pintarPanel() {
    if (!st) return;
    var p = pag(), t = st.tab || 'ajustar', h = '';
    var chkTodas = '<label class="chk"><input type="checkbox" id="epdfTodas"' + (st.aTodas ? ' checked' : '') + '> Aplicar a todas las páginas</label>';
    if (t === 'ajustar') {
      h = '<div class="grupo"><h4>Girar</h4><div class="fila">' +
          '<button type="button" class="eb" data-x="girI"><i class="fas fa-rotate-left"></i> 90° izq.</button>' +
          '<button type="button" class="eb" data-x="girD"><i class="fas fa-rotate-right"></i> 90° der.</button>' +
          '<button type="button" class="eb" data-x="gir180">180°</button></div>' + chkTodas + '</div>' +
        '<div class="grupo"><h4>Enderezar</h4>' +
          '<label class="rng"><span>Inclinación <b id="epdfAngTxt">' + p.ang.toFixed(1) + '°</b></span><input type="range" id="epdfAng" min="-15" max="15" step="0.1" value="' + p.ang + '"></label>' +
          '<div class="fila"><button type="button" class="eb azul" data-x="auto"><i class="fas fa-wand-magic-sparkles"></i> Enderezar automático</button><button type="button" class="eb" data-x="ang0">0°</button></div>' +
          '<p class="nota">Para hojas escaneadas o fotos chuecas. Con las líneas derechas el OCR lee mucho mejor.</p></div>' +
        '<div class="grupo"><h4>Página</h4><div class="fila"><button type="button" class="eb" data-x="reset"><i class="fas fa-arrow-rotate-left"></i> Restablecer esta página</button></div></div>';
    } else if (t === 'recortar') {
      h = '<div class="grupo"><h4>Recortar</h4>' +
          '<button type="button" class="eb' + (st.recortando ? ' act' : '') + '" data-x="modoRec"><i class="fas fa-crop-simple"></i> ' + (st.recortando ? 'Dibujando… arrastra sobre la hoja' : 'Dibujar área a conservar') + '</button>' +
          '<label class="chk"><input type="checkbox" id="epdfRecTodas"' + (st.recTodas ? ' checked' : '') + '> Usar el mismo recorte en todas las páginas</label>' +
          '<div class="fila"><button type="button" class="eb azul" data-x="autoRec"><i class="fas fa-wand-magic-sparkles"></i> Quitar márgenes automático</button>' +
          '<button type="button" class="eb" data-x="sinRec"' + (p.recorte ? '' : ' disabled') + '>Quitar recorte</button></div>' +
          '<p class="nota">Lo oscurecido no se incluye. Sirve para quitar bordes negros del escáner, sellos o partes que estorban al OCR.</p></div>';
    } else if (t === 'imagen') {
      h = '<div class="grupo"><h4>Mejorar imagen</h4>' +
          '<label class="rng"><span>Brillo <b>' + p.brillo + '%</b></span><input type="range" id="epdfBrillo" min="40" max="180" step="5" value="' + p.brillo + '"></label>' +
          '<label class="rng"><span>Contraste <b>' + p.contraste + '%</b></span><input type="range" id="epdfContraste" min="40" max="250" step="5" value="' + p.contraste + '"></label>' +
          '<label class="chk"><input type="checkbox" id="epdfGris"' + (p.gris ? ' checked' : '') + '> Escala de grises</label>' +
          '<label class="rng"><span>Blanco y negro <b>' + (p.bn ? p.bn : 'apagado') + '</b></span><input type="range" id="epdfBn" min="0" max="100" step="1" value="' + p.bn + '"></label>' +
          '<div class="fila"><button type="button" class="eb azul" data-x="docu"><i class="fas fa-file-lines"></i> Modo documento</button><button type="button" class="eb" data-x="sinFiltro">Original</button></div>' +
          chkTodas +
          '<p class="nota">"Modo documento" aclara el fondo y oscurece el texto (ideal para fotos de facturas). Las páginas con filtros se guardan como imagen.</p></div>';
    } else {
      var disp = ocrDisponible();
      var vigente = p.ocr && p.ocr.firma === firma(p);
      var txtNativo = p.texto || '';
      var hechas = st.paginas.filter(function (x) { return x.ocr && x.ocr.firma === firma(x); }).length;
      h = '<div class="grupo"><h4>Reconocer texto (OCR)</h4>' +
          (disp ? '' : '<p class="est" style="background:#3b1d1d;color:#fecaca">El OCR funciona en las computadoras con el lanzador y en la APK. Aquí solo se muestra el texto digital del PDF.</p>') +
          '<div class="fila"><button type="button" class="eb azul" data-x="ocr1"' + (disp ? '' : ' disabled') + '><i class="fas fa-eye"></i> Esta página</button>' +
          '<button type="button" class="eb" data-x="ocrTodas"' + (disp ? '' : ' disabled') + '><i class="fas fa-layer-group"></i> Todas (' + st.paginas.length + ')</button></div>' +
          '<label class="chk"><input type="checkbox" id="epdfCajas"' + (st.verCajas ? ' checked' : '') + '> Mostrar palabras reconocidas</label>' +
          '<label class="chk"><input type="checkbox" id="epdfIncrustar"' + (st.incrustar ? ' checked' : '') + '> Incrustar el texto en el PDF (buscable)</label>' +
          '<p class="est">' + (p.letras > 40 ? 'Esta página ya trae texto digital (' + p.letras + ' letras).' : 'Esta página es imagen (escaneo o foto): necesita OCR.') + ' OCR hecho en ' + hechas + ' de ' + st.paginas.length + '.</p>' +
          '</div>' +
        '<div class="grupo"><h4>' + (vigente ? 'Texto reconocido' : (txtNativo ? 'Texto digital del PDF' : 'Texto')) + '</h4>' +
          '<textarea id="epdfTexto" readonly placeholder="Pulsa \'Esta página\' para reconocer el texto.">' + esc(vigente ? p.ocr.texto : txtNativo) + '</textarea>' +
          '<div class="fila"><button type="button" class="eb" data-x="copiar"><i class="fas fa-clipboard"></i> Copiar texto</button></div></div>';
    }
    ui.panel.innerHTML = h;
    var q = function (id) { return $(id); };
    if (q('epdfTodas')) q('epdfTodas').onchange = function () { st.aTodas = this.checked; };
    if (q('epdfRecTodas')) q('epdfRecTodas').onchange = function () { st.recTodas = this.checked; if (this.checked && pag().recorte) aplicarRecorte(pag().recorte, true); };
    if (q('epdfCajas')) q('epdfCajas').onchange = function () { st.verCajas = this.checked; pintarCapas(); };
    if (q('epdfIncrustar')) q('epdfIncrustar').onchange = function () { st.incrustar = this.checked; };
    if (q('epdfAng')) q('epdfAng').oninput = function () { var v = Number(this.value); q('epdfAngTxt').textContent = v.toFixed(1) + '°'; cambiarVista(st.aTodas, function (x) { x.ang = v; }); };
    function rng(id, campo) { var el = q(id); if (!el) return; el.oninput = function () { var v = Number(this.value); this.previousElementSibling.querySelector('b').textContent = campo === 'bn' ? (v ? v : 'apagado') : v + '%'; cambiarVista(st.aTodas, function (x) { x[campo] = v; }); }; }
    rng('epdfBrillo', 'brillo'); rng('epdfContraste', 'contraste'); rng('epdfBn', 'bn');
    if (q('epdfGris')) q('epdfGris').onchange = function () { var v = this.checked; cambiarVista(st.aTodas, function (x) { x.gris = v; }); };
    ui.panel.querySelectorAll('[data-x]').forEach(function (b) { b.onclick = function () { accion(b.getAttribute('data-x')); }; });
  }
  function accion(x) {
    var p = pag();
    if (x === 'girI' || x === 'girD' || x === 'gir180') {
      var g = x === 'girI' ? -90 : x === 'girD' ? 90 : 180;
      if (st.aTodas) { st.paginas.forEach(function (pp, i) { pp.rot = (pp.rot + g + 360) % 360; pp.recorte = null; pp.ocr = null; }); marcarCambio(); renderMiniaturas(); dibujar(); pintarPanel(); }
      else girar(st.actual, g);
    } else if (x === 'ang0') { cambiarVista(st.aTodas, function (q) { q.ang = 0; }); pintarPanel(); }
    else if (x === 'auto') enderezarAuto();
    else if (x === 'reset') { var o = p.orig; st.paginas[st.actual] = nuevaPagina(o); st.paginas[st.actual].texto = p.texto; st.paginas[st.actual].letras = p.letras; marcarCambio(); renderMiniaturas(st.actual); dibujar(); pintarPanel(); }
    else if (x === 'modoRec') { st.recortando = !st.recortando; pintarCapas(); pintarBotones(); pintarPanel(); }
    else if (x === 'sinRec') aplicarRecorte(null, st.recTodas);
    else if (x === 'autoRec') recorteAuto();
    else if (x === 'docu') { cambiarVista(st.aTodas, function (q) { q.brillo = 115; q.contraste = 170; q.gris = true; q.bn = 0; }); pintarPanel(); }
    else if (x === 'sinFiltro') { cambiarVista(st.aTodas, function (q) { q.brillo = 100; q.contraste = 100; q.gris = false; q.bn = 0; }); pintarPanel(); }
    else if (x === 'ocr1') ocrPaginas([st.actual]);
    else if (x === 'ocrTodas') ocrPaginas(st.paginas.map(function (_, i) { return i; }));
    else if (x === 'copiar') { var t = $('epdfTexto'); if (t) { t.select(); try { navigator.clipboard.writeText(t.value).then(function () { aviso('Texto copiado.'); }, function () { document.execCommand('copy'); aviso('Texto copiado.'); }); } catch (e) { document.execCommand('copy'); } } }
  }

  /* ---------------- Enderezado y recorte automáticos ---------------- */
  async function muestraGris(p, ancho) {
    var page = await st.pdf.getPage(p.orig + 1);
    var vp1 = page.getViewport({ scale: 1, rotation: (page.rotate + p.rot) % 360 });
    var q = { orig: p.orig, rot: p.rot, ang: 0, recorte: null, brillo: 100, contraste: 100, gris: false, bn: 0 };
    var guardado = cacheBase; cacheBase = { clave: '', canvas: null };
    var c = await vista(q, ancho / vp1.width, false);
    cacheBase = guardado;
    return c;
  }
  async function enderezarAuto() {
    var p = pag();
    estado('Calculando inclinación…', true);
    try {
      var c = await muestraGris(p, 700), W = c.width, H = c.height;
      var d = c.getContext('2d').getImageData(0, 0, W, H).data;
      var xs = [], ys = [];
      for (var y = 0; y < H; y += 2) for (var x = 0; x < W; x += 2) {
        var i = (y * W + x) * 4;
        if (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 < 140) { xs.push(x - W / 2); ys.push(y - H / 2); }
      }
      if (xs.length < 200) { aviso('No hay suficiente texto para calcular la inclinación.', true); estado('Listo.'); return; }
      if (xs.length > 60000) { var paso = Math.ceil(xs.length / 60000); xs = xs.filter(function (_, k) { return k % paso === 0; }); ys = ys.filter(function (_, k) { return k % paso === 0; }); }
      function puntaje(a) {
        var r = a * Math.PI / 180, s = Math.sin(r), co = Math.cos(r), bins = new Float64Array(H * 2 + 4), suma = 0;
        for (var k = 0; k < xs.length; k++) { var yy = Math.round(-xs[k] * s + ys[k] * co + H); if (yy >= 0 && yy < bins.length) bins[yy]++; }
        for (var b = 0; b < bins.length; b++) suma += bins[b] * bins[b];
        return suma;
      }
      var mejor = 0, mejorP = -1;
      for (var a = -15; a <= 15.001; a += 0.5) { var s1 = puntaje(a); if (s1 > mejorP) { mejorP = s1; mejor = a; } }
      var base = mejor;
      for (var a2 = base - 0.5; a2 <= base + 0.5001; a2 += 0.1) { var s2 = puntaje(a2); if (s2 > mejorP) { mejorP = s2; mejor = a2; } }
      // El texto inclinado "a" grados se corrige girando −a.
      var ang = Math.round(-mejor * 10) / 10;
      if (Math.abs(ang) < 0.15) ang = 0;
      cambiarVista(false, function (q) { q.ang = ang; });
      pintarPanel();
      aviso(ang ? 'Página enderezada ' + ang.toFixed(1) + '°.' : 'La página ya está derecha.');
    } catch (e) { aviso('No se pudo enderezar: ' + (e.message || e), true); }
    estado('Listo.');
  }
  async function recorteAuto() {
    var p = pag();
    estado('Buscando márgenes…', true);
    try {
      var q = Object.assign({}, p, { recorte: null });
      var page = await st.pdf.getPage(p.orig + 1);
      var vp1 = page.getViewport({ scale: 1, rotation: (page.rotate + p.rot) % 360 });
      var guardado = cacheBase; cacheBase = { clave: '', canvas: null };
      var c = await vista(q, 700 / vp1.width, false);
      cacheBase = guardado;
      var W = c.width, H = c.height, d = c.getContext('2d').getImageData(0, 0, W, H).data;
      var x0 = W, y0 = H, x1 = -1, y1 = -1;
      var borde = Math.round(Math.min(W, H) * 0.01);   // ignora la orilla (sombras del escáner)
      for (var y = borde; y < H - borde; y++) for (var x = borde; x < W - borde; x++) {
        var i = (y * W + x) * 4;
        if (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 < 200) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { aviso('La página está en blanco.', true); estado('Listo.'); return; }
      var m = Math.round(Math.min(W, H) * 0.02);
      var r = [Math.max(0, x0 - m) / W, Math.max(0, y0 - m) / H, Math.min(W, x1 + m) / W, Math.min(H, y1 + m) / H];
      aplicarRecorte(r, st.recTodas);
      aviso('Márgenes recortados.');
    } catch (e) { aviso('No se pudo recortar: ' + (e.message || e), true); }
    estado('Listo.');
  }

  /* ---------------- OCR ---------------- */
  function lineas(palabras) {
    var ws = palabras.slice().sort(function (a, b) { return (a.y + a.h / 2) - (b.y + b.h / 2); });
    var filas = [];
    ws.forEach(function (w) {
      var cy = w.y + w.h / 2, f = filas[filas.length - 1];
      if (f && Math.abs(cy - f.cy) < Math.max(w.h, f.h) * 0.55) { f.ws.push(w); f.cy = (f.cy * (f.ws.length - 1) + cy) / f.ws.length; }
      else filas.push({ cy: cy, h: w.h, ws: [w] });
    });
    return filas.map(function (f) { return f.ws.sort(function (a, b) { return a.x - b.x; }).map(function (w) { return w.t; }).join(' '); }).join('\n');
  }
  async function ocrPaginas(indices) {
    if (!ocrDisponible()) { aviso('El OCR no está disponible aquí.', true); return; }
    var hechas = 0;
    try {
      for (var k = 0; k < indices.length; k++) {
        var p = st.paginas[indices[k]];
        if (p.ocr && p.ocr.firma === firma(p)) { hechas++; continue; }
        estado('Reconociendo texto · página ' + (indices[k] + 1) + ' de ' + st.paginas.length + '…', true);
        cubrir(indices.length > 1 ? 'Reconociendo texto… página ' + (k + 1) + ' de ' + indices.length : 'Reconociendo texto…');
        var page = await st.pdf.getPage(p.orig + 1);
        var vp1 = page.getViewport({ scale: 1, rotation: (page.rotate + p.rot) % 360 });
        var r = p.recorte || [0, 0, 1, 1];
        var escala = Math.min(5, Math.max(1.5, OCR_ANCHO / (vp1.width * (r[2] - r[0]))));
        var guardado = cacheBase; cacheBase = { clave: '', canvas: null };
        var c = await vista(p, escala, true);
        cacheBase = guardado;
        var blob = await new Promise(function (res) { c.toBlob(res, 'image/png'); });
        var resp = await window.fetch(new URL('/__api/ocr?idioma=es-MX', location.href).href, { method: 'POST', headers: { 'X-Almacen': '1', 'Content-Type': 'application/octet-stream' }, body: blob, cache: 'no-store' });
        var data = null; try { data = await resp.json(); } catch (e) { data = null; }
        if (!resp.ok || !data || data.ok === false) throw new Error((data && data.mensaje) || ('Error ' + resp.status));
        var W = c.width, H = c.height;
        var pal = (data.palabras || []).filter(function (w) { return String(w.t || '').trim(); })
          .map(function (w) { return { t: String(w.t), x: w.x / W, y: w.y / H, w: w.w / W, h: w.h / H }; });
        p.ocr = { firma: firma(p), palabras: pal, texto: lineas(pal) };
        hechas++;
        st.verCajas = true;
        renderMiniaturasMarca();
        if (indices[k] === st.actual) { pintarCapas(); }
        await sleep(10);
      }
      aviso(indices.length > 1 ? 'OCR terminado en ' + hechas + ' página(s).' : (pag().ocr && pag().ocr.palabras.length ? 'Texto reconocido: ' + pag().ocr.palabras.length + ' palabras.' : 'No se encontró texto en la página.'));
    } catch (e) {
      aviso('OCR: ' + (e.message || e), true);
    }
    cubrir(null); estado('Listo.');
    pintarPanel(); pintarCapas();
  }
  function renderMiniaturasMarca() {
    ui.mini.querySelectorAll('.mi').forEach(function (d, i) {
      var p = st.paginas[i]; var m = d.querySelector('.marca');
      var ok = p && p.ocr && p.ocr.firma === firma(p);
      if (ok && !m) { m = document.createElement('span'); m.className = 'marca'; m.textContent = 'OCR'; d.appendChild(m); }
      if (!ok && m) m.remove();
    });
  }

  /* ================================================================ */
  /* Construir el PDF resultante                                        */
  /* ================================================================ */
  function textoWinAnsi(t) {
    return String(t).normalize('NFC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
      .replace(/[^\x20-\x7E\xA0-\xFF€]/g, '');
  }
  async function construirPdf() {
    var L = await cargarPdfLib();
    var src = null;
    try { src = await L.PDFDocument.load(st.bytes, { ignoreEncryption: true, updateMetadata: false }); } catch (e) { src = null; }
    var out = await L.PDFDocument.create();
    var fuente = await out.embedFont(L.StandardFonts.Helvetica);
    for (var i = 0; i < st.paginas.length; i++) {
      var p = st.paginas[i];
      estado('Preparando página ' + (i + 1) + ' de ' + st.paginas.length + '…', true);
      var page = await st.pdf.getPage(p.orig + 1);
      var rotTotal = (page.rotate + p.rot) % 360;
      var conOcr = st.incrustar && p.ocr && p.ocr.firma === firma(p) && p.ocr.palabras.length && p.letras <= 40;
      var imagen = !src || p.ang || tieneFiltros(p) || conOcr;
      if (!imagen) {
        var copiadas = await out.copyPages(src, [p.orig]);
        var cp = copiadas[0];
        cp.setRotation(L.degrees(rotTotal));
        if (p.recorte) {
          var vp = page.getViewport({ scale: 1, rotation: rotTotal }), r = p.recorte;
          var a = vp.convertToPdfPoint(r[0] * vp.width, r[1] * vp.height), b = vp.convertToPdfPoint(r[2] * vp.width, r[3] * vp.height);
          var x0 = Math.min(a[0], b[0]), y0 = Math.min(a[1], b[1]);
          cp.setCropBox(x0, y0, Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
        }
        out.addPage(cp);
        continue;
      }
      var guardado = cacheBase; cacheBase = { clave: '', canvas: null };
      var c = await vista(p, ESCALA_EXPORT, true);
      cacheBase = guardado;
      var jpg = await new Promise(function (res) { c.toBlob(res, 'image/jpeg', 0.9); });
      var img = await out.embedJpg(new Uint8Array(await jpg.arrayBuffer()));
      var w = c.width / ESCALA_EXPORT, h = c.height / ESCALA_EXPORT;
      var np = out.addPage([w, h]);
      np.drawImage(img, { x: 0, y: 0, width: w, height: h });
      if (conOcr) {
        np.pushOperators(L.pushGraphicsState(), L.setTextRenderingMode(L.TextRenderingMode.Invisible));
        p.ocr.palabras.forEach(function (pw) {
          var t = textoWinAnsi(pw.t); if (!t.trim()) return;
          var alto = pw.h * h, ancho = pw.w * w;
          var tam = Math.max(2, alto * 0.85);
          var natural = fuente.widthOfTextAtSize(t, tam);
          if (natural > 0) tam = Math.max(alto * 0.45, Math.min(alto * 1.4, tam * ancho / natural));
          try { np.drawText(t, { x: pw.x * w, y: h - (pw.y * h + alto * 0.8), size: tam, font: fuente }); } catch (e) { /* carácter no admitido */ }
        });
        np.pushOperators(L.popGraphicsState());
      }
      c.width = c.height = 0;
    }
    estado('Escribiendo PDF…', true);
    var bytes = await out.save({ useObjectStreams: true });
    estado('Listo.');
    return bytes;
  }
  function nombreSalida() { return st.nombre; }

  /* ================================================================ */
  /* Acciones principales                                               */
  /* ================================================================ */
  async function usar() {
    try {
      var f = st.file;
      if (st.cambios) {
        cubrir('Preparando PDF…');
        var bytes = await construirPdf();
        f = new File([bytes], nombreSalida(), { type: 'application/pdf', lastModified: Date.now() });
        if (st.ruta) f.__rutaOriginal = st.ruta;
      }
      cubrir(null);
      cerrar(f, true);
    } catch (e) { cubrir(null); estado('Listo.'); aviso('No se pudo preparar el PDF: ' + (e.message || e), true); }
  }
  async function guardar(modo) {
    try {
      cubrir(modo === 'copia' ? 'Guardando copia…' : 'Guardando PDF…');
      var bytes = st.cambios ? await construirPdf() : st.bytes.slice();
      if (st.ruta && hayLanzador()) {
        var r = await fetch('/__api/guardar-pdf?modo=' + modo + '&ruta=' + encodeURIComponent(st.ruta), { method: 'POST', headers: { 'X-Almacen': '1', 'Content-Type': 'application/pdf' }, body: new Blob([bytes], { type: 'application/pdf' }), cache: 'no-store' });
        var j = await r.json().catch(function () { return {}; });
        if (!r.ok || j.ok === false) {
          var msg = j.mensaje || ('Error ' + r.status);
          if (/acci[oó]n desconocida/i.test(msg)) msg = 'El lanzador de esta computadora es de una versión anterior. Ejecuta de nuevo INSTALAR_ACCESO_DIRECTO.bat.';
          throw new Error(msg);
        }
        if (modo === 'reemplazar') {
          await recargar(bytes);
          aviso('PDF guardado: ' + (j.nombre || st.nombre));
        } else aviso('Copia guardada junto al original: ' + (j.nombre || ''));
      } else if (modo === 'copia') {
        var nombre = st.nombre.replace(/\.pdf$/i, '') + ' (editado).pdf';
        var url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        var a = document.createElement('a'); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
        aviso('Copia descargada: ' + nombre);
      } else throw new Error('Aquí no se puede reemplazar el archivo original. Usa "Guardar copia".');
    } catch (e) { aviso('No se pudo guardar: ' + (e.message || e), true); }
    cubrir(null); estado('Listo.');
  }
  // Tras "Guardar", el PDF abierto pasa a ser el guardado (los cambios ya están dentro).
  async function recargar(bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var lib = await cargarPdfJs();
    try { await st.pdf.destroy(); } catch (e) { /* noop */ }
    st.bytes = u8.slice();
    st.pdf = await lib.getDocument({ data: u8.slice(), standardFontDataUrl: FONTS_URL, isEvalSupported: false }).promise;
    st.id = 'd' + Date.now();
    st.file = new File([u8], st.nombre, { type: 'application/pdf', lastModified: Date.now() });
    if (st.ruta) st.file.__rutaOriginal = st.ruta;
    st.paginas = [];
    for (var i = 0; i < Math.min(st.pdf.numPages, MAX_PAGINAS); i++) st.paginas.push(nuevaPagina(i));
    st.actual = Math.min(st.actual, st.paginas.length - 1);
    st.cambios = false;
    await leerTextos();
    pintarMiniaturas(); dibujar(); pintarPanel();
  }
  async function leerTextos() {
    for (var i = 0; i < st.paginas.length; i++) {
      var p = st.paginas[i];
      try {
        var page = await st.pdf.getPage(p.orig + 1);
        var tc = await page.getTextContent();
        var vp = page.getViewport({ scale: 1 });
        var pal = [];
        tc.items.forEach(function (it) {
          if (!it.str || !it.str.trim()) return;
          var tr = it.transform, alto = Math.hypot(tr[2], tr[3]) || 8, pt = vp.convertToViewportPoint(tr[4], tr[5]);
          pal.push({ t: it.str.trim(), x: pt[0], y: pt[1] - alto, w: it.width || alto, h: alto });
        });
        p.letras = pal.reduce(function (s, w) { return s + w.t.replace(/\s/g, '').length; }, 0);
        p.texto = lineas(pal);
      } catch (e) { p.letras = 0; p.texto = ''; }
    }
  }

  function cerrar(resultado, confirmado) {
    if (!st) return;
    if (!confirmado && st.cambios && !confirm('Tienes cambios sin usar ni guardar. ¿Cancelar la carga del PDF?')) return;
    var fin = st.resolver;
    try { st.pdf.destroy(); } catch (e) { /* noop */ }
    st = null; cacheBase = { clave: '', canvas: null };
    ui.raiz.classList.remove('abierto');
    document.documentElement.style.overflow = ui.overflowPrevio || '';
    fin(resultado);
  }

  async function abrir(file, indice, total) {
    construir();
    var lib = await cargarPdfJs();
    var buf = new Uint8Array(await file.arrayBuffer());
    var pdf = await lib.getDocument({ data: buf.slice(), standardFontDataUrl: FONTS_URL, isEvalSupported: false }).promise;
    return new Promise(function (resolve) {
      st = { id: 'd' + Date.now(), file: file, nombre: file.name || 'documento.pdf', ruta: file.__rutaOriginal || null, bytes: buf, pdf: pdf, paginas: [], actual: 0,
        zoom: 1, zoomAjuste: true, cambios: false, tab: 'ajustar', aTodas: false, recTodas: false, verCajas: true, incrustar: true, resolver: resolve };
      for (var i = 0; i < Math.min(pdf.numPages, MAX_PAGINAS); i++) st.paginas.push(nuevaPagina(i));
      $('epdfNombre').textContent = st.nombre;
      $('epdfSub').textContent = (total > 1 ? 'Archivo ' + indice + ' de ' + total + ' · ' : '') + pdf.numPages + ' página(s)' +
        (pdf.numPages > MAX_PAGINAS ? ' (se muestran las primeras ' + MAX_PAGINAS + ')' : '') + ' · Revisa y ajusta el PDF antes de cargarlo';
      ui.overflowPrevio = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      ui.raiz.classList.add('abierto');
      ui.raiz.tabIndex = -1; ui.raiz.focus();
      pintarMiniaturas(); pintarBotones(); pintarPanel();
      requestAnimationFrame(function () { dibujar(); });
      leerTextos().then(function () { if (st) pintarPanel(); });
    });
  }

  /* ================================================================ */
  /* Entrada: revisar los PDF antes de entregarlos al sistema           */
  /* ================================================================ */
  var cola = Promise.resolve();
  function revisar(files) {
    var lista = Array.prototype.slice.call(files || []);
    var trabajo = cola.then(async function () {
      var porRevisar = lista.filter(function (f) { return esPdf(f) && !revisados.has(f); });
      if (!porRevisar.length) return lista;
      var salida = [], n = 0;
      for (var i = 0; i < lista.length; i++) {
        var f = lista[i];
        if (!esPdf(f) || revisados.has(f)) { salida.push(f); continue; }
        n++;
        var r;
        try { r = await abrir(f, n, porRevisar.length); }
        catch (e) {
          // Si el editor no puede abrir el PDF (dañado, con contraseña…), se entrega tal cual.
          console.error(e);
          alert('No se pudo abrir el PDF en el editor (' + (e.message || e) + '). Se cargará sin cambios.');
          r = f;
        }
        if (!r) return [];      // canceló: no se carga nada
        revisados.add(r);
        salida.push(r);
      }
      return salida;
    });
    cola = trabajo.catch(function () {});
    return trabajo;
  }
  function entregarAInput(input, files) {
    try {
      var dt = new DataTransfer();
      files.forEach(function (f) { dt.items.add(f); });
      input.files = dt.files;
    } catch (e) { alert('No se pudo entregar el PDF: ' + (e.message || e)); return; }
    // DataTransfer crea objetos File nuevos: se marcan como ya revisados.
    Array.prototype.forEach.call(input.files, function (f) { revisados.add(f); });
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Cualquier <input type="file"> que acepte PDF y reciba archivos sin pasar por el editor
  // (selector del celular / navegador): se detiene, se abre el editor y luego se entrega.
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (!t || t.tagName !== 'INPUT' || t.type !== 'file' || !aceptaPdf(t) || t.hasAttribute('data-selector-navegador')) return;
    var fs = Array.prototype.slice.call(t.files || []);
    if (!fs.some(function (f) { return esPdf(f) && !revisados.has(f); })) return;
    e.stopImmediatePropagation(); e.stopPropagation();
    revisar(fs).then(function (r) {
      if (r && r.length) entregarAInput(t, r);
      else { try { t.value = ''; } catch (x) { /* noop */ } }
    });
  }, true);
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (!t || t.tagName !== 'INPUT' || t.type !== 'file' || !aceptaPdf(t) || t.hasAttribute('data-selector-navegador')) return;
    var fs = Array.prototype.slice.call(t.files || []);
    if (fs.some(function (f) { return esPdf(f) && !revisados.has(f); })) { e.stopImmediatePropagation(); e.stopPropagation(); }
  }, true);

  window.SistemaAlmacenEditorPdf = {
    revisar: revisar,
    abrir: function (file) { return revisar([file]); },
    marcarRevisado: function (f) { revisados.add(f); },
    _estado: function () { return st; }
  };
})();
