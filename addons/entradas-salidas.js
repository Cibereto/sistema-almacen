/*
 * Sistema Almacén · v1.11 · Nota de Salida ↔ Notas de Entrada
 * ------------------------------------------------------------------
 * 2) Botón "Agregar desde entradas" (junto a "Añadir partida"): modal con las notas de
 *    entrada; casilla por fila, botón Ver (PDF + nota) y arriba "Cargar a la salida".
 *    Carga lo DISPONIBLE de cada entrada y lo ACUMULA en la nota (no borra lo manual ni
 *    lo de otras entradas; si el producto ya está en la nota, suma la cantidad).
 * 3) Al guardar la nota, SOLO si se usó "Cargar a la salida", la nota lleva la observación:
 *    "Los productos fueron sacados de las entradas: ING-0001, ING-0002"
 *    (en pantalla/impresión, en el archivo de SALIDA_DIGITAL y en el Historial).
 * 4) Trazabilidad: al guardar la nota se registran los retiros en las entradas
 *    involucradas (las cargadas desde el modal y, para lo capturado a mano, las entradas
 *    con existencia de ese producto, de la más antigua a la más reciente) con la
 *    observación: "Los productos fueron retirados de los folios de las siguientes
 *    salidas: 0123, 0125". Re-guardar una nota reemplaza sus retiros (no duplica).
 * No modifica funciones existentes: envuelve saveStyledDocument, saveHistorial,
 * applyNoteDesignToSavedHtml, clearForm y notaBuscarPorFolio.
 */
