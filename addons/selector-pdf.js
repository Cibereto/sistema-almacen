/*
 * Sistema Almacén · v1.10 · Explorador de PDF propio (corrección definitiva del congelamiento)
 * ------------------------------------------------------------------
 * Problema (visto en el Administrador de tareas): al abrir la ventana "Abrir" de
 * Windows desde Edge/Chrome, el proceso "Utilidad: Utilidades de Windows" queda en
 * "No responde" y congela la página. Esa ventana carga extensiones del Explorador
 * (vista previa/miniaturas de PDF de Acrobat, Google Drive…) y alguna se traba.
 *
 * Solución: para TODOS los botones que cargan PDF ya no se abre la ventana de Windows.
 * El lanzador (PowerShell) lista las carpetas y PDF con .NET (sin extensiones ni
 * miniaturas) y el sistema muestra su propio explorador. El PDF elegido se entrega al
 * botón exactamente igual que si viniera de la ventana de Windows.
 *   - Se interceptan todos los <input type="file"> que aceptan PDF (los del sistema
 *     original y los complementos).
 *   - Arrastrar y soltar sigue funcionando en las zonas marcadas.
 *   - Solo si el sistema se abrió sin el lanzador se usa el selector del navegador.
 */
(function () {
  'use strict';

  var CLAVE_ULTIMA = 'SistemaAlmacen_ExploradorPdf_Ultima_v1';
  var H = { 'X-Almacen': '1' };

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function esPdf(f) { return f && (/\.pdf$/i.test(f.name || '') || f.type === 'application/pdf'); }
  function aceptaPdf(input) { var a = String(input.getAttribute('accept') || '').toLowerCase(); return /pdf/.test(a); }
  function hayLanzador() { return location.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(location.hostname); }
  function tam(n) { n = Number(n || 0); return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function fecha(ms) { var d = new Date(ms); return isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-MX') + ' ' + d.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }); }
  function norm(v) { return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }

  async function api(accion, ruta) {
    var r = await fetch('/__api/' + accion + (ruta != null ? '?ruta=' + encodeURIComponent(ruta) : ''), { headers: H, cache: 'no-store' });
    var j = await r.json().catch(function () { return { ok: false, mensaje: 'Respuesta no válida del lanzador.' }; });
    if (!r.ok || j.ok === false) {
      var e = new Error(j.mensaje || ('El lanzador respondió ' + r.status));
      e.sinSoporte = r.status === 404 && (!j.mensaje || /acci[oó]n desconocida/i.test(j.mensaje));
      throw e;
    }
    return j;
  }
  async function leerPdf(ruta, nombre, mod) {
    var r = await fetch('/__api/leer-pdf?ruta=' + encodeURIComponent(ruta), { headers: H, cache: 'no-store' });
    if (!r.ok) { var j = await r.json().catch(function () { return {}; }); throw new Error(j.mensaje || 'No se pudo leer el PDF.'); }
    var buf = await r.arrayBuffer();
    var f = new File([buf], nombre, { type: 'application/pdf', lastModified: mod || Date.now() });
    f.__rutaOriginal = ruta;   // v1.14: el editor de PDF puede reemplazar este archivo al "Guardar"
    return f;
  }

  /* ================================================================ */
  /* Explorador                                                        */
  /* ================================================================ */
  var exp = null; // { multiple, resolve, ruta, lugares, listado, sel:Set, filtro }

  function abrirExplorador(opciones) {
    return new Promise(function (resolve) {
      if (exp) { exp.resolve([]); }
      exp = { multiple: !!(opciones && opciones.multiple), resolve: resolve, ruta: null, lugares: [], listado: null, sel: {}, filtro: '' };
      var m = $('expPdfModal');
      if (!m) {
        m = document.createElement('div');
        m.id = 'expPdfModal';
        m.className = 'no-print fixed inset-0 z-[150] hidden items-center justify-center bg-slate-950/70 p-2 sm:p-4 backdrop-blur-sm';
        m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'Elegir PDF');
        document.body.appendChild(m);
      }
      m.innerHTML = '<div class="flex h-[86vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
        '<div class="flex items-center justify-between gap-3 bg-slate-900 px-5 py-3 text-white"><div><p class="text-[10px] font-black uppercase tracking-[.2em] text-slate-300">Sistema Almacén</p><h3 class="text-base font-extrabold"><i class="fas fa-file-pdf mr-2 text-rose-400"></i>Elegir PDF' + (exp.multiple ? ' (puedes marcar varios)' : '') + '</h3></div>' +
        '<button type="button" id="expCerrar" class="rounded-lg bg-white/10 px-3 py-1 text-sm font-bold hover:bg-white/20" aria-label="Cerrar">✕</button></div>' +
        '<div class="flex min-h-0 flex-1">' +
        '<nav id="expLugares" class="w-48 shrink-0 space-y-1 overflow-auto border-r border-slate-200 bg-slate-50 p-2" aria-label="Lugares"></nav>' +
        '<div class="flex min-w-0 flex-1 flex-col">' +
        '<div class="flex flex-wrap items-center gap-2 border-b border-slate-200 p-2">' +
        '<button type="button" id="expSubir" class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700" title="Carpeta anterior"><i class="fas fa-arrow-up"></i></button>' +
        '<input id="expRuta" class="min-w-[200px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-xs" spellcheck="false" title="Escribe una ruta y presiona Enter">' +
        '<input id="expFiltro" type="search" placeholder="Filtrar por nombre" class="w-48 rounded-lg border border-slate-300 px-3 py-1.5 text-xs"></div>' +
        '<div id="expLista" class="min-h-0 flex-1 overflow-auto" role="listbox"></div>' +
        '<p id="expEstado" class="border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500" aria-live="polite"></p></div></div>' +
        '<div class="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">' +
        '<span class="mr-auto text-[11px] text-slate-500">Solo se muestran carpetas y archivos PDF. Doble clic en un PDF para abrirlo.</span>' +
        '<button type="button" id="expCancelar" class="rounded-lg bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700">Cancelar</button>' +
        '<button type="button" id="expAbrir" disabled class="rounded-lg bg-emerald-700 px-5 py-2 text-xs font-bold text-white disabled:opacity-40"><i class="fas fa-folder-open mr-1"></i>Abrir</button></div></div>';
      m.classList.remove('hidden'); m.classList.add('flex');
      $('expCerrar').onclick = $('expCancelar').onclick = function () { terminar([]); };
      $('expAbrir').onclick = confirmar;
      $('expSubir').onclick = function () { if (exp && exp.listado && exp.listado.padre) ir(exp.listado.padre); };
      $('expRuta').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); ir($('expRuta').value.trim()); } });
      $('expFiltro').addEventListener('input', function (e) { exp.filtro = e.target.value; pintarLista(); });
      m.onkeydown = function (e) { if (e.key === 'Escape') { e.preventDefault(); terminar([]); } };
      iniciar();
    });
  }

  async function iniciar() {
    estado('Cargando lugares…');
    try {
      var j = await api('explorar-lugares');
      exp.lugares = j.lugares || [];
    } catch (e) {
      if (e.sinSoporte) { aviso('El lanzador de esta computadora es de una versión anterior y todavía no tiene el explorador de PDF. Cierra el sistema, ejecuta una vez INSTALAR_ACCESO_DIRECTO.bat (en la carpeta del sistema en Google Drive) y vuelve a abrirlo.'); return; }
      aviso('No se pudo comunicar con el lanzador: ' + (e.message || e)); return;
    }
    var nav = $('expLugares');
    var iconos = { download: 'fa-download', desktop: 'fa-desktop', folder: 'fa-folder', warehouse: 'fa-warehouse', cloud: 'fa-cloud', user: 'fa-user', hdd: 'fa-hard-drive' };
    nav.innerHTML = exp.lugares.map(function (l, i) {
      return '<button type="button" data-lugar="' + i + '" class="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-slate-700 hover:bg-slate-200" title="' + esc(l.ruta) + '"><i class="fas ' + (iconos[l.icono] || 'fa-folder') + ' w-4 text-slate-500"></i><span class="truncate">' + esc(l.nombre) + '</span></button>';
    }).join('');
    nav.querySelectorAll('[data-lugar]').forEach(function (b) { b.onclick = function () { ir(exp.lugares[Number(b.getAttribute('data-lugar'))].ruta); }; });
    var ultima = ''; try { ultima = localStorage.getItem(CLAVE_ULTIMA) || ''; } catch (e) { /* noop */ }
    var inicio = ultima || (exp.lugares[0] && exp.lugares[0].ruta);
    if (inicio) { var ok = await ir(inicio, true); if (!ok && exp && exp.lugares[0] && inicio !== exp.lugares[0].ruta) ir(exp.lugares[0].ruta); }
  }

  var pidiendo = 0;
  async function ir(ruta, silencioso) {
    if (!exp || !ruta) return false;
    var mio = ++pidiendo;
    estado('Abriendo ' + ruta + '…');
    $('expLista').innerHTML = '<div class="flex h-full items-center justify-center p-10 text-sm text-slate-500"><i class="fas fa-spinner fa-spin mr-2"></i>Leyendo carpeta…</div>';
    try {
      var j = await api('explorar', ruta);
      if (!exp || mio !== pidiendo) return false;
      exp.listado = j; exp.sel = {}; exp.filtro = ''; $('expFiltro').value = '';
      $('expRuta').value = j.ruta;
      $('expSubir').disabled = !j.padre;
      try { localStorage.setItem(CLAVE_ULTIMA, j.ruta); } catch (e) { /* noop */ }
      pintarLista();
      return true;
    } catch (e) {
      if (!exp || mio !== pidiendo) return false;
      if (e.sinSoporte) { aviso('El lanzador de esta computadora es de una versión anterior y todavía no tiene el explorador de PDF. Cierra el sistema, ejecuta una vez INSTALAR_ACCESO_DIRECTO.bat (en la carpeta del sistema en Google Drive) y vuelve a abrirlo.'); return false; }
      if (!silencioso) aviso(e.message || String(e));
      else { $('expLista').innerHTML = ''; estado(''); }
      return false;
    }
  }

  function pintarLista() {
    var l = exp && exp.listado; if (!l) return;
    var f = norm(exp.filtro);
    var car = (l.carpetas || []).filter(function (c) { return !f || norm(c.nombre).indexOf(f) >= 0; }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es', { numeric: true }); });
    var arc = (l.archivos || []).filter(function (a) { return !f || norm(a.nombre).indexOf(f) >= 0; }).sort(function (a, b) { return (b.mod || 0) - (a.mod || 0); });
    var html = car.map(function (c) {
      return '<div role="option" tabindex="0" data-carpeta="' + esc(c.nombre) + '" class="flex cursor-pointer items-center gap-3 border-b border-slate-100 px-4 py-2 text-sm hover:bg-amber-50"><i class="fas fa-folder text-amber-500"></i><span class="truncate">' + esc(c.nombre) + '</span></div>';
    }).join('') + arc.map(function (a) {
      var on = !!exp.sel[a.nombre];
      return '<div role="option" tabindex="0" aria-selected="' + on + '" data-archivo="' + esc(a.nombre) + '" class="flex cursor-pointer items-center gap-3 border-b border-slate-100 px-4 py-2 text-sm ' + (on ? 'bg-emerald-100' : 'hover:bg-emerald-50') + '">' +
        (exp.multiple ? '<input type="checkbox" tabindex="-1" ' + (on ? 'checked' : '') + ' class="pointer-events-none">' : '') +
        '<i class="fas fa-file-pdf text-rose-600"></i><span class="min-w-0 flex-1 truncate font-semibold">' + esc(a.nombre) + '</span><span class="shrink-0 text-[11px] text-slate-500">' + esc(fecha(a.mod)) + '</span><span class="w-16 shrink-0 text-right text-[11px] text-slate-500">' + tam(a.tam) + '</span></div>';
    }).join('');
    $('expLista').innerHTML = html || '<div class="p-10 text-center text-sm text-slate-500">' + (f ? 'Nada coincide con el filtro.' : 'Esta carpeta no tiene subcarpetas ni archivos PDF.') + '</div>';
    $('expLista').querySelectorAll('[data-carpeta]').forEach(function (el) {
      var abrir = function () { ir(joinRuta(l.ruta, el.getAttribute('data-carpeta'))); };
      el.onclick = abrir; el.onkeydown = function (e) { if (e.key === 'Enter') abrir(); };
    });
    $('expLista').querySelectorAll('[data-archivo]').forEach(function (el) {
      var n = el.getAttribute('data-archivo');
      el.onclick = function () { if (exp.multiple) { if (exp.sel[n]) delete exp.sel[n]; else exp.sel[n] = true; } else { exp.sel = {}; exp.sel[n] = true; } pintarLista(); };
      el.ondblclick = function () { exp.sel = {}; exp.sel[n] = true; confirmar(); };
      el.onkeydown = function (e) { if (e.key === 'Enter') { exp.sel = {}; exp.sel[n] = true; confirmar(); } };
    });
    var nSel = Object.keys(exp.sel).length;
    $('expAbrir').disabled = !nSel;
    estado((l.carpetas || []).length + ' carpeta(s) · ' + (l.archivos || []).length + ' PDF' + (nSel ? ' · ' + nSel + ' seleccionado(s)' : ''));
  }
  function joinRuta(base, nombre) { var sep = base.indexOf('\\') >= 0 || /^[A-Za-z]:/.test(base) ? '\\' : '/'; return base.replace(/[\\\/]+$/, '') + sep + nombre; }
  function estado(t) { var e = $('expEstado'); if (e) e.textContent = t; }
  function aviso(t) { var l = $('expLista'); if (l) l.innerHTML = '<div class="m-4 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900"><i class="fas fa-triangle-exclamation mr-2"></i>' + esc(t) + '</div>'; estado(''); }

  async function confirmar() {
    if (!exp || !exp.listado) return;
    var nombres = Object.keys(exp.sel);
    if (!nombres.length) return;
    var b = $('expAbrir'); b.disabled = true; b.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i>Abriendo…';
    try {
      var files = [];
      for (var i = 0; i < nombres.length; i++) {
        estado('Leyendo ' + nombres[i] + '… (si está en Google Drive puede tardar en descargarse)');
        var meta = (exp.listado.archivos || []).filter(function (a) { return a.nombre === nombres[i]; })[0] || {};
        files.push(await leerPdf(joinRuta(exp.listado.ruta, nombres[i]), nombres[i], meta.mod));
      }
      terminar(files);
    } catch (e) {
      alert('No se pudo abrir el PDF: ' + (e.message || e));
      b.disabled = false; b.innerHTML = '<i class="fas fa-folder-open mr-1"></i>Abrir';
    }
  }
  function terminar(files) {
    var e = exp; exp = null;
    var m = $('expPdfModal'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
    if (e) e.resolve(files || []);
  }

  /* ================================================================ */
  /* API pública                                                       */
  /* ================================================================ */
  async function elegir(opciones) {
    opciones = opciones || {};
    if (hayLanzador()) return abrirExplorador(opciones);
    return elegirNavegador(opciones);
  }
  // Solo cuando el sistema se abre SIN el lanzador (archivo directo): selector del navegador.
  function elegirNavegador(opciones) {
    return new Promise(function (resolve) {
      var input = document.createElement('input');
      input.type = 'file'; input.accept = 'application/pdf,.pdf'; input.multiple = !!opciones.multiple;
      input.setAttribute('data-selector-navegador', '1');
      input.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
      var listo = false;
      function fin(fs) { if (listo) return; listo = true; setTimeout(function () { input.remove(); }, 0); resolve(fs); }
      input.addEventListener('change', function () { fin(Array.prototype.slice.call(input.files || []).filter(esPdf)); });
      input.addEventListener('cancel', function () { fin([]); });
      document.body.appendChild(input);
      input.click();
    });
  }

  // v1.14: antes de entregar los PDF al sistema se abren en el editor (visor, ajustes y OCR).
  function revisarPdfs(fs) {
    var ed = window.SistemaAlmacenEditorPdf;
    return ed ? ed.revisar(fs) : Promise.resolve(fs);
  }

  // Entrega los PDF al <input> como si vinieran de la ventana de Windows.
  function entregarAInput(input, files) {
    try {
      var dt = new DataTransfer();
      files.forEach(function (f) { dt.items.add(f); });
      input.files = dt.files;
      if (window.SistemaAlmacenEditorPdf) Array.prototype.forEach.call(input.files, window.SistemaAlmacenEditorPdf.marcarRevisado);
    } catch (e) { console.error(e); alert('No se pudo entregar el PDF al formulario: ' + (e.message || e)); return; }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // Todos los <input type="file"> que aceptan PDF usan el explorador propio.
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || t.tagName !== 'INPUT' || t.type !== 'file' || t.disabled) return;
    if (t.hasAttribute('data-selector-navegador') || !aceptaPdf(t) || !hayLanzador()) return;
    e.preventDefault();
    e.stopPropagation();
    abrirExplorador({ multiple: t.multiple }).then(function (fs) { return fs.length ? revisarPdfs(t.multiple ? fs : fs.slice(0, 1)) : []; })
      .then(function (fs) { if (fs && fs.length) entregarAInput(t, fs); });
  }, true);

  // Zonas con arrastrar/soltar (Leer factura, Excel desde factura, Nota de entrada).
  function conectar(zona, input, alElegir, opciones) {
    if (!zona || zona.__selectorPdf) return;
    zona.__selectorPdf = true;
    opciones = opciones || { multiple: input ? input.multiple : true };
    var entregarOriginal = alElegir;
    alElegir = function (fs) { revisarPdfs(fs).then(function (r) { if (r && r.length) entregarOriginal(r); }); };
    zona.addEventListener('click', function (e) {
      if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'checkbox') return;
      e.preventDefault(); e.stopPropagation();
      elegir(opciones).then(function (fs) { if (fs.length) alElegir(opciones.multiple ? fs : fs.slice(0, 1)); });
    }, true);
    if (input) input.addEventListener('change', function () {
      var fs = Array.prototype.slice.call(input.files || []).filter(esPdf);
      input.value = '';
      if (fs.length) alElegir(fs);
    });
    ['dragenter', 'dragover'].forEach(function (ev) { zona.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); zona.classList.add('ring-2', 'ring-emerald-400'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { zona.addEventListener(ev, function () { zona.classList.remove('ring-2', 'ring-emerald-400'); }); });
    zona.addEventListener('drop', function (e) {
      e.preventDefault(); e.stopPropagation();
      var fs = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []).filter(esPdf);
      if (!opciones.multiple) fs = fs.slice(0, 1);
      if (fs.length) alElegir(fs); else alert('Suelta archivos PDF.');
    });
  }

  window.addEventListener('dragover', function (e) { var t = e.target; if (t && t.tagName === 'INPUT' && t.type === 'file') return; if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault(); });
  window.addEventListener('drop', function (e) { var t = e.target; if (t && t.tagName === 'INPUT' && t.type === 'file') return; if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) e.preventDefault(); });

  window.SistemaAlmacenPdf = { elegir: elegir, conectar: conectar, explorador: abrirExplorador };
})();
