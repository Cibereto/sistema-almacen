/*
 * Sistema Almacén · v1.11 · Detector de proveedores duplicados y unificación masiva
 * ------------------------------------------------------------------
 * Analiza los proveedores del Catálogo y de las Notas de Entrada y agrupa los nombres
 * que son el mismo proveedor escrito distinto: mayúsculas/minúsculas, acentos, espacios,
 * puntuación, razón social (S.A. DE C.V., SA DE CV, S DE RL…), abreviaturas (CIA,
 * HNOS, DIST…) y similitud de texto. En cada grupo se elige qué nombre conservar (o se
 * escribe otro) y se corrigen todos los registros afectados de una sola vez.
 */
(function () {
  'use strict';

  var ABREV = { CIA: 'COMPANIA', CO: 'COMPANIA', HNOS: 'HERMANOS', HNO: 'HERMANO', DIST: 'DISTRIBUIDORA', DISTR: 'DISTRIBUIDORA', DISTRIB: 'DISTRIBUIDORA', COMERC: 'COMERCIALIZADORA', COM: 'COMERCIAL', INDS: 'INDUSTRIAS', IND: 'INDUSTRIAL', SERV: 'SERVICIOS', SERVS: 'SERVICIOS', PROD: 'PRODUCTOS', PRODS: 'PRODUCTOS', INT: 'INTERNACIONAL', NAL: 'NACIONAL', MEX: 'MEXICO', GPO: 'GRUPO', ING: 'INGENIERIA', CONST: 'CONSTRUCTORA', FERR: 'FERRETERIA', PAP: 'PAPELERIA', Y: 'Y', E: 'Y', '&': 'Y' };
  var SOCIETARIO = ['S', 'A', 'DE', 'C', 'V', 'SA', 'CV', 'RL', 'R', 'L', 'SAPI', 'SAB', 'SC', 'AC', 'P', 'I', 'SPR', 'RI', 'SAS', 'SRL', 'SCL'];

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function rol() { try { return currentSessionAccount ? String(currentSessionAccount.role || '').trim().toUpperCase() : ''; } catch (e) { return ''; } }
  function puede() { return ['ADMIN', 'ALMACEN'].indexOf(rol()) >= 0; }
  function catalogo() { try { var c = typeof getCatalog === 'function' ? getCatalog() : []; return Array.isArray(c) ? c : []; } catch (e) { return []; } }
  function limpio(v) { return String(v == null ? '' : v).trim().replace(/\s+/g, ' '); }

  // Clave base: sin acentos, sin puntuación, abreviaturas expandidas y sin razón social al final.
  function base(nombre) {
    var t = String(nombre || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\([^)]*\)/g, ' ').replace(/[.,;:'"´`\-_/\\]+/g, ' ').replace(/&/g, ' Y ');
    var tokens = t.split(/\s+/).filter(Boolean).map(function (w) { return ABREV[w] || w; });
    while (tokens.length > 1 && SOCIETARIO.indexOf(tokens[tokens.length - 1]) >= 0) tokens.pop();
    // "S A DE C V" pegado como "SADECV"
    if (tokens.length > 1 && /^(SADECV|SDERLDECV|SDERL|SAPIDECV|SCDERL)$/.test(tokens[tokens.length - 1])) tokens.pop();
    return tokens.join(' ');
  }
  function trigramas(s) { var t = '  ' + s + ' ', m = {}; for (var i = 0; i < t.length - 2; i++) m[t.substr(i, 3)] = 1; return m; }
  function similitud(a, b) {
    if (a === b) return 1;
    var A = trigramas(a), B = trigramas(b), ka = Object.keys(A), kb = Object.keys(B), c = 0;
    ka.forEach(function (k) { if (B[k]) c++; });
    return (2 * c) / (ka.length + kb.length || 1);
  }

  /* ---------------- Análisis ---------------- */
  async function recolectar() {
    var nombres = {}; // original → { nombre, catalogo, entradas }
    function sumar(n, campo) { n = limpio(n); if (!n) return; var r = nombres[n] = nombres[n] || { nombre: n, catalogo: 0, entradas: 0 }; r[campo]++; }
    catalogo().forEach(function (p) { sumar(p.proveedor || p.provider || p.supplier, 'catalogo'); });
    var entradas = [];
    try { if (window.SistemaAlmacenEntradas && window.SistemaAlmacenEntradas._cargar) entradas = (await window.SistemaAlmacenEntradas._cargar()).entradas || []; } catch (e) { entradas = []; }
    entradas.forEach(function (e) { sumar(e.proveedor, 'entradas'); });
    return Object.keys(nombres).map(function (k) { return nombres[k]; });
  }
  function agrupar(lista, umbral) {
    var items = lista.map(function (x) { return { x: x, b: base(x.nombre) }; }).filter(function (i) { return i.b; });
    var padre = items.map(function (_, i) { return i; });
    function raiz(i) { while (padre[i] !== i) { padre[i] = padre[padre[i]]; i = padre[i]; } return i; }
    function unir(a, b) { a = raiz(a); b = raiz(b); if (a !== b) padre[b] = a; }
    for (var i = 0; i < items.length; i++) {
      for (var j = i + 1; j < items.length; j++) {
        var a = items[i].b, b = items[j].b;
        if (a === b) { unir(i, j); continue; }
        var corta = a.length < b.length ? a : b, larga = a.length < b.length ? b : a;
        // Uno contiene al otro como palabras completas (p. ej. "DIMOSA" y "DIMOSA COMERCIAL")
        var contiene = corta.length >= 5 && (' ' + larga + ' ').indexOf(' ' + corta + ' ') >= 0;
        if (contiene || (Math.min(a.length, b.length) >= 4 && similitud(a, b) >= umbral)) unir(i, j);
      }
    }
    var grupos = {};
    items.forEach(function (it, i) { var r = raiz(i); (grupos[r] = grupos[r] || []).push(it.x); });
    return Object.keys(grupos).map(function (k) { return grupos[k]; }).filter(function (g) { return g.length > 1; })
      .map(function (g) { return g.sort(function (a, b) { return (b.catalogo + b.entradas) - (a.catalogo + a.entradas) || a.nombre.localeCompare(b.nombre, 'es'); }); })
      .sort(function (a, b) { return a[0].nombre.localeCompare(b[0].nombre, 'es'); });
  }

  /* ---------------- Ventana ---------------- */
  var grupos = [], elecciones = {};
  async function abrir() {
    if (!puede()) { alert('La unificación de proveedores la hacen ADMIN y ALMACEN.'); return; }
    var m = $('provUniModal');
    if (!m) { m = document.createElement('div'); m.id = 'provUniModal'; m.className = 'no-print fixed inset-0 z-[135] hidden items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); document.body.appendChild(m); }
    m.innerHTML = '<div class="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex items-center justify-between bg-purple-900 px-5 py-3 text-white"><div><p class="text-[10px] font-black uppercase tracking-[.2em] text-purple-200">Catálogo · Entradas</p><h3 class="text-base font-extrabold"><i class="fas fa-people-arrows mr-2"></i>Proveedores duplicados</h3></div><button type="button" id="puCerrar" class="rounded-lg bg-white/10 px-3 py-1 text-sm font-bold">✕</button></div>' +
      '<div class="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs"><label class="flex items-center gap-2 font-bold text-slate-600">Sensibilidad<select id="puUmbral" class="rounded border border-slate-300 px-2 py-1"><option value="0.92">Estricta</option><option value="0.85" selected>Normal</option><option value="0.78">Amplia</option></select></label><span id="puResumen" class="text-slate-500"></span></div>' +
      '<div id="puCuerpo" class="min-h-0 flex-1 space-y-3 overflow-auto p-4"><p class="p-6 text-center text-sm text-slate-500"><i class="fas fa-spinner fa-spin mr-2"></i>Analizando proveedores…</p></div>' +
      '<div class="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3"><span class="mr-auto text-[11px] text-slate-500">Elige el nombre a conservar en cada grupo. Solo se corrigen los grupos marcados.</span><button type="button" id="puCancelar" class="rounded-lg bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700">Cerrar</button><button type="button" id="puAplicar" class="rounded-lg bg-purple-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-40" disabled><i class="fas fa-wand-magic-sparkles mr-1"></i>Unificar seleccionados</button></div></div>';
    m.classList.remove('hidden'); m.classList.add('flex');
    $('puCerrar').onclick = $('puCancelar').onclick = function () { m.classList.add('hidden'); m.classList.remove('flex'); };
    $('puUmbral').onchange = analizar;
    $('puAplicar').onclick = aplicar;
    analizar();
  }
  async function analizar() {
    var lista = await recolectar();
    grupos = agrupar(lista, Number($('puUmbral').value));
    elecciones = {};
    grupos.forEach(function (g, i) { elecciones[i] = { activo: true, nombre: g[0].nombre, otro: '' }; });
    $('puResumen').textContent = lista.length + ' proveedor(es) distintos · ' + grupos.length + ' grupo(s) con posibles duplicados';
    pintar();
  }
  function pintar() {
    var c = $('puCuerpo');
    if (!grupos.length) { c.innerHTML = '<div class="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center text-sm font-bold text-emerald-800"><i class="fas fa-check-circle mr-1"></i>No se encontraron proveedores duplicados con esta sensibilidad.</div>'; $('puAplicar').disabled = true; return; }
    c.innerHTML = grupos.map(function (g, i) {
      var el = elecciones[i];
      return '<div class="rounded-xl border ' + (el.activo ? 'border-purple-200 bg-white' : 'border-slate-200 bg-slate-50 opacity-70') + ' p-3"><label class="flex items-center gap-2 text-xs font-black text-purple-950"><input type="checkbox" data-g="' + i + '" ' + (el.activo ? 'checked' : '') + '> Grupo ' + (i + 1) + ' · ' + g.length + ' variantes</label>' +
        '<div class="mt-2 space-y-1">' + g.map(function (v) {
          return '<label class="flex items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-purple-50"><input type="radio" name="pu' + i + '" data-r="' + i + '" value="' + esc(v.nombre) + '" ' + (!el.otro && el.nombre === v.nombre ? 'checked' : '') + '><span class="flex-1 font-semibold">' + esc(v.nombre) + '</span><span class="text-[11px] text-slate-500">' + v.catalogo + ' producto(s) · ' + v.entradas + ' entrada(s)</span></label>';
        }).join('') +
        '<label class="flex items-center gap-2 rounded-lg px-2 py-1 text-sm"><input type="radio" name="pu' + i + '" data-r="' + i + '" value="" ' + (el.otro ? 'checked' : '') + '><span class="text-xs text-slate-600">Otro nombre:</span><input data-o="' + i + '" value="' + esc(el.otro) + '" class="flex-1 rounded border border-slate-300 px-2 py-1 text-sm" placeholder="Escribe el nombre correcto"></label></div></div>';
    }).join('');
    c.querySelectorAll('[data-g]').forEach(function (x) { x.onchange = function () { elecciones[x.getAttribute('data-g')].activo = x.checked; pintar(); }; });
    c.querySelectorAll('[data-r]').forEach(function (x) { x.onchange = function () { var e = elecciones[x.getAttribute('data-r')]; if (x.value) { e.nombre = x.value; e.otro = ''; } else { e.otro = e.otro || ' '; } pintar(); }; });
    c.querySelectorAll('[data-o]').forEach(function (x) { x.oninput = function () { elecciones[x.getAttribute('data-o')].otro = x.value; }; x.onfocus = function () { var r = c.querySelector('input[name="pu' + x.getAttribute('data-o') + '"][value=""]'); if (r && !r.checked) { r.checked = true; elecciones[x.getAttribute('data-o')].otro = x.value || ' '; } }; });
    $('puAplicar').disabled = !Object.keys(elecciones).some(function (k) { return elecciones[k].activo; });
  }

  async function aplicar() {
    var mapa = {}, resumen = [], err = [];
    grupos.forEach(function (g, i) {
      var el = elecciones[i]; if (!el.activo) return;
      var destino = limpio(el.otro) || el.nombre;
      if (!destino) { err.push('Grupo ' + (i + 1) + ': escribe el nombre a conservar.'); return; }
      g.forEach(function (v) { if (v.nombre !== destino) mapa[v.nombre] = destino; });
      resumen.push('• ' + destino + '  ←  ' + g.filter(function (v) { return v.nombre !== destino; }).map(function (v) { return v.nombre; }).join(' | '));
    });
    if (err.length) { alert(err.join('\n')); return; }
    if (!Object.keys(mapa).length) { alert('No hay cambios que aplicar.'); return; }
    if (!confirm('Se corregirán todos los registros del Catálogo y de las Notas de Entrada:\n\n' + resumen.join('\n') + '\n\n¿Continuar?')) return;
    var b = $('puAplicar'); b.disabled = true;
    try {
      var cat = catalogo(), nCat = 0;
      cat.forEach(function (p) {
        ['proveedor', 'provider', 'supplier'].forEach(function (k) { var v = limpio(p[k]); if (v && mapa[v]) { p[k] = mapa[v]; if (k === 'proveedor') nCat++; } });
      });
      if (nCat && typeof saveCatalog === 'function') saveCatalog(cat);
      var nEnt = 0;
      if (window.SistemaAlmacenEntradas && window.SistemaAlmacenEntradas._mutar) {
        await window.SistemaAlmacenEntradas._mutar(function (s) {
          var tocadas = [];
          (s.entradas || []).forEach(function (e) { var v = limpio(e.proveedor); if (v && mapa[v]) { e.proveedor = mapa[v]; tocadas.push(e); nEnt++; } });
          return tocadas;
        });
      }
      try { if (typeof renderCatalogTable === 'function' && typeof currentDbSection !== 'undefined' && currentDbSection === 'catalogo') renderCatalogTable(); } catch (e) { /* noop */ }
      try { if (typeof window.auditRecord === 'function') window.auditRecord('basedatos', 'Unificó proveedores duplicados', Object.keys(mapa).length + ' nombre(s); ' + nCat + ' producto(s), ' + nEnt + ' entrada(s)'); } catch (e) { /* noop */ }
      alert('Proveedores unificados.\n\nProductos del Catálogo corregidos: ' + nCat + '\nNotas de entrada corregidas: ' + nEnt);
      analizar();
    } catch (e) { alert('No se pudo completar la unificación: ' + (e.message || e)); }
    finally { b.disabled = false; }
  }

  /* ---------------- Botones ---------------- */
  function botonCatalogo() {
    var cont = $('dbActionButtonsContainer');
    if (!cont || $('provUniBoton') || typeof currentDbSection === 'undefined' || currentDbSection !== 'catalogo' || !puede()) return;
    var b = document.createElement('button');
    b.id = 'provUniBoton'; b.type = 'button';
    b.className = 'bg-purple-700 hover:bg-purple-600 text-white text-sm font-bold px-4 py-2 rounded-lg shadow transition flex items-center gap-2';
    b.innerHTML = '<i class="fas fa-people-arrows"></i> Proveedores duplicados';
    b.onclick = abrir;
    cont.appendChild(b);
  }
  var anterior = window.switchDbSection;
  if (typeof anterior === 'function') window.switchDbSection = function (s) { var r = anterior.apply(this, arguments); if (s === 'catalogo') setTimeout(botonCatalogo, 30); return r; };

  window.SistemaAlmacenProveedores = { abrir: abrir, _base: base, _agrupar: agrupar };
})();
