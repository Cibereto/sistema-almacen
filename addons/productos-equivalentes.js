/*
 * Sistema Almacén · v1.6 · Productos equivalentes y aviso de existencia en la Nota de Salida
 * ------------------------------------------------------------------
 * 1) Productos equivalentes: Sarricida y Tilex son el mismo producto con nombres
 *    distintos. Al descontar una Nota de Salida del Inventario General:
 *      - si los dos tienen existencia (o ninguno), se descuenta normal;
 *      - si solo uno tiene existencia, la salida de cualquiera de los dos se
 *        descuenta de ese.
 *    (El cálculo vive en el módulo de Inventarios; aquí solo se define el grupo.)
 * 2) Nota de Salida: si el producto de una partida está en 0 (o menos) en el
 *    inventario, aparece un globo sobre la cantidad avisándolo.
 */
(function () {
  'use strict';

  // Grupos de productos equivalentes: palabras con las que inicia o que contiene la descripción.
  var GRUPOS = [
    { nombre: 'Sarricida / Tilex', palabras: ['sarricida', 'tilex'] }
  ];

  function norm(v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function grupoDe(desc) {
    var t = ' ' + norm(desc) + ' ';
    for (var i = 0; i < GRUPOS.length; i++) {
      if (GRUPOS[i].palabras.some(function (p) { return t.indexOf(' ' + p) >= 0; })) return GRUPOS[i];
    }
    return null;
  }
  // Filas del inventario que pertenecen al mismo grupo que "row" (o null si no es equivalente).
  function filas(row, rows) {
    var g = row && grupoDe(row.desc);
    if (!g || !Array.isArray(rows)) return null;
    var lista = rows.filter(function (r) { return grupoDe(r.desc) === g; });
    return lista.length > 1 ? lista : null;
  }

  window.SistemaAlmacenEquivalentes = { grupos: GRUPOS, grupoDe: grupoDe, filas: filas };

  /* ================================================================ */
  /* Aviso en la Nota de Salida                                        */
  /* ================================================================ */
  var estilo = document.createElement('style');
  estilo.textContent =
    '.eq-globo{position:absolute;left:50%;top:0;transform:translate(-50%,-62%);z-index:60;white-space:nowrap;padding:2px 7px;border-radius:999px;background:#be123c;color:#fff;font:700 10px/1.3 Inter,Arial,sans-serif;box-shadow:0 2px 6px rgba(15,23,42,.35);pointer-events:none}' +
    '.eq-globo:after{content:"";position:absolute;top:100%;left:50%;margin-left:-4px;border:4px solid transparent;border-top-color:#be123c}' +
    '.eq-globo .eq-det{display:none}' +
    '.eq-globo.eq-abierto{white-space:normal;width:220px;top:auto;bottom:calc(100% - 2px);transform:translateX(-50%);padding:7px 9px;border-radius:8px;font-weight:600;font-size:11px}' +
    '.eq-globo.eq-abierto .eq-det{display:block;margin-top:2px}' +
    '.eq-cant-aviso{outline:2px solid #e11d48 !important;background:#fff1f2 !important}' +
    '@media print{.eq-globo{display:none !important}.eq-cant-aviso{outline:none !important;background:transparent !important}}';
  document.head.appendChild(estilo);

  var cargando = false, ultimaCarga = 0;
  function api() { return window.SistemaAlmacenInventarios; }
  function asegurarInventario() {
    var A = api();
    if (!A || cargando) return;
    // Se relee de la carpeta como máximo cada 5 minutos (las notas nuevas ya se ven al instante desde el historial).
    if (Date.now() - ultimaCarga < 5 * 60 * 1000) return;
    cargando = true; ultimaCarga = Date.now();
    Promise.resolve().then(function () { return A.refresh(); }).catch(function () { /* noop */ })
      .then(function () { cargando = false; programar(); });
  }

  function buscarFila(rows, code, desc) {
    var c = String(code || '').trim().toUpperCase();
    if (c) { var a = rows.filter(function (r) { return String(r.code || '').trim().toUpperCase() === c; })[0]; if (a) return a; }
    var d = norm(desc);
    return d ? rows.filter(function (r) { return norm(r.desc) === d; })[0] || null : null;
  }
  // Fila de la que realmente se descontaría (aplica la regla de equivalentes con el saldo actual).
  function destino(row, rows) {
    var g = filas(row, rows);
    if (!g) return row;
    var con = g.filter(function (r) { return r.current > 0; });
    return con.length === 1 ? con[0] : row;
  }
  function num(v) { var n = Number(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; }

  // Si se está corrigiendo una nota ya guardada (Buscar por folio), sus cantidades ya están descontadas.
  function cantidadesNotaGuardada(rows) {
    var mapa = new Map();
    try {
      var editando = (typeof window.notaFolioFechaFija === 'function' && window.notaFolioFechaFija()) || (typeof isEditingFolio !== 'undefined' && isEditingFolio);
      if (!editando || typeof getHistorial !== 'function') return mapa;
      var folio = String((document.getElementById('displayFolio') || {}).textContent || '').trim();
      var e = getHistorial().filter(function (x) { return x && String(x.folio || '').trim() === folio && !x.cancelado; })[0];
      (e && e.partidas || []).forEach(function (p) {
        var r = buscarFila(rows, p.code, p.desc); if (!r) return;
        var t = destino(r, rows);
        mapa.set(t, (mapa.get(t) || 0) + num(p.cant));
      });
    } catch (err) { /* noop */ }
    return mapa;
  }

  function quitarGlobo(i) {
    var g = document.getElementById('eq-globo-' + i); if (g) g.remove();
    var c = document.getElementById('cant-' + i); if (c && c.classList.contains('eq-cant-aviso')) { c.classList.remove('eq-cant-aviso'); c.removeAttribute('title'); }
  }
  // Al estar en la cantidad (o pasar el mouse) el globo muestra el aviso completo.
  function abrir(e, si) {
    var m = /^cant-(\d+)$/.exec((e.target && e.target.id) || ''); if (!m) return;
    var g = document.getElementById('eq-globo-' + m[1]); if (g) g.classList.toggle('eq-abierto', si);
  }
  document.addEventListener('focusin', function (e) { abrir(e, true); });
  document.addEventListener('focusout', function (e) { abrir(e, false); });
  document.addEventListener('mouseover', function (e) { if (document.activeElement !== e.target) abrir(e, true); });
  document.addEventListener('mouseout', function (e) { if (document.activeElement !== e.target) abrir(e, false); });

  function revisar() {
    var A = api();
    var total = typeof rowCount !== 'undefined' ? rowCount : 0;
    var rows = [];
    try { rows = A && A.getGeneral() ? A.calculateGeneral() : []; } catch (e) { rows = []; }
    if (!rows.length) { for (var k = 1; k <= total; k++) quitarGlobo(k); asegurarInventario(); return; }
    var devueltas = cantidadesNotaGuardada(rows);
    var partidas = [];
    for (var i = 1; i <= total; i++) {
      var desc = document.getElementById('desc-' + i), cant = document.getElementById('cant-' + i), code = document.getElementById('code-' + i);
      if (!desc || !cant) continue;
      var fila = desc.value.trim() ? buscarFila(rows, code && code.value, desc.value) : null;
      partidas.push({ i: i, fila: fila, destino: fila ? destino(fila, rows) : null, cant: num(cant.value) });
    }
    partidas.forEach(function (p) {
      if (!p.fila) { quitarGlobo(p.i); return; }
      var existencia = p.destino.current + (devueltas.get(p.destino) || 0);
      // Lo que ya piden las partidas anteriores de esta misma nota.
      partidas.forEach(function (o) { if (o.i < p.i && o.destino === p.destino) existencia -= o.cant; });
      if (existencia > 0) { quitarGlobo(p.i); return; }
      var cantInput = document.getElementById('cant-' + p.i);
      var td = cantInput && cantInput.parentElement;
      if (!td) return;
      td.style.position = 'relative';
      cantInput.classList.add('eq-cant-aviso');
      var globo = document.getElementById('eq-globo-' + p.i);
      if (!globo) { globo = document.createElement('div'); globo.id = 'eq-globo-' + p.i; globo.className = 'eq-globo no-print'; globo.setAttribute('role', 'status'); td.appendChild(globo); }
      var nombre = p.destino === p.fila ? p.fila.desc : p.destino.desc + ' (equivalente de ' + p.fila.desc + ')';
      var saldo = existencia < 0 ? ' (saldo ' + new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 }).format(existencia) + ')' : '';
      var detalle = nombre + ' está en 0 en el inventario' + saldo + '. Es posible que en Stock tampoco haya existencia.';
      globo.innerHTML = '⚠ En 0 en inventario<span class="eq-det">' + escapar(detalle) + '</span>';
      globo.classList.toggle('eq-abierto', document.activeElement === cantInput || cantInput.matches(':hover'));
      cantInput.title = '⚠ ' + detalle;
    });
  }
  function escapar(v) { return String(v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  var temporizador = null;
  function programar() { clearTimeout(temporizador); temporizador = setTimeout(function () { try { revisar(); } catch (e) { console.warn(e); } }, 250); }

  var syncOriginal = window.syncTable;
  if (typeof syncOriginal === 'function') {
    window.syncTable = function () { var r = syncOriginal.apply(this, arguments); programar(); return r; };
  }
  var quitarOriginal = window.removeRow;
  if (typeof quitarOriginal === 'function') {
    window.removeRow = function () { var r = quitarOriginal.apply(this, arguments); programar(); return r; };
  }
  document.addEventListener('input', function (e) { if (e.target && /^(cant|desc|code)-\d+$/.test(e.target.id || '')) programar(); }, true);
  document.addEventListener('DOMContentLoaded', function () { setTimeout(asegurarInventario, 3000); });
  setInterval(function () { if (typeof currentSessionAccount !== 'undefined' && currentSessionAccount) { asegurarInventario(); programar(); } }, 60 * 1000);
})();
