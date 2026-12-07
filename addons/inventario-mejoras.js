/*
 * Sistema Almacén · v1.9 · Mejoras de Inventarios
 * ------------------------------------------------------------------
 * - Inventario General: buscador de producto (escribiendo nombre, código o categoría).
 * - "Añadir producto (suma)": suma la cantidad que llegó a la existencia actual
 *   (ej.: hay 2 jaboneras y llegaron 5 → quedan 7). No reemplaza.
 * (El orden alfabético se aplica en la tabla del módulo de Inventarios.)
 */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function norm(v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  function num(v) { var t = String(v == null ? '' : v).trim().replace(',', '.'); if (!t) return NaN; var n = Number(t); return isFinite(n) ? n : NaN; }
  function fmt(n) { n = Number(n || 0); return isFinite(n) ? new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 }).format(n) : '0'; }
  function rol() { try { return currentSessionAccount ? String(currentSessionAccount.role || '').trim().toUpperCase() : ''; } catch (e) { return ''; } }
  function puedeEditar() { return ['ADMIN', 'ALMACEN'].indexOf(rol()) >= 0; }
  function API() { return window.SistemaAlmacenInventarios; }
  function catalogo() { try { var c = typeof getCatalog === 'function' ? getCatalog() : []; return Array.isArray(c) ? c : []; } catch (e) { return []; } }
  function esGarrafon(p) { var d = norm(p && p.desc); return d.indexOf('garrafon') >= 0 && d.indexOf('vacio') < 0 && d.indexOf('vacia') < 0; }

  /* ================================================================ */
  /* Buscador del Inventario General                                   */
  /* ================================================================ */
  function asegurarBuscador() {
    var cont = $('inventoryGeneralContent'), tabla = $('inventoryGeneralTable');
    if (!cont || !tabla || $('invBuscarGeneral')) return;
    var caja = document.createElement('div');
    caja.className = 'flex flex-wrap items-center gap-2';
    caja.innerHTML = '<div class="relative min-w-[240px] max-w-md flex-1"><i class="fas fa-search pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400"></i>' +
      '<input id="invBuscarGeneral" type="search" autocomplete="off" placeholder="Buscar producto (nombre, código o categoría)" class="w-full rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-3 text-sm"></div>' +
      '<span id="invBuscarGeneralInfo" class="text-[11px] text-slate-500"></span>';
    cont.insertBefore(caja, tabla);
    $('invBuscarGeneral').addEventListener('input', filtrar);
    new MutationObserver(function () { filtrar(); }).observe(tabla, { childList: true });
  }
  function filtrar() {
    var input = $('invBuscarGeneral'), tabla = $('inventoryGeneralTable'), info = $('invBuscarGeneralInfo');
    if (!input || !tabla) return;
    var q = norm(input.value).split(' ').filter(Boolean);
    var filas = tabla.querySelectorAll('tbody tr');
    var vis = 0;
    filas.forEach(function (tr) {
      var t = norm(tr.textContent);
      var ok = !q.length || q.every(function (w) { return t.indexOf(w) >= 0; });
      tr.style.display = ok ? '' : 'none';
      if (ok) vis++;
    });
    var vacio = $('invBuscarGeneralVacio');
    if (q.length && !vis) {
      if (!vacio) { vacio = document.createElement('div'); vacio.id = 'invBuscarGeneralVacio'; vacio.className = 'rounded-xl border border-dashed border-slate-300 bg-white p-4 text-center text-xs text-slate-500'; tabla.appendChild(vacio); }
      vacio.textContent = 'Ningún producto coincide con "' + input.value + '".';
    } else if (vacio) vacio.remove();
    if (info) info.textContent = q.length ? vis + ' de ' + filas.length + ' producto(s)' : '';
  }

  /* ================================================================ */
  /* Añadir producto (suma)                                            */
  /* ================================================================ */
  var filas = [], seq = 0;
  function actuales() {
    var mapa = {};
    try { (API().calculateGeneral() || []).forEach(function (r) { mapa[String(r.code || '').trim().toUpperCase() || ('D:' + norm(r.desc))] = r.current; }); } catch (e) { /* noop */ }
    return mapa;
  }
  function clave(p) { return String(p.code || '').trim().toUpperCase() || ('D:' + norm(p.desc)); }
  function resolver(t) {
    var n = norm(t); if (!n) return null;
    var cat = catalogo();
    var m = String(t).split(' · ');
    if (m.length > 1) { var c = norm(m[m.length - 1]); var a = cat.filter(function (p) { return norm(p.code) === c; })[0]; if (a) return a; }
    return cat.filter(function (p) { return norm(p.desc) === n; })[0] || cat.filter(function (p) { return norm(p.code) === n; })[0] || null;
  }
  function etiqueta(p) { return p.code ? p.desc + ' · ' + p.code : p.desc; }

  async function abrirSuma() {
    if (!puedeEditar()) { alert('Solo ADMIN y ALMACEN pueden añadir producto al inventario.'); return; }
    var A = API(); if (!A || typeof A.addEntries !== 'function') { alert('El módulo de Inventarios no está disponible.'); return; }
    try { await A.refresh(); } catch (e) { /* noop */ }
    var g = A.getGeneral(); if (!g || !g.loadedAt) { alert('Primero crea la carga inicial del Inventario General.'); return; }
    var dl = $('invSumaLista');
    if (!dl) { dl = document.createElement('datalist'); dl.id = 'invSumaLista'; document.body.appendChild(dl); }
    dl.innerHTML = catalogo().slice().sort(function (a, b) { return String(a.desc).localeCompare(String(b.desc), 'es'); }).map(function (p) { return '<option value="' + esc(etiqueta(p)) + '">' + esc(p.cat || '') + '</option>'; }).join('');
    filas = [{ id: ++seq, t: '', q: '' }, { id: ++seq, t: '', q: '' }, { id: ++seq, t: '', q: '' }];
    var m = $('invSumaModal');
    if (!m) { m = document.createElement('div'); m.id = 'invSumaModal'; m.className = 'no-print fixed inset-0 z-[135] hidden items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); document.body.appendChild(m); }
    m.innerHTML = '<div class="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex items-center justify-between bg-emerald-800 px-5 py-3 text-white"><div><p class="text-[10px] font-black uppercase tracking-[.2em] text-emerald-200">Inventario General</p><h3 class="text-base font-extrabold">Añadir producto (se suma a la existencia)</h3></div><button type="button" data-cerrar class="rounded-lg bg-white/10 px-3 py-1 text-sm font-bold">✕</button></div>' +
      '<div class="flex-1 space-y-3 overflow-auto p-4"><p class="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">La cantidad que escribas se <strong>suma</strong> a lo que ya hay. Ejemplo: hay 2 jaboneras y llegaron 5 → quedan 7. No reemplaza la existencia.</p>' +
      '<div class="overflow-auto rounded-xl border border-slate-200"><table class="w-full text-left text-xs"><thead class="bg-slate-100 text-[10px] uppercase text-slate-600"><tr><th class="p-2">Producto (autorrellenado del Catálogo)</th><th class="w-24 p-2 text-right">Existencia</th><th class="w-28 p-2">Llegaron</th><th class="w-24 p-2 text-right">Quedará</th><th class="w-8 p-2"></th></tr></thead><tbody id="invSumaFilas"></tbody></table></div>' +
      '<button type="button" id="invSumaMas" class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700"><i class="fas fa-plus mr-1"></i>Añadir fila</button>' +
      '<label class="block text-xs font-bold text-slate-600">Observaciones (opcional)<input id="invSumaNota" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Factura, proveedor, nota de entrada ING-…"></label></div>' +
      '<div class="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3"><button type="button" data-cerrar class="rounded-lg bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700">Cancelar</button><button type="button" id="invSumaGuardar" class="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white"><i class="fas fa-plus mr-1"></i>Sumar al inventario</button></div></div>';
    m.querySelectorAll('[data-cerrar]').forEach(function (b) { b.onclick = function () { m.classList.add('hidden'); m.classList.remove('flex'); }; });
    $('invSumaMas').onclick = function () { filas.push({ id: ++seq, t: '', q: '' }); pintar(); };
    $('invSumaGuardar').onclick = guardar;
    m.classList.remove('hidden'); m.classList.add('flex');
    pintar();
    setTimeout(function () { var i = m.querySelector('input[data-c="t"]'); if (i) i.focus(); }, 50);
  }
  function pintar() {
    var act = actuales();
    var tb = $('invSumaFilas');
    tb.innerHTML = filas.map(function (f) {
      return '<tr data-id="' + f.id + '" class="border-t border-slate-100"><td class="p-2"><input data-c="t" list="invSumaLista" autocomplete="off" value="' + esc(f.t) + '" class="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm" placeholder="Escribe para buscar"><div data-av class="mt-0.5 text-[10px]"></div></td>' +
        '<td class="p-2 text-right" data-ex>—</td><td class="p-2"><input data-c="q" type="number" min="0" step="any" value="' + esc(f.q) + '" class="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"></td><td class="p-2 text-right font-black" data-res>—</td>' +
        '<td class="p-2"><button type="button" data-x class="rounded bg-rose-100 px-2 py-1 text-rose-700">✕</button></td></tr>';
    }).join('');
    tb.querySelectorAll('tr[data-id]').forEach(function (tr) {
      var f = filas.filter(function (x) { return String(x.id) === tr.getAttribute('data-id'); })[0];
      var actualizar = function () {
        var p = resolver(f.t), ex = tr.querySelector('[data-ex]'), res = tr.querySelector('[data-res]'), av = tr.querySelector('[data-av]');
        if (!f.t.trim()) { ex.textContent = '—'; res.textContent = '—'; av.textContent = ''; return; }
        if (!p) { ex.textContent = '—'; res.textContent = '—'; av.className = 'mt-0.5 text-[10px] font-bold text-rose-700'; av.textContent = 'No está en el Catálogo'; return; }
        if (esGarrafon(p)) { av.className = 'mt-0.5 text-[10px] font-bold text-amber-700'; av.textContent = 'Los garrafones llenos se registran en Inventarios → Aguas.'; } else { av.className = 'mt-0.5 text-[10px] text-slate-500'; av.textContent = (p.cat || '') + ' · ' + (p.unit || ''); }
        var a = Number(act[clave(p)] || 0), q = num(f.q);
        ex.textContent = fmt(a);
        res.textContent = isFinite(q) && q > 0 ? fmt(a + q) : '—';
      };
      var ti = tr.querySelector('[data-c="t"]');
      ti.addEventListener('input', function () { f.t = ti.value; actualizar(); });
      ti.addEventListener('change', function () { var p = resolver(ti.value); if (p) { f.t = etiqueta(p); ti.value = f.t; } actualizar(); });
      tr.querySelector('[data-c="q"]').addEventListener('input', function (e) { f.q = e.target.value; actualizar(); });
      tr.querySelector('[data-x]').onclick = function () { filas = filas.filter(function (x) { return x !== f; }); if (!filas.length) filas.push({ id: ++seq, t: '', q: '' }); pintar(); };
      actualizar();
    });
  }
  async function guardar() {
    var errores = [], items = {}, orden = [];
    filas.forEach(function (f, i) {
      if (!f.t.trim() && !String(f.q).trim()) return;
      var p = resolver(f.t);
      if (!p) { errores.push('Fila ' + (i + 1) + ': "' + f.t + '" no está en el Catálogo.'); return; }
      if (esGarrafon(p)) { errores.push('Fila ' + (i + 1) + ': los garrafones llenos se suman en Inventarios → Aguas.'); return; }
      var q = num(f.q);
      if (!(q > 0)) { errores.push('Fila ' + (i + 1) + ': escribe cuántos llegaron.'); return; }
      var k = clave(p);
      if (items[k]) items[k].qty += q; else { items[k] = { code: p.code || '', cat: p.cat || '', desc: p.desc, unit: p.unit || '', qty: q }; orden.push(k); }
    });
    if (errores.length) { alert(errores.join('\n')); return; }
    if (!orden.length) { alert('Añade al menos un producto con cantidad.'); return; }
    var lista = orden.map(function (k) { return items[k]; });
    var act = actuales();
    if (!confirm('Se sumará al inventario:\n\n' + lista.map(function (x) { var a = Number(act[clave(x)] || 0); return '• ' + x.desc + ': ' + fmt(a) + ' + ' + fmt(x.qty) + ' = ' + fmt(a + x.qty); }).join('\n') + '\n\n¿Continuar?')) return;
    var b = $('invSumaGuardar'); b.disabled = true;
    try {
      var r = await API().addEntries(lista, { source: 'manual-suma', note: ($('invSumaNota') || {}).value || '' });
      var m = $('invSumaModal'); m.classList.add('hidden'); m.classList.remove('flex');
      var st = $('inventoryGlobalStatus'); if (st) st.textContent = 'Se sumaron ' + r.count + ' producto(s) al Inventario General' + (r.synced ? ' y se sincronizó.' : '; falta sincronizar con BASE_DATOS.');
      try { if (typeof window.auditRecord === 'function') window.auditRecord('inventario', 'Añadió producto al Inventario General (suma)', lista.map(function (x) { return x.desc + ' +' + fmt(x.qty); }).join('; ')); } catch (e) { /* noop */ }
      filtrar();
    } catch (e) { alert(e.message || 'No se pudo guardar.'); }
    finally { b.disabled = false; }
  }

  function asegurarBoton() {
    var ref = $('inventoryGeneralUpdateButton');
    if (!ref || $('invSumaBoton')) return;
    var b = document.createElement('button');
    b.id = 'invSumaBoton'; b.type = 'button';
    b.className = 'rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800';
    b.innerHTML = '<i class="fas fa-plus mr-1"></i>Añadir producto (suma)';
    b.onclick = abrirSuma;
    ref.parentNode.insertBefore(b, ref);
    sincronizarVisibilidad();
    new MutationObserver(sincronizarVisibilidad).observe(ref, { attributes: true, attributeFilter: ['class'] });
  }
  // Se muestra igual que "Actualizar datos" (solo con carga inicial y para quien puede editar).
  function sincronizarVisibilidad() {
    var ref = $('inventoryGeneralUpdateButton'), b = $('invSumaBoton');
    if (ref && b) b.classList.toggle('hidden', ref.classList.contains('hidden') || !puedeEditar());
  }

  function iniciar() { asegurarBuscador(); asegurarBoton(); }
  var anterior = window.switchDbSection;
  if (typeof anterior === 'function') {
    window.switchDbSection = function (section) { var r = anterior.apply(this, arguments); if (section === 'inventarios') iniciar(); return r; };
  }
  iniciar();
  document.addEventListener('DOMContentLoaded', iniciar);
  window.SistemaAlmacenInventarioMejoras = { abrirSuma: abrirSuma, filtrar: filtrar };
})();
