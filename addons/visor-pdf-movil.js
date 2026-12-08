/*
 * Sistema Almacén · v1.15 · Visor de PDF para la APK (y navegadores sin visor de PDF)
 * ------------------------------------------------------------------
 * El visor web de Android no sabe mostrar PDF: los PDF guardados (entradas, salidas
 * manuales, anexos…) se quedaban en blanco. Este visor dibuja los PDF con pdf.js:
 *   - Dentro de las ventanas del sistema (donde antes había un cuadro con el PDF).
 *   - A pantalla completa cuando el sistema "abre el PDF en otra ventana".
 * Con acercar/alejar, imprimir y guardar en el celular.
 * En las computadoras (Chrome con su visor de PDF) no hace nada.
 */
(function () {
  'use strict';
  if (window.SistemaAlmacenVisorPdf) return;

  function necesario() {
    if (window.__forzarVisorPdf) return true;
    if (window.__almacenApk) return true;
    try { if (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) return true; } catch (e) { /* noop */ }
    return navigator.pdfViewerEnabled === false;
  }

  var BASE = document.baseURI;
  var PDFJS_URL = new URL('recursos/pdfjs/pdf.min.mjs', BASE).href;
  var WORKER_URL = new URL('recursos/pdfjs/pdf.worker.min.mjs', BASE).href;
  var FONTS_URL = new URL('recursos/pdfjs/standard_fonts/', BASE).href;
  var pdfjs = null;
  async function cargarPdfJs() {
    if (pdfjs) return pdfjs;
    var m = await import(PDFJS_URL);
    m.GlobalWorkerOptions.workerSrc = WORKER_URL;
    pdfjs = m; return m;
  }

  var CSS = '' +
    '.vpm{display:flex;flex-direction:column;background:#525659;min-height:220px;overflow:hidden}' +
    '.vpm-barra{display:flex;align-items:center;gap:6px;padding:6px 8px;background:#1f2937;color:#e5e7eb;font:600 12px Inter,Arial,sans-serif;flex-wrap:wrap}' +
    '.vpm-barra .t{margin-right:auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:55%}' +
    '.vpm-barra button{border:1px solid #4b5563;background:#374151;color:#fff;border-radius:7px;padding:6px 10px;font:700 12px Inter,Arial,sans-serif;cursor:pointer}' +
    '.vpm-barra button:active{background:#1d4ed8}' +
    '.vpm-hojas{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:10px 6px;text-align:center}' +
    '.vpm-hojas canvas{display:block;margin:0 auto 10px;background:#fff;box-shadow:0 2px 10px rgba(0,0,0,.45);max-width:none}' +
    '.vpm-msg{color:#fff;font:600 13px Inter,Arial,sans-serif;padding:30px 12px}' +
    '#vpmPantalla{position:fixed;inset:0;z-index:2147482500;display:flex}' +
    '#vpmPantalla .vpm{flex:1}';

  function estilos() { if (!document.getElementById('vpmCss')) { var s = document.createElement('style'); s.id = 'vpmCss'; s.textContent = CSS; document.head.appendChild(s); } }

  function aBytes(fuente) {
    if (fuente instanceof Blob) return fuente.arrayBuffer().then(function (b) { return new Uint8Array(b); });
    if (fuente instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(fuente));
    if (fuente instanceof Uint8Array) return Promise.resolve(fuente);
    return fetch(String(fuente)).then(function (r) { return r.arrayBuffer(); }).then(function (b) { return new Uint8Array(b); });
  }
  function esPdfBytes(u8) { return u8 && u8.length > 4 && u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46; }

  // Crea un visor dentro de "cont". Devuelve { destruir() }.
  function montar(cont, bytes, nombre, opciones) {
    estilos();
    opciones = opciones || {};
    var raiz = document.createElement('div'); raiz.className = 'vpm';
    raiz.innerHTML = '<div class="vpm-barra"><span class="t"></span>' +
      '<button type="button" data-a="menos" aria-label="Alejar">−</button><button type="button" data-a="mas" aria-label="Acercar">+</button>' +
      '<button type="button" data-a="imprimir">Imprimir</button><button type="button" data-a="guardar">Guardar</button>' +
      (opciones.cerrar ? '<button type="button" data-a="cerrar">Cerrar</button>' : '') +
      '</div><div class="vpm-hojas"><div class="vpm-msg">Cargando PDF…</div></div>';
    raiz.querySelector('.t').textContent = nombre || 'PDF';
    cont.appendChild(raiz);
    var hojas = raiz.querySelector('.vpm-hojas');
    var doc = null, zoom = 1, vivo = true, turno = 0;

    async function pintar() {
      if (!doc || !vivo) return;
      var mio = ++turno;
      var ancho = Math.max(200, hojas.clientWidth - 16);
      var dpr = Math.min(2, window.devicePixelRatio || 1);
      hojas.innerHTML = '';
      for (var i = 1; i <= doc.numPages; i++) {
        if (mio !== turno || !vivo) return;
        var page = await doc.getPage(i);
        var vp1 = page.getViewport({ scale: 1 });
        var escala = (ancho / vp1.width) * zoom;
        var vp = page.getViewport({ scale: escala * dpr });
        var c = document.createElement('canvas');
        c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        c.style.width = Math.round(vp.width / dpr) + 'px'; c.style.height = Math.round(vp.height / dpr) + 'px';
        hojas.appendChild(c);
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp, background: '#ffffff' }).promise;
      }
    }
    function guardar() {
      var url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      var a = document.createElement('a'); a.href = url; a.download = nombre || 'documento.pdf';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    }
    raiz.querySelector('.vpm-barra').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      var a = b.getAttribute('data-a');
      if (a === 'mas') { zoom = Math.min(4, zoom * 1.25); pintar(); }
      else if (a === 'menos') { zoom = Math.max(0.4, zoom / 1.25); pintar(); }
      else if (a === 'imprimir') imprimir(bytes, nombre);
      else if (a === 'guardar') guardar();
      else if (a === 'cerrar' && opciones.cerrar) opciones.cerrar();
    });
    var ro = null;
    if (window.ResizeObserver) { var ultimo = 0; ro = new ResizeObserver(function () { var w = hojas.clientWidth; if (doc && Math.abs(w - ultimo) > 30) { ultimo = w; pintar(); } }); ro.observe(hojas); }

    cargarPdfJs().then(function (lib) {
      return lib.getDocument({ data: bytes.slice(), standardFontDataUrl: FONTS_URL, isEvalSupported: false }).promise;
    }).then(function (d) { doc = d; if (vivo) pintar(); })
      .catch(function (err) { hojas.innerHTML = '<div class="vpm-msg">No se pudo mostrar el PDF: ' + String(err && err.message || err).replace(/[<>&]/g, '') + '</div>'; });

    return {
      raiz: raiz,
      destruir: function () { vivo = false; if (ro) ro.disconnect(); try { if (doc) doc.destroy(); } catch (e) { /* noop */ } raiz.remove(); }
    };
  }

  // Imprimir: en la APK se manda el PDF tal cual al servicio de impresión de Android.
  function imprimir(bytes, nombre) {
    if (window.AlmacenNativo && typeof window.AlmacenNativo.imprimirPdf === 'function') {
      var bin = '', paso = 0x8000;
      for (var i = 0; i < bytes.length; i += paso) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + paso));
      window.AlmacenNativo.imprimirPdf(btoa(bin), nombre || 'Documento');
      return;
    }
    // Sin la APK: se imprime como imágenes de las páginas.
    cargarPdfJs().then(function (lib) { return lib.getDocument({ data: bytes.slice(), standardFontDataUrl: FONTS_URL, isEvalSupported: false }).promise; })
      .then(async function (doc) {
        var imgs = [];
        for (var p = 1; p <= doc.numPages; p++) {
          var page = await doc.getPage(p), vp = page.getViewport({ scale: 2 });
          var c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
          await page.render({ canvasContext: c.getContext('2d'), viewport: vp, background: '#ffffff' }).promise;
          imgs.push(c.toDataURL('image/jpeg', 0.92));
        }
        var w = window.open('', '_blank'); if (!w) return;
        w.document.write('<!DOCTYPE html><html><head><title>' + (nombre || 'PDF') + '</title><style>@page{margin:0}body{margin:0}img{display:block;width:100%;page-break-after:always}</style></head><body>' +
          imgs.map(function (s) { return '<img src="' + s + '">'; }).join('') + '</body></html>');
        w.document.close(); setTimeout(function () { w.print(); }, 300);
      });
  }

  /* ---------------- Pantalla completa ---------------- */
  var pantalla = null;
  function abrir(fuente, nombre) {
    return aBytes(fuente).then(function (bytes) {
      cerrarPantalla();
      var cont = document.createElement('div'); cont.id = 'vpmPantalla'; cont.className = 'no-print';
      document.body.appendChild(cont);
      var v = montar(cont, bytes, nombre || 'PDF', { cerrar: cerrarPantalla });
      pantalla = { cont: cont, visor: v };
      if (window.history && history.pushState) { try { history.pushState({ vpm: 1 }, ''); } catch (e) { /* noop */ } }
      return { imprimir: function () { imprimir(bytes, nombre); }, cerrar: cerrarPantalla };
    });
  }
  function cerrarPantalla() {
    if (!pantalla) return;
    pantalla.visor.destruir(); pantalla.cont.remove(); pantalla = null;
  }
  window.addEventListener('popstate', function () { if (pantalla) cerrarPantalla(); });

  /* ---------------- Cuadros (iframe) que muestran un PDF ---------------- */
  var enUso = new WeakMap();
  function revisarIframe(f) {
    var src = f.getAttribute('src') || '';
    var previo = enUso.get(f);
    if (previo && previo.src === src) return;
    if (previo) { previo.visor && previo.visor.destruir(); if (previo.caja) previo.caja.remove(); f.style.display = previo.display; enUso.delete(f); }
    if (!/^(blob:|data:application\/pdf)/i.test(src)) return;
    var url = src.split('#')[0];
    var reg = { src: src, display: f.style.display, caja: null, visor: null };
    enUso.set(f, reg);
    aBytes(url).then(function (bytes) {
      if (enUso.get(f) !== reg || !esPdfBytes(bytes)) { if (enUso.get(f) === reg) enUso.delete(f); return; }
      var caja = document.createElement('div');
      caja.className = f.className; caja.style.cssText = f.style.cssText;
      caja.style.display = 'flex'; caja.style.flexDirection = 'column';
      var alto = f.getBoundingClientRect().height;
      if (alto > 50) caja.style.height = alto + 'px'; else if (!caja.style.height) caja.style.minHeight = '60vh';
      f.parentNode.insertBefore(caja, f.nextSibling);
      f.style.display = 'none';
      reg.caja = caja;
      reg.visor = montar(caja, bytes, f.getAttribute('title') || 'PDF');
      reg.visor.raiz.style.flex = '1';
    }).catch(function () { if (enUso.get(f) === reg) enUso.delete(f); });
  }
  function limpiarHuerfanos() {
    // Si el sistema quitó el cuadro original, se quita también el visor.
    document.querySelectorAll('.vpm').forEach(function (v) {
      var caja = v.parentNode;
      if (!caja || caja.id === 'vpmPantalla') return;
      var f = caja.previousElementSibling;
      if (!f || f.tagName !== 'IFRAME' || !document.body.contains(f)) { caja.remove(); }
    });
  }
  function iniciar() {
    if (!necesario()) return;
    estilos();
    document.querySelectorAll('iframe[src]').forEach(revisarIframe);
    new MutationObserver(function (muts) {
      var limpiar = false;
      muts.forEach(function (m) {
        if (m.type === 'attributes' && m.target.tagName === 'IFRAME') revisarIframe(m.target);
        else if (m.type === 'childList') {
          m.addedNodes.forEach(function (n) {
            if (n.nodeType !== 1) return;
            if (n.tagName === 'IFRAME') revisarIframe(n);
            else if (n.querySelectorAll) n.querySelectorAll('iframe[src]').forEach(revisarIframe);
          });
          if (m.removedNodes.length) limpiar = true;
        }
      });
      if (limpiar) limpiarHuerfanos();
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();

  window.SistemaAlmacenVisorPdf = { necesario: necesario, abrir: abrir, cerrar: cerrarPantalla, imprimir: function (fuente, nombre) { return aBytes(fuente).then(function (b) { imprimir(b, nombre); }); } };
})();
