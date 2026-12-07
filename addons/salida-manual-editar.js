/*
 * Historial → salidas manuales (PDF): botón "Editar" para transcribir sus productos.
 *
 * Se abre una ventana con el PDF arriba y una Salida de Almacén abajo. Lo que se capture se
 * guarda en el MISMO registro de la salida manual (mismo folio FM, misma fecha): no se crea
 * una salida nueva ni un archivo en SALIDA_DIGITAL. Con sus productos capturados, la salida
 * manual se descuenta del inventario igual que una Nota de Salida.
 * Disponible para quien puede editar salidas (ADMIN y ALMACEN).
 */
(function () {
  'use strict';
  if (window.__salidaManualEditarCargado) return;
  window.__salidaManualEditarCargado = true;

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function norm(v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  function rol() { try { return currentSessionAccount ? String(currentSessionAccount.role || '') : ''; } catch (e) { return ''; } }
  function puedeEditar() { return ['ADMIN', 'ALMACEN'].indexOf(rol()) >= 0; }
  function usuario() { try { return currentSessionAccount ? (currentSessionAccount.fullName || currentSessionAccount.username) + ' (' + currentSessionAccount.role + ')' : ''; } catch (e) { return ''; } }
  function esManual(h) { try { return isManualHistorialEntry(h); } catch (e) { return /^FM-/i.test(String(h && h.folio)); } }

  var st = null; // { folio, entrada, filas, pdfUrl, sucio }
  var indice = null;

  function prepararCatalogo() {
    var cat = typeof getCatalog === 'function' ? getCatalog() : [];
    indice = { porDesc: {}, porCodigo: {}, lista: cat };
    cat.forEach(function (x) {
      if (x.desc) indice.porDesc[norm(x.desc)] = x;
      if (x.code) indice.porCodigo[String(x.code).toUpperCase()] = x;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Ventana                                                             */
  /* ------------------------------------------------------------------ */
  function modal() {
    var m = $('salidaManualModal');
    if (m) return m;
    m = document.createElement('div');
    m.id = 'salidaManualModal';
    m.className = 'no-print fixed inset-0 z-[135] hidden items-center justify-center bg-slate-950/75 p-2 sm:p-4 backdrop-blur-sm';
    m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-labelledby', 'smTitulo');
    m.innerHTML =
      '<div class="flex h-[96vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex items-center justify-between gap-3 bg-red-800 px-5 py-3 text-white"><div><p class="text-[10px] font-black uppercase tracking-[.2em] text-red-200">Salida manual digitalizada</p><h3 id="smTitulo" class="text-lg font-extrabold"><i class="fas fa-pen-to-square mr-2"></i>Transcribir productos</h3></div>' +
      '<button type="button" data-sm-cerrar class="rounded-lg bg-white/10 px-3 py-2 hover:bg-white/20" aria-label="Cerrar"><i class="fas fa-times"></i></button></div>' +
      '<div class="min-h-0 flex-1 overflow-y-auto bg-slate-100">' +
      '<div class="border-b border-slate-300 bg-slate-700 p-2"><iframe id="smPdf" title="PDF de la salida manual" class="h-[42vh] w-full rounded bg-white"></iframe></div>' +
      '<div id="smNota" class="p-4"></div></div>' +
      '<div id="smPie" class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-5 py-3"></div></div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) {
      if (e.target.closest('[data-sm-cerrar]')) cerrar();
      var q = e.target.closest('[data-sm-quitar]');
      if (q) { st.filas.splice(Number(q.dataset.smQuitar), 1); st.sucio = true; pintarFilas(); }
    });
    m.addEventListener('input', alEscribir);
    m.addEventListener('change', alCambiar);
    return m;
  }

  function cerrar(forzar) {
    if (!forzar && st && st.sucio && !confirm('Hay cambios sin guardar en la transcripción. ¿Cerrar sin guardar?')) return;
    var m = $('salidaManualModal'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
    if (st && st.pdfUrl) URL.revokeObjectURL(st.pdfUrl);
    var f = $('smPdf'); if (f) f.src = 'about:blank';
    st = null;
  }

  async function abrir(folio) {
    if (!puedeEditar()) { alert('Solo ADMIN y ALMACEN pueden editar salidas.'); return; }
    var h = (typeof getHistorial === 'function' ? getHistorial() : []).filter(function (x) { return String(x.folio) === String(folio); })[0];
    if (!h || !esManual(h)) { alert('No se encontró la salida manual ' + folio + '.'); return; }
    if (h.cancelado) { alert('La salida manual ' + folio + ' está cancelada; no se puede editar.'); return; }
    prepararCatalogo();
    var filas = (Array.isArray(h.partidas) ? h.partidas : []).map(function (p) { return { cat: p.cat || '', cant: p.cant || '', unit: p.unit || '', desc: p.desc || '', code: p.code || '' }; });
    while (filas.length < 5) filas.push({ cat: '', cant: '', unit: '', desc: '', code: '' });
    st = { folio: String(h.folio), entrada: h, filas: filas, sucio: false, cargueseA: h.cargueseA || '', entregadoA: h.entregadoA || '', concepto: h.concepto && h.concepto !== 'Salida manual digitalizada (PDF)' ? h.concepto : '' };
    var m = modal(); m.classList.remove('hidden'); m.classList.add('flex');
    $('smTitulo').innerHTML = '<i class="fas fa-pen-to-square mr-2"></i>Transcribir productos · ' + esc(st.folio);
    pintarNota();
    // PDF arriba (solo se lee; no se modifica).
    try {
      var manual = await salidasDirHandle.getDirectoryHandle('SALIDA_MANUAL', { create: false });
      var fh = await manual.getFileHandle(h.archivoPdf || (h.folio + '.pdf'), { create: false });
      var file = await fh.getFile();
      st.pdfUrl = URL.createObjectURL(new Blob([await file.arrayBuffer()], { type: 'application/pdf' }));
      $('smPdf').src = st.pdfUrl;
    } catch (e) {
      $('smPdf').srcdoc = '<p style="font:14px system-ui;padding:20px;color:#9f1239">No se encontró el PDF ' + esc(h.archivoPdf || '') + ' en SALIDA_MANUAL.</p>';
    }
  }

  function pintarNota() {
    var cat = indice.lista;
    var uniq = function (arr) { return arr.filter(function (v, i, a) { return v && a.indexOf(v) === i; }); };
    var html =
      '<datalist id="smDescs">' + cat.map(function (x) { return '<option value="' + esc(x.desc) + '">' + esc((x.code || '') + ' · ' + (x.unit || '')) + '</option>'; }).join('') + '</datalist>' +
      '<datalist id="smCodigos">' + cat.filter(function (x) { return x.code; }).map(function (x) { return '<option value="' + esc(x.code) + '">' + esc(x.desc) + '</option>'; }).join('') + '</datalist>' +
      '<datalist id="smUnidades">' + uniq(cat.map(function (x) { return String(x.unit || '').trim(); }).concat(['PZA', 'CJA', 'PAQ', 'LTS', 'KG', 'MTS', 'ROL', 'PAR', 'JGO'])).map(function (u) { return '<option value="' + esc(u) + '">'; }).join('') + '</datalist>' +
      '<datalist id="smCategorias">' + uniq(cat.map(function (x) { return String(x.cat || '').trim(); })).map(function (u) { return '<option value="' + esc(u) + '">'; }).join('') + '</datalist>' +
      '<div class="mx-auto max-w-5xl rounded-xl border-2 border-slate-900 bg-white p-4 shadow">' +
      '<div class="flex flex-wrap items-center justify-between gap-2 border-b-2 border-slate-900 pb-2"><h4 class="text-base font-black tracking-wide text-slate-900">SALIDA DE ALMACÉN · TRANSCRIPCIÓN DE SALIDA MANUAL</h4>' +
      '<div class="rounded border-2 border-slate-900 px-3 py-1 font-mono text-sm font-black">FOLIO: ' + esc(st.folio) + '</div></div>' +
      '<div class="mt-3 grid gap-3 sm:grid-cols-3">' +
      '<label class="text-[10px] font-black uppercase text-slate-600">Cárguese a<input data-sm-cab="cargueseA" value="' + esc(st.cargueseA) + '" class="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm normal-case"></label>' +
      '<label class="text-[10px] font-black uppercase text-slate-600">Entregado a<input data-sm-cab="entregadoA" value="' + esc(st.entregadoA) + '" class="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm normal-case"></label>' +
      '<label class="text-[10px] font-black uppercase text-slate-600">Fecha de registro<input value="' + esc(st.entrada.fecha || '') + '" readonly class="mt-1 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-2 py-1.5 font-mono text-sm"></label>' +
      '<label class="text-[10px] font-black uppercase text-slate-600 sm:col-span-3">Concepto de salida<input data-sm-cab="concepto" value="' + esc(st.concepto) + '" placeholder="Motivo o proyecto (opcional)" class="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm normal-case"></label></div>' +
      '<div class="mt-3 overflow-x-auto"><table class="w-full min-w-[820px] border-collapse text-xs"><thead><tr class="bg-slate-100 text-[10px] uppercase text-slate-700">' +
      '<th class="border border-slate-400 p-1.5 w-10">#</th><th class="border border-slate-400 p-1.5 w-36">Categoría</th><th class="border border-slate-400 p-1.5 w-20">Cantidad</th><th class="border border-slate-400 p-1.5 w-20">Unidad</th><th class="border border-slate-400 p-1.5">Descripción de producto (escribe para buscar en el Catálogo)</th><th class="border border-slate-400 p-1.5 w-28">Código</th><th class="border border-slate-400 p-1.5 w-10"></th></tr></thead>' +
      '<tbody id="smFilas"></tbody></table></div>' +
      '<div class="mt-2 flex flex-wrap items-center gap-2"><button type="button" id="smAnadir" class="rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white shadow hover:bg-emerald-500"><i class="fas fa-plus mr-1"></i>Añadir partida</button>' +
      '<span class="text-[11px] text-slate-500">Las filas vacías no se guardan. Los productos que coinciden con el Catálogo se descuentan del inventario.</span></div></div>';
    $('smNota').innerHTML = html;
    $('smAnadir').onclick = function () { st.filas.push({ cat: '', cant: '', unit: '', desc: '', code: '' }); pintarFilas(); var d = document.querySelector('[data-sm-fila="' + (st.filas.length - 1) + '"][data-sm-campo="desc"]'); if (d) d.focus(); };
    pintarFilas();
  }

  function estadoFila(f) {
    if (!f.desc.trim()) return '';
    return indice.porDesc[norm(f.desc)] ? '<i class="fas fa-circle-check text-emerald-600" title="En el Catálogo: se descontará del inventario"></i>' : '<i class="fas fa-triangle-exclamation text-amber-500" title="No está en el Catálogo: no se descontará del inventario"></i>';
  }

  function pintarFilas() {
    var tb = $('smFilas'); if (!tb) return;
    tb.innerHTML = st.filas.map(function (f, i) {
      var c = function (campo, lista, clase) { return '<input data-sm-fila="' + i + '" data-sm-campo="' + campo + '"' + (lista ? ' list="' + lista + '"' : '') + ' value="' + esc(f[campo]) + '" class="w-full rounded border border-slate-200 px-1.5 py-1 ' + (clase || '') + '">'; };
      return '<tr><td class="border border-slate-300 p-1 text-center font-bold">' + (i + 1) + '</td><td class="border border-slate-300 p-1">' + c('cat', 'smCategorias') + '</td>' +
        '<td class="border border-slate-300 p-1">' + c('cant', '', 'text-center') + '</td><td class="border border-slate-300 p-1">' + c('unit', 'smUnidades', 'text-center uppercase') + '</td>' +
        '<td class="border border-slate-300 p-1"><div class="flex items-center gap-1">' + c('desc', 'smDescs') + '<span data-sm-estado="' + i + '" class="w-4 shrink-0">' + estadoFila(f) + '</span></div></td>' +
        '<td class="border border-slate-300 p-1">' + c('code', 'smCodigos', 'font-mono') + '</td>' +
        '<td class="border border-slate-300 p-1 text-center"><button type="button" data-sm-quitar="' + i + '" class="text-rose-600 hover:text-rose-800" title="Quitar partida" aria-label="Quitar partida ' + (i + 1) + '">×</button></td></tr>';
    }).join('');
    pintarPie();
  }

  function rellenarDesdeCatalogo(i, item) {
    var f = st.filas[i];
    f.desc = item.desc || f.desc; f.code = item.code || ''; f.cat = item.cat || f.cat; f.unit = item.unit || f.unit;
    ['desc', 'code', 'cat', 'unit'].forEach(function (campo) { var el = document.querySelector('[data-sm-fila="' + i + '"][data-sm-campo="' + campo + '"]'); if (el && el !== document.activeElement) el.value = f[campo]; });
    var cant = document.querySelector('[data-sm-fila="' + i + '"][data-sm-campo="cant"]');
    if (cant && !f.cant) cant.focus();
  }

  function alEscribir(e) {
    if (!st) return;
    var cab = e.target.dataset.smCab;
    if (cab) { st[cab] = e.target.value; st.sucio = true; return; }
    var campo = e.target.dataset.smCampo; if (!campo) return;
    var i = Number(e.target.dataset.smFila);
    st.filas[i][campo] = e.target.value; st.sucio = true;
    if (campo === 'desc') {
      var item = indice.porDesc[norm(e.target.value)];
      if (item) rellenarDesdeCatalogo(i, item);
      var s = document.querySelector('[data-sm-estado="' + i + '"]'); if (s) s.innerHTML = estadoFila(st.filas[i]);
    }
    if (campo === 'code') {
      var porCodigo = indice.porCodigo[String(e.target.value).trim().toUpperCase()];
      if (porCodigo) { rellenarDesdeCatalogo(i, porCodigo); var s2 = document.querySelector('[data-sm-estado="' + i + '"]'); if (s2) s2.innerHTML = estadoFila(st.filas[i]); }
    }
    pintarPie();
  }
  function alCambiar(e) { if (st && e.target.dataset.smCampo === 'desc') { var s = document.querySelector('[data-sm-estado="' + e.target.dataset.smFila + '"]'); if (s) s.innerHTML = estadoFila(st.filas[Number(e.target.dataset.smFila)]); } }

  function filasValidas() {
    return st.filas.map(function (f) { return { cat: f.cat.trim(), cant: String(f.cant).trim(), unit: f.unit.trim().toUpperCase(), desc: f.desc.trim(), code: f.code.trim() }; })
      .filter(function (f) { return f.desc; });
  }

  function pintarPie() {
    var pie = $('smPie'); if (!pie || !st) return;
    var v = filasValidas();
    var fuera = v.filter(function (f) { return !indice.porDesc[norm(f.desc)]; }).length;
    pie.innerHTML = '<div class="text-xs text-slate-600"><strong>' + v.length + '</strong> partida(s) capturada(s)' + (fuera ? ' · <span class="font-bold text-amber-700">' + fuera + ' fuera del Catálogo (no descuentan inventario)</span>' : '') + ' · Se actualiza la salida ' + esc(st.folio) + '; no se crea una salida nueva.</div>' +
      '<div class="flex gap-2"><button type="button" data-sm-cerrar class="rounded-lg bg-slate-200 px-4 py-2 text-sm font-bold text-slate-700">Cancelar</button>' +
      '<button type="button" id="smGuardar" class="rounded-lg bg-red-700 px-4 py-2 text-sm font-extrabold text-white shadow hover:bg-red-800"><i class="fas fa-save mr-1"></i>Guardar transcripción</button></div>';
    $('smGuardar').onclick = guardar;
  }

  async function historialFresco() {
    try {
      var db = await salidasDirHandle.getDirectoryHandle('BASE_DATOS', { create: false });
      var fh = await db.getFileHandle('historial.json', { create: false });
      var datos = JSON.parse(await (await fh.getFile()).text());
      if (Array.isArray(datos)) { localStorage.setItem('refacciones_historial_v7', JSON.stringify(datos)); return datos; }
    } catch (e) { /* se usa la copia local */ }
    return getHistorial();
  }

  async function guardar() {
    if (!st) return;
    var v = filasValidas();
    var sinCantidad = v.filter(function (f) { return !(Number(String(f.cant).replace(',', '.')) > 0); });
    if (sinCantidad.length) { alert('Escribe una cantidad mayor a cero en todas las partidas con descripción (' + sinCantidad.length + ' pendiente(s)).'); return; }
    if (!v.length && !confirm('No hay partidas. ¿Guardar la salida manual sin productos? (no descontará nada del inventario)')) return;
    var fuera = v.filter(function (f) { return !indice.porDesc[norm(f.desc)]; });
    if (fuera.length && !confirm(fuera.length + ' producto(s) no están en el Catálogo y no se descontarán del inventario:\n\n' + fuera.map(function (f) { return '• ' + f.desc; }).join('\n') + '\n\n¿Guardar de todos modos?')) return;
    var btn = $('smGuardar'); if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i>Guardando…'; }
    try {
      var historial = await historialFresco();
      var h = historial.filter(function (x) { return String(x.folio) === st.folio; })[0];
      if (!h) throw new Error('La salida ' + st.folio + ' ya no está en el Historial (¿la eliminaron en otra computadora?).');
      if (h.cancelado) throw new Error('La salida ' + st.folio + ' se canceló mientras se editaba.');
      h.partidas = v;
      if (st.cargueseA.trim()) h.cargueseA = st.cargueseA.trim();
      if (st.entregadoA.trim()) h.entregadoA = st.entregadoA.trim();
      h.concepto = st.concepto.trim() || 'Salida manual digitalizada (PDF)';
      h.transcripcion = { por: usuario(), en: new Date().toLocaleString('es-MX'), partidas: v.length };
      saveHistorial(historial);
      try { if (typeof renderHistorialTable === 'function') renderHistorialTable(); } catch (e) { /* noop */ }
      try { if (window.SistemaAlmacenInventarios && window.SistemaAlmacenInventarios.refresh) window.SistemaAlmacenInventarios.refresh(); } catch (e) { /* noop */ }
      st.sucio = false;
      alert('Se guardaron ' + v.length + ' partida(s) en la salida manual ' + st.folio + '. Ya se toman en cuenta en el inventario.');
      cerrar(true);
    } catch (e) {
      alert('No se pudo guardar: ' + (e.message || e));
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-save mr-1"></i>Guardar transcripción'; }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Botón en el Historial y detalle                                     */
  /* ------------------------------------------------------------------ */
  function decorarTabla() {
    if (!puedeEditar()) return;
    var historial = typeof getHistorial === 'function' ? getHistorial() : [];
    Array.prototype.forEach.call(document.querySelectorAll('button[onclick^="abrirPdfSalidaManual(\'"]'), function (pdfBtn) {
      if (pdfBtn.closest('#modal-historial-detalle')) return;
      var m = pdfBtn.getAttribute('onclick').match(/abrirPdfSalidaManual\('([^']+)'/);
      if (!m || (pdfBtn.nextElementSibling && pdfBtn.nextElementSibling.dataset && pdfBtn.nextElementSibling.dataset.smEditar)) return;
      var h = historial.filter(function (x) { return String(x.folio) === m[1]; })[0];
      if (!h || h.cancelado) return;
      var n = Array.isArray(h.partidas) ? h.partidas.length : 0;
      var b = document.createElement('button');
      b.type = 'button';
      b.dataset.smEditar = m[1];
      b.className = 'text-amber-700 hover:text-amber-900 p-1.5 rounded transition bg-white border border-amber-200 shadow-sm ml-1';
      b.title = n ? 'Editar productos transcritos (' + n + ')' : 'Editar: transcribir los productos de esta salida manual';
      b.setAttribute('aria-label', b.title);
      b.innerHTML = '<i class="fas fa-pen-to-square"></i>';
      b.onclick = function () { abrir(m[1]); };
      pdfBtn.insertAdjacentElement('afterend', b);
      if (n) {
        var fila = pdfBtn.closest('tr');
        var badge = fila && fila.querySelector('span[title]');
        if (badge && /PDF/.test(badge.textContent) && !badge.dataset.smN) { badge.dataset.smN = '1'; badge.textContent = 'PDF · ' + n + ' art.'; }
      }
    });
  }

  var origRender = window.renderHistorialTable;
  if (typeof origRender === 'function') {
    window.renderHistorialTable = function () { var r = origRender.apply(this, arguments); try { decorarTabla(); } catch (e) { /* noop */ } return r; };
  }

  var origDetalle = window.viewHistorialDetalle;
  if (typeof origDetalle === 'function') {
    window.viewHistorialDetalle = function (folio) {
      var r = origDetalle.apply(this, arguments);
      try {
        var h = getHistorial().filter(function (x) { return String(x.folio) === String(folio); })[0];
        if (h && esManual(h) && Array.isArray(h.partidas) && h.partidas.length) {
          var tb = $('det-tbody');
          tb.insertAdjacentHTML('beforeend', h.partidas.map(function (p, i) {
            return '<tr><td class="border border-slate-800 p-2 text-center font-bold">' + (i + 1) + '</td><td class="border border-slate-800 p-2 text-center">' + esc(p.cat) + '</td><td class="border border-slate-800 p-2 text-center">' + esc(p.cant) + '</td><td class="border border-slate-800 p-2 text-center">' + esc(p.unit) + '</td><td class="border border-slate-800 p-2">' + esc(p.desc) + '</td><td class="border border-slate-800 p-2 text-center font-mono">' + esc(p.code) + '</td></tr>';
          }).join('') + (h.transcripcion ? '<tr><td colspan="6" class="border border-slate-800 p-2 text-center text-[11px] text-slate-500">Transcrito por ' + esc(h.transcripcion.por) + ' el ' + esc(h.transcripcion.en) + '</td></tr>' : ''));
        }
      } catch (e) { /* noop */ }
      return r;
    };
  }

  window.SistemaAlmacenSalidaManual = { editar: abrir };
})();