(function () {
  'use strict';

  var TXT_SALIDA = 'Los productos fueron sacados de las entradas: ';
  var TXT_ENTRADA = 'Los productos fueron retirados de los folios de las siguientes salidas: ';

  var origen = { folios: [], cargas: [] };   // entradas cargadas en la nota actual
  var guardando = null;                      // contexto durante saveStyledDocument
  var lista = null, seleccion = {};

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function norm(v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  function clave(p) { return String(p.code || '').trim().toUpperCase() || ('D:' + norm(p.desc)); }
  function num(v) { var n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; }
  function fmt(n) { return new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 }).format(Number(n) || 0); }
  function r3(n) { return Math.round(n * 1000) / 1000; }
  function E() { return window.SistemaAlmacenEntradas; }
  function folioNum(f) { var m = /(\d+)/.exec(String(f || '')); return m ? Number(m[1]) : 0; }

  /* ================================================================ */
  /* Disponible por entrada                                            */
  /* ================================================================ */
  function retirado(entrada, key, excluirSalida) {
    var t = 0;
    (entrada.retiros || []).forEach(function (r) {
      if (excluirSalida && String(r.salida) === String(excluirSalida)) return;
      (r.partidas || []).forEach(function (p) { if (p.key === key) t += num(p.cant); });
    });
    return t;
  }
  function disponibles(entrada, excluirSalida) {
    var m = {}, orden = [];
    (entrada.partidas || []).forEach(function (p) {
      var k = clave(p);
      if (!m[k]) { m[k] = { key: k, code: p.code || '', cat: p.cat || '', desc: p.desc, unit: p.unit || '', total: 0 }; orden.push(k); }
      m[k].total += num(p.cant);
    });
    return orden.map(function (k) { var x = m[k]; x.disp = r3(Math.max(0, x.total - retirado(entrada, k, excluirSalida))); return x; });
  }
  function folioEdicion() { try { return isEditingFolio || null; } catch (e) { return null; } }

  /* ================================================================ */
  /* Modal "Agregar desde entradas"                                    */
  /* ================================================================ */
  async function abrirModal() {
    if (!E() || !E()._cargar) { alert('El módulo de Entradas no está disponible.'); return; }
    var m = $('desdeEntradasModal');
    if (!m) {
      m = document.createElement('div'); m.id = 'desdeEntradasModal';
      m.className = 'no-print fixed inset-0 z-[135] hidden items-center justify-center bg-slate-950/70 p-2 sm:p-4 backdrop-blur-sm';
      m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
      document.body.appendChild(m);
    }
    seleccion = {};
    m.innerHTML = '<div class="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex flex-wrap items-center gap-3 bg-teal-900 px-5 py-3 text-white"><div class="mr-auto"><p class="text-[10px] font-black uppercase tracking-[.2em] text-teal-200">Nota de Salida</p><h3 class="text-base font-extrabold">Agregar desde entradas</h3></div>' +
      '<button type="button" id="deCargar" disabled class="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-extrabold text-white shadow disabled:opacity-40"><i class="fas fa-file-import mr-1"></i>Cargar a la salida</button>' +
      '<button type="button" id="deCerrar" class="rounded-lg bg-white/10 px-3 py-2 text-sm font-bold hover:bg-white/20" aria-label="Cerrar">✕</button></div>' +
      '<div class="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2"><input id="deBuscar" type="search" placeholder="Buscar por folio, proveedor o producto" class="min-w-[240px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm">' +
      '<label class="flex items-center gap-1 text-xs text-slate-600"><input id="deSoloDisp" type="checkbox" checked> Solo con producto disponible</label><span id="deSel" class="text-xs font-bold text-teal-800"></span></div>' +
      '<p class="border-b border-slate-100 px-4 py-2 text-[11px] text-slate-500">Marca una o varias entradas y pulsa "Cargar a la salida". Se carga lo <strong>disponible</strong> de cada una y se <strong>suma</strong> a lo que ya tenga la nota (no borra lo capturado a mano). Para repartir una entrada entre varios departamentos, sigue capturando a mano.</p>' +
      '<div class="min-h-0 flex-1 overflow-auto"><table class="w-full text-left text-sm"><thead class="sticky top-0 bg-slate-100 text-[10px] uppercase text-slate-600"><tr><th class="w-10 p-2"></th><th class="p-2">Folio</th><th class="p-2">Fecha</th><th class="p-2">Proveedor</th><th class="p-2">Factura</th><th class="p-2 text-center">Productos</th><th class="p-2 text-right">Disponible</th><th class="p-2 text-center">Ver</th></tr></thead><tbody id="deFilas"><tr><td colspan="8" class="p-8 text-center text-slate-500"><i class="fas fa-spinner fa-spin mr-2"></i>Cargando entradas…</td></tr></tbody></table></div></div>';
    m.classList.remove('hidden'); m.classList.add('flex');
    $('deCerrar').onclick = cerrarModal;
    $('deCargar').onclick = cargarSeleccion;
    $('deBuscar').addEventListener('input', pintar);
    $('deSoloDisp').onchange = pintar;
    try { var s = await E()._cargar(); lista = (s.entradas || []).slice().sort(function (a, b) { return folioNum(b.folio) - folioNum(a.folio); }); pintar(); }
    catch (e) { $('deFilas').innerHTML = '<tr><td colspan="8" class="p-6 text-center text-rose-700">No se pudieron cargar las entradas: ' + esc(e.message || e) + '</td></tr>'; }
  }
  function cerrarModal() { var m = $('desdeEntradasModal'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }
  function pintar() {
    var tb = $('deFilas'); if (!tb || !lista) return;
    var q = norm($('deBuscar').value).split(' ').filter(Boolean), solo = $('deSoloDisp').checked, ed = folioEdicion();
    var filas = lista.map(function (e) {
      var d = disponibles(e, ed);
      return { e: e, d: d, total: d.reduce(function (s, x) { return s + x.total; }, 0), disp: d.reduce(function (s, x) { return s + x.disp; }, 0) };
    }).filter(function (r) {
      if (solo && !(r.disp > 0) && !seleccion[r.e.id]) return false;
      if (!q.length) return true;
      var t = norm([r.e.folio, r.e.proveedor, r.e.folioDocumento].concat(r.d.map(function (x) { return x.desc + ' ' + x.code; })).join(' '));
      return q.every(function (w) { return t.indexOf(w) >= 0; });
    });
    var yaCargadas = origen.folios;
    tb.innerHTML = filas.length ? filas.map(function (r) {
      var e = r.e, on = !!seleccion[e.id], usada = yaCargadas.indexOf(e.folio) >= 0;
      return '<tr class="border-t border-slate-100 ' + (on ? 'bg-teal-50' : '') + '"><td class="p-2 text-center"><input type="checkbox" data-sel="' + esc(e.id) + '" ' + (on ? 'checked' : '') + (r.disp > 0 ? '' : ' disabled') + ' aria-label="Seleccionar ' + esc(e.folio) + '"></td>' +
        '<td class="p-2 font-black text-teal-800">' + esc(e.folio) + (usada ? '<div class="text-[9px] font-bold text-amber-700">ya cargada en esta nota</div>' : '') + '</td><td class="p-2 text-xs">' + esc(fechaDocTxt(e)) + '</td><td class="p-2 font-semibold">' + esc(e.proveedor || '—') + '</td><td class="p-2 text-xs">' + esc(e.folioDocumento || '—') + '</td>' +
        '<td class="p-2 text-center text-xs" title="' + esc(r.d.map(function (x) { return x.desc + ': ' + fmt(x.disp) + ' de ' + fmt(x.total); }).join('\n')) + '">' + r.d.length + '</td>' +
        '<td class="p-2 text-right text-xs ' + (r.disp > 0 ? 'font-bold text-emerald-700' : 'text-slate-400') + '">' + (r.disp > 0 ? fmt(r.disp) + ' de ' + fmt(r.total) : 'Agotada') + '</td>' +
        '<td class="p-2 text-center"><button type="button" data-ver="' + esc(e.id) + '" class="rounded bg-teal-700 px-2 py-1 text-[11px] font-bold text-white"><i class="fas fa-eye"></i> Ver</button></td></tr>';
    }).join('') : '<tr><td colspan="8" class="p-8 text-center text-slate-500">' + (lista.length ? 'Ninguna entrada coincide.' : 'Todavía no hay notas de entrada registradas.') + '</td></tr>';
    tb.querySelectorAll('[data-sel]').forEach(function (c) { c.onchange = function () { if (c.checked) seleccion[c.getAttribute('data-sel')] = true; else delete seleccion[c.getAttribute('data-sel')]; pintar(); }; });
    tb.querySelectorAll('[data-ver]').forEach(function (b) { b.onclick = function () { ver(b.getAttribute('data-ver')); }; });
    var n = Object.keys(seleccion).length;
    $('deSel').textContent = n ? n + ' entrada(s) seleccionada(s)' : '';
    $('deCargar').disabled = !n;
  }
  function fechaDocTxt(e) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e.fechaDocumento || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] : (e.creadaEn ? new Date(e.creadaEn).toLocaleDateString('es-MX') : '—'); }
  async function ver(id) {
    await E().ver(id);
    var d = $('entDetalleModal');
    if (d) { d.style.zIndex = '160'; var ed = $('entDetEditar'); if (ed) ed.remove(); }
  }

  function cargarSeleccion() {
    var ids = Object.keys(seleccion);
    if (!ids.length) return;
    var ed = folioEdicion();
    var elegidas = lista.filter(function (e) { return seleccion[e.id]; }).sort(function (a, b) { return folioNum(a.folio) - folioNum(b.folio); });
    var resumen = [], productos = 0;
    elegidas.forEach(function (e) {
      // Lo que ya se cargó de esta entrada en la nota actual no se vuelve a cargar.
      var previo = {};
      origen.cargas.filter(function (c) { return c.folio === e.folio; }).forEach(function (c) { c.items.forEach(function (it) { previo[it.key] = (previo[it.key] || 0) + it.qty; }); });
      var items = disponibles(e, ed).map(function (x) { return Object.assign({}, x, { qty: r3(x.disp - (previo[x.key] || 0)) }); }).filter(function (x) { return x.qty > 0; });
      if (!items.length) { resumen.push(e.folio + ': sin producto disponible'); return; }
      items.forEach(function (it) { ponerEnNota(it); productos++; });
      origen.cargas.push({ folio: e.folio, id: e.id, items: items.map(function (it) { return { key: it.key, code: it.code, desc: it.desc, qty: it.qty }; }) });
      if (origen.folios.indexOf(e.folio) < 0) origen.folios.push(e.folio);
      resumen.push(e.folio + ': ' + items.length + ' producto(s)');
    });
    try { syncTable(); } catch (err) { /* noop */ }
    pintarObservacion();
    cerrarModal();
    if (productos) mostrarAviso('Cargado a la salida — ' + resumen.join(' · '));
    else alert('Las entradas seleccionadas ya no tienen producto disponible.');
  }

  function ponerEnNota(it) {
    var total = typeof rowCount !== 'undefined' ? rowCount : 0, vacia = 0;
    for (var i = 1; i <= total; i++) {
      var d = $('desc-' + i), c = $('code-' + i), q = $('cant-' + i);
      if (!d || !q) continue;
      var mismo = it.code ? (c && String(c.value).trim().toUpperCase() === it.code.toUpperCase()) : norm(d.value) === norm(it.desc);
      if (d.value.trim() && mismo) { q.value = r3(num(q.value) + it.qty); return; }
      if (!vacia && !d.value.trim() && !String(q.value).trim()) vacia = i;
    }
    if (vacia && typeof selectProduct === 'function') {
      selectProduct(vacia, it.code, it.cat, it.desc, it.unit);
      var qv = $('cant-' + vacia); if (qv) qv.value = it.qty;
      var dv = $('desc-' + vacia); if (dv && !dv.value.trim()) dv.value = it.desc;
      return;
    }
    if (typeof addRow === 'function') addRow(it.code, it.cat, it.desc, it.unit, it.qty);
  }

  function mostrarAviso(t) {
    var a = $('deAviso');
    if (!a) { a = document.createElement('div'); a.id = 'deAviso'; a.className = 'no-print'; a.setAttribute('role', 'status'); a.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:9999;background:#115e59;color:#fff;padding:10px 16px;border-radius:10px;font:600 13px Inter,Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);max-width:90vw'; document.body.appendChild(a); }
    a.textContent = t; a.style.display = 'block';
    clearTimeout(a._t); a._t = setTimeout(function () { a.style.display = 'none'; }, 5000);
  }

  /* ================================================================ */
  /* Observación en la Nota de Salida                                  */
  /* ================================================================ */
  function textoObservacion(folios) { return folios && folios.length ? TXT_SALIDA + folios.join(', ') : ''; }
  function pintarObservacion(textoFijo) {
    var t = textoFijo != null ? textoFijo : textoObservacion(origen.folios);
    var firmas = document.querySelectorAll('#printArea .grid.grid-cols-2.gap-8.mt-12');
    Array.prototype.forEach.call(firmas, function (f, i) {
      var id = 'notaObsEntradas' + i, el = $(id);
      if (!t) { if (el) el.remove(); return; }
      if (!el) { el = document.createElement('div'); el.id = id; el.className = 'mt-4 rounded border border-slate-800 bg-slate-50 px-3 py-2 text-xs text-slate-800'; f.parentNode.insertBefore(el, f); }
      el.innerHTML = '<strong>OBSERVACIÓN:</strong> ' + esc(t);
    });
  }
  function reiniciar() { origen = { folios: [], cargas: [] }; pintarObservacion(''); }

  /* ================================================================ */
  /* Guardado: Historial, archivo SALIDA_DIGITAL y trazabilidad        */
  /* ================================================================ */
  function envolver(nombre, fabrica) { var o = window[nombre]; if (typeof o === 'function') window[nombre] = fabrica(o); }

  envolver('saveStyledDocument', function (orig) {
    return async function () {
      var previo = null;
      try {
        var f = folioEdicion();
        if (f && typeof getHistorial === 'function') previo = getHistorial().filter(function (x) { return String(x.folio) === String(f); })[0] || null;
      } catch (e) { previo = null; }
      // Si se edita una nota que ya venía de entradas y no se cargaron nuevas, se conserva su origen.
      if (!origen.folios.length && previo && previo.entradasOrigen && previo.entradasOrigen.folios && previo.entradasOrigen.folios.length) {
        origen = JSON.parse(JSON.stringify(previo.entradasOrigen));
      }
      guardando = { obs: textoObservacion(origen.folios), origen: JSON.parse(JSON.stringify(origen)), folio: null, partidas: null };
      var r;
      try { r = await orig.apply(this, arguments); }
      finally {
        var ctx = guardando; guardando = null;
        var guardada = false;
        try { guardada = isDocumentSaved && ctx && ctx.folio; } catch (e) { guardada = false; }
        if (guardada) registrarRetiros(ctx).catch(function (e) { console.error(e); alert('La Nota de Salida se guardó, pero no se pudo actualizar la trazabilidad de las notas de entrada:\n' + (e.message || e)); });
      }
      return r;
    };
  });

  // Se añade la observación (y el origen) al registro del Historial que se está guardando.
  envolver('saveHistorial', function (orig) {
    return function (historial) {
      if (guardando && Array.isArray(historial)) {
        var f = folioEdicion();
        var reg = f ? historial.filter(function (x) { return String(x.folio) === String(f); })[0] : historial[0];
        if (reg) {
          if (guardando.obs) { reg.observacion = guardando.obs; reg.entradasOrigen = guardando.origen; }
          else { delete reg.observacion; delete reg.entradasOrigen; }
          guardando.folio = reg.folio;
          guardando.fecha = reg.fecha;
          guardando.partidas = JSON.parse(JSON.stringify(reg.partidas || []));
        }
      }
      return orig.apply(this, arguments);
    };
  });

  // La observación también va en el archivo HTML que se guarda en SALIDA_DIGITAL.
  envolver('applyNoteDesignToSavedHtml', function (orig) {
    return function (html) {
      var out = orig.apply(this, arguments);
      if (guardando && guardando.obs && typeof out === 'string' && out.indexOf('<div class="signatures">') >= 0) {
        out = out.replace('<div class="signatures">', '<div class="observacion-entradas" style="border:1px solid #0f172a;padding:8px 10px;margin:-12px 0 20px;font-size:12px;background:#f8fafc"><strong>OBSERVACIÓN:</strong> ' + esc(guardando.obs) + '</div>\n        <div class="signatures">');
      }
      return out;
    };
  });

  envolver('clearForm', function (orig) { return function () { reiniciar(); return orig.apply(this, arguments); }; });

  // Al abrir una nota por folio se muestra su observación (y se conserva su origen).
  envolver('notaBuscarPorFolio', function (orig) {
    return async function () {
      var r = await orig.apply(this, arguments);
      try {
        var f = folioEdicion();
        var h = (f && typeof getHistorial === 'function') ? getHistorial().filter(function (x) { return String(x.folio) === String(f); })[0] : null;
        if (!h) { var fol = String(($('displayFolio') || {}).textContent || '').trim(); h = getHistorial().filter(function (x) { return String(x.folio) === fol; })[0]; }
        origen = h && h.entradasOrigen ? JSON.parse(JSON.stringify(h.entradasOrigen)) : { folios: [], cargas: [] };
        pintarObservacion(h && h.observacion ? h.observacion : '');
      } catch (e) { /* noop */ }
      return r;
    };
  });

  /*
   * Retiros: primero se asigna lo cargado desde el modal a su entrada; lo capturado a mano
   * se asigna a las entradas que tengan existencia de ese producto (de la más antigua a la
   * más reciente). Volver a guardar la misma salida reemplaza sus retiros anteriores.
   */
  async function registrarRetiros(ctx) {
    if (!E() || !E()._mutar) return;
    var salida = String(ctx.folio);
    await E()._mutar(function (s) {
      var tocadas = {};
      var entradas = (s.entradas || []);
      entradas.forEach(function (e) {
        var antes = (e.retiros || []).length;
        e.retiros = (e.retiros || []).filter(function (r) { return String(r.salida) !== salida; });
        if (e.retiros.length !== antes) tocadas[e.id] = e;
      });
      var porFolio = {}; entradas.forEach(function (e) { porFolio[e.folio] = e; });
      var orden = entradas.slice().sort(function (a, b) { return String(a.creadaEn || '').localeCompare(String(b.creadaEn || '')) || folioNum(a.folio) - folioNum(b.folio); });
      var asign = {}; // id → { key → {code, desc, unit, cant} }
      function asignar(e, p, k, q) {
        if (!(q > 0)) return;
        asign[e.id] = asign[e.id] || {};
        var a = asign[e.id][k] = asign[e.id][k] || { key: k, code: p.code || '', desc: p.desc, unit: p.unit || '', cant: 0 };
        a.cant = r3(a.cant + q);
      }
      function disp(e, k) { var tot = 0; (e.partidas || []).forEach(function (p) { if (clave(p) === k) tot += num(p.cant); }); var ya = asign[e.id] && asign[e.id][k] ? asign[e.id][k].cant : 0; return r3(tot - retirado(e, k, salida) - ya); }
      // Cantidades de la salida por producto
      var porProducto = {}, ordenP = [];
      (ctx.partidas || []).forEach(function (p) { var k = clave(p); if (!porProducto[k]) { porProducto[k] = { p: p, q: 0 }; ordenP.push(k); } porProducto[k].q += num(p.cant); });
      ordenP.forEach(function (k) {
        var resto = r3(porProducto[k].q), p = porProducto[k].p;
        // 1) Desde el modal
        (ctx.origen.cargas || []).forEach(function (c) {
          var e = porFolio[c.folio]; if (!e || resto <= 0) return;
          (c.items || []).forEach(function (it) { if (it.key !== k || resto <= 0) return; var q = Math.min(resto, it.qty, Math.max(0, disp(e, k))); asignar(e, p, k, q); resto = r3(resto - q); });
        });
        // 2) Captura manual: entradas con existencia del producto (más antigua primero)
        orden.forEach(function (e) { if (resto <= 0) return; var d = disp(e, k); if (d <= 0) return; var q = Math.min(resto, d); asignar(e, p, k, q); resto = r3(resto - q); });
      });
      Object.keys(asign).forEach(function (id) {
        var e = entradas.filter(function (x) { return x.id === id; })[0]; if (!e) return;
        var partidas = Object.keys(asign[id]).map(function (k) { return asign[id][k]; });
        e.retiros = (e.retiros || []).concat([{ salida: salida, fecha: ctx.fecha || new Date().toLocaleString('es-MX'), registradoEn: new Date().toISOString(), desdeModal: (ctx.origen.folios || []).indexOf(e.folio) >= 0, partidas: partidas }]);
        tocadas[e.id] = e;
      });
      Object.keys(tocadas).forEach(function (id) {
        var e = tocadas[id];
        var folios = [];
        (e.retiros || []).forEach(function (r) { if (folios.indexOf(String(r.salida)) < 0) folios.push(String(r.salida)); });
        if (folios.length) e.observacionSalidas = TXT_ENTRADA + folios.join(', ');
        else delete e.observacionSalidas;
      });
      return Object.keys(tocadas).map(function (id) { return tocadas[id]; });
    });
  }

  /* ================================================================ */
  /* Botón en la Nota de Salida                                        */
  /* ================================================================ */
  // v1.14: el botón va en la esquina superior derecha de la Nota de Salida (antes estaba abajo).
  function asegurarBoton() {
    var nota = document.querySelector('#firstCopyWrapper .print-container');
    if (!nota || $('btnDesdeEntradas')) return;
    if (!$('btnDesdeEntradasCss')) {
      var st = document.createElement('style'); st.id = 'btnDesdeEntradasCss';
      st.textContent = '#btnDesdeEntradas{position:absolute;top:-15px;right:12px;z-index:5}' +
        '#historialEditorContent #btnDesdeEntradas{display:none!important}' +
        '#main-app.nota-solo-lectura #btnDesdeEntradas{pointer-events:none;opacity:.35}' +
        '@media print{#btnDesdeEntradas{display:none!important}}';
      document.head.appendChild(st);
    }
    var b = document.createElement('button');
    b.type = 'button'; b.id = 'btnDesdeEntradas';
    b.className = 'no-print bg-teal-700 hover:bg-teal-600 text-white text-xs font-bold px-3 py-1.5 rounded-lg shadow-md ring-2 ring-white transition flex items-center gap-1.5';
    b.title = 'Agregar productos a esta salida tomándolos de las notas de entrada';
    b.innerHTML = '<i class="fas fa-file-import"></i> Agregar desde entradas';
    b.onclick = abrirModal;
    nota.appendChild(b);
  }
  asegurarBoton();
  document.addEventListener('DOMContentLoaded', asegurarBoton);

  window.SistemaAlmacenEntradasSalidas = { abrir: abrirModal, origen: function () { return JSON.parse(JSON.stringify(origen)); }, _registrar: registrarRetiros };
})();
