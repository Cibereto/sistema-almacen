/*
 * Base de Datos → Inventarios → "Imprimir inventario".
 *   - Inventario General (todas las categorías, agrupado por categoría).
 *   - Inventario por Categoría (una categoría elegida).
 *   - Aguas: un bloque por cada actualización (carga, entrada o conteo) con los
 *     departamentos/paradores que pidieron garrafones, sus totales, una gráfica y las
 *     fechas desde esa actualización hasta la siguiente (la última, hasta la impresión).
 * Usa los cálculos que ya tiene el sistema (window.SistemaAlmacenInventarios); no modifica datos.
 */
(function () {
  'use strict';
  if (window.__imprimirInventariosCargado) return;
  window.__imprimirInventariosCargado = true;

  var COLOR_BARRA = '#0891b2';
  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(v) { var n = Number(v || 0); return Number.isFinite(n) ? new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 }).format(n) : '0'; }
  function norm(v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  function fecha(d) { return d ? new Date(d).toLocaleString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'; }
  function dias(a, b) { var n = Math.max(0, Math.round((new Date(b) - new Date(a)) / 86400000)); return n === 1 ? '1 día' : n + ' días'; }
  function qty(v) {
    if (typeof v === 'number') return v;
    var t = String(v == null ? '' : v).trim().replace(/\s/g, '');
    if (!t) return NaN;
    if (t.indexOf(',') >= 0 && t.indexOf('.') >= 0) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    else if (t.indexOf(',') >= 0) t = t.replace(',', '.');
    var n = Number(t); return Number.isFinite(n) ? n : NaN;
  }
  function rol() { try { return (typeof currentSessionAccount !== 'undefined' && currentSessionAccount) ? String(currentSessionAccount.role || '') : ''; } catch (e) { return ''; } }
  function puedeVer() { return ['ADMIN', 'ALMACEN', 'JEF COMPRAS'].indexOf(rol()) >= 0; }
  function api() { return window.SistemaAlmacenInventarios; }

  /* ------------------------------------------------------------------ */
  /* Ventana de opciones                                                 */
  /* ------------------------------------------------------------------ */
  function asegurarBoton() {
    var section = $('dbSectionInventarios');
    if (!section || $('invPrintOpenButton')) return;
    var cabecera = section.firstElementChild;
    if (!cabecera) return;
    var barra = document.createElement('div');
    barra.className = 'mt-3 flex flex-wrap items-center gap-2';
    barra.innerHTML = '<button type="button" id="invPrintOpenButton" class="rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white shadow hover:bg-slate-800"><i class="fas fa-print mr-1"></i>Imprimir inventario</button><span class="text-[10px] text-teal-900">General, por categoría o Aguas (con departamentos y gráfica).</span>';
    cabecera.appendChild(barra);
    $('invPrintOpenButton').addEventListener('click', abrirOpciones);
  }

  function asegurarModal() {
    if ($('invPrintModal')) return;
    var m = document.createElement('div');
    m.id = 'invPrintModal';
    m.className = 'no-print fixed inset-0 z-[130] hidden items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm';
    m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
    m.innerHTML =
      '<div class="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex items-center justify-between bg-slate-900 px-5 py-4 text-white"><h3 class="font-extrabold"><i class="fas fa-print mr-2 text-teal-300"></i>Imprimir inventario</h3><button type="button" data-inv-print-close class="rounded-lg bg-white/10 px-3 py-2 hover:bg-white/20"><i class="fas fa-times"></i></button></div>' +
      '<div class="space-y-3 p-5 text-sm">' +
      '<label class="flex items-start gap-3 rounded-xl border border-slate-200 p-3 hover:bg-slate-50"><input type="radio" name="invPrintTipo" value="general" checked class="mt-1"><span><strong>Inventario General</strong><br><span class="text-xs text-slate-500">Todas las categorías, agrupadas.</span></span></label>' +
      '<label class="flex items-start gap-3 rounded-xl border border-slate-200 p-3 hover:bg-slate-50"><input type="radio" name="invPrintTipo" value="categoria" class="mt-1"><span class="flex-1"><strong>Por categoría</strong><select id="invPrintCategoria" class="mt-2 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"></select></span></label>' +
      '<label class="flex items-center gap-2 px-1 text-xs text-slate-600"><input type="checkbox" id="invPrintSoloMov"> General y categoría: omitir productos en cero y sin movimientos</label>' +
      '<label class="flex items-start gap-3 rounded-xl border border-slate-200 p-3 hover:bg-slate-50"><input type="radio" name="invPrintTipo" value="aguas" class="mt-1"><span><strong>Aguas</strong><br><span class="text-xs text-slate-500">Un bloque por cada actualización: departamentos/paradores, totales, gráfica y fechas hasta hoy.</span><br><label class="mt-2 inline-flex items-center gap-2 text-xs"><input type="checkbox" id="invPrintAguasFolios"> Incluir el detalle de folios</label></span></label>' +
      '<p id="invPrintStatus" class="hidden rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"></p>' +
      '</div>' +
      '<div class="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3"><button type="button" data-inv-print-close class="rounded-lg bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700">Cancelar</button><button type="button" id="invPrintGo" class="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800"><i class="fas fa-print mr-1"></i>Imprimir</button></div>' +
      '</div>';
    document.body.appendChild(m);
    Array.prototype.forEach.call(m.querySelectorAll('[data-inv-print-close]'), function (b) { b.addEventListener('click', cerrarOpciones); });
    $('invPrintCategoria').addEventListener('change', function () { var r = m.querySelector('input[value="categoria"]'); if (r) r.checked = true; });
    $('invPrintGo').addEventListener('click', imprimirSeleccion);
  }

  function estadoMsg(t) { var el = $('invPrintStatus'); if (!el) return; el.textContent = t || ''; el.classList.toggle('hidden', !t); }

  async function abrirOpciones() {
    if (!puedeVer()) { alert('Tu rango no tiene acceso a Inventarios.'); return; }
    asegurarModal();
    estadoMsg('');
    try { if (api() && api().refresh) await api().refresh(); } catch (e) { console.warn(e); }
    var filas = (api() && api().calculateGeneral) ? api().calculateGeneral() : [];
    var cats = filas.map(function (r) { return r.cat; }).filter(Boolean).filter(function (c, i, a) { return a.indexOf(c) === i; }).sort(function (a, b) { return a.localeCompare(b, 'es'); });
    var sel = $('invPrintCategoria');
    var previo = sel.value;
    sel.innerHTML = cats.length ? cats.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + '</option>'; }).join('') : '<option value="">Sin categorías (carga primero el Inventario General)</option>';
    if (cats.indexOf(previo) >= 0) sel.value = previo;
    var actual = $('inventoryCategorySelect'); if (actual && actual.value && cats.indexOf(actual.value) >= 0) sel.value = actual.value;
    var m = $('invPrintModal'); m.classList.remove('hidden'); m.classList.add('flex');
  }
  function cerrarOpciones() { var m = $('invPrintModal'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }

  function imprimirSeleccion() {
    var tipo = (document.querySelector('input[name="invPrintTipo"]:checked') || {}).value || 'general';
    var html;
    try {
      if (tipo === 'aguas') html = reporteAguas(!!($('invPrintAguasFolios') || {}).checked);
      else html = reporteGeneral(tipo === 'categoria' ? $('invPrintCategoria').value : '', !!($('invPrintSoloMov') || {}).checked);
    } catch (e) { estadoMsg(e.message || String(e)); return; }
    cerrarOpciones();
    imprimirHtml(html);
    try { if (typeof window.auditRecord === 'function') window.auditRecord('impresion', 'Imprimió inventario', tipo === 'categoria' ? 'Categoría ' + $('invPrintCategoria').value : (tipo === 'aguas' ? 'Inventario de Aguas por actualización' : 'Inventario General')); } catch (e) { /* noop */ }
  }

  function imprimirHtml(html) {
    var viejo = $('invPrintFrame'); if (viejo) viejo.remove();
    var frame = document.createElement('iframe');
    frame.id = 'invPrintFrame';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(frame);
    var doc = frame.contentDocument;
    doc.open(); doc.write(html); doc.close();
    var lanzado = false;
    function lanzar() {
      if (lanzado) return; lanzado = true;
      setTimeout(function () { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (e) { alert('No se pudo abrir la impresión: ' + (e.message || e)); } }, 150);
    }
    frame.onload = lanzar;
    setTimeout(lanzar, 600);
  }

  /* ------------------------------------------------------------------ */
  /* Estilos comunes del documento impreso                               */
  /* ------------------------------------------------------------------ */
  var CSS = '*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#1e293b;margin:0;padding:0;font-size:11px;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
    '@page{size:letter portrait;margin:0.45in}' +
    '.head{border-bottom:2px solid #0f172a;padding-bottom:8px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:flex-end;gap:12px}' +
    '.eyebrow{font-size:9px;letter-spacing:.18em;text-transform:uppercase;color:#0f766e;font-weight:700}h1{margin:2px 0 0;font-size:19px}' +
    '.meta{text-align:right;font-size:10px;color:#475569;line-height:1.5}' +
    '.stats{display:flex;gap:8px;margin:0 0 12px}.stat{flex:1;border:1px solid #cbd5e1;border-radius:6px;padding:6px 8px}.stat span{display:block;font-size:8.5px;text-transform:uppercase;color:#64748b;font-weight:700}.stat strong{font-size:16px}' +
    'table{width:100%;border-collapse:collapse;margin-bottom:10px}th,td{border:1px solid #94a3b8;padding:4px 6px;text-align:left;vertical-align:top}th{background:#e2e8f0;font-size:9px;text-transform:uppercase}' +
    'td.n,th.n{text-align:right;white-space:nowrap}td.c{white-space:nowrap;font-family:Consolas,monospace;font-size:9.5px}table.inv td{padding:2.5px 5px}tr.cat td{background:#f1f5f9;font-weight:700;color:#0f172a}tr.neg td.ex{color:#be123c;font-weight:700}tr.total td{font-weight:700;background:#f8fafc}' +
    '.block{border:1.5px solid #0f172a;border-radius:8px;padding:10px 12px;margin-bottom:14px;break-inside:avoid;page-break-inside:avoid}' +
    '.block h2{margin:0;font-size:14px}.block .rango{font-size:10.5px;color:#334155;margin:3px 0 8px}.badge{display:inline-block;border-radius:999px;padding:1px 8px;font-size:9px;font-weight:700;text-transform:uppercase;background:#e0f2fe;color:#075985;margin-left:6px}' +
    '.muted{color:#64748b}.foot{margin-top:10px;border-top:1px solid #cbd5e1;padding-top:6px;font-size:9px;color:#64748b}' +
    '.grid2{display:flex;gap:12px;align-items:flex-start}.grid2>div{flex:1;min-width:0}.small{font-size:9.5px}';

  function documento(titulo, subtitulo, metaHtml, cuerpo) {
    return '<!doctype html><html lang="es"><head><meta charset="utf-8"><title>' + esc(titulo) + '</title><style>' + CSS + '</style></head><body>' +
      '<header class="head"><div><div class="eyebrow">Almacén Central Cultur</div><h1>' + esc(titulo) + '</h1>' + (subtitulo ? '<div class="muted">' + esc(subtitulo) + '</div>' : '') + '</div><div class="meta">' + metaHtml + '</div></header>' +
      cuerpo + '<div class="foot">Documento generado por el Sistema de Almacén el ' + esc(fecha(new Date())) + ' · Las existencias se calculan con la carga inicial, las actualizaciones y las Notas de Salida no canceladas.</div></body></html>';
  }

  function quienImprime() {
    try { return currentSessionAccount ? (currentSessionAccount.fullName || currentSessionAccount.username) + ' (' + currentSessionAccount.role + ')' : ''; } catch (e) { return ''; }
  }

  /* ------------------------------------------------------------------ */
  /* Inventario General / por categoría                                  */
  /* ------------------------------------------------------------------ */
  function reporteGeneral(categoria, soloConMovimiento) {
    var A = api();
    var estado = A && A.getGeneral ? A.getGeneral() : null;
    if (!estado || !estado.loadedAt) throw new Error('Todavía no hay una carga inicial del Inventario General.');
    var filas = A.calculateGeneral();
    if (categoria) filas = filas.filter(function (r) { return r.cat === categoria; });
    var omitidos = 0;
    if (soloConMovimiento) { var antes = filas.length; filas = filas.filter(function (r) { return r.current !== 0 || r.initial || r.entries || r.exits || r.updates; }); omitidos = antes - filas.length; }
    if (!filas.length) throw new Error('No hay productos para imprimir' + (categoria ? ' en la categoría ' + categoria : '') + '.');
    filas = filas.slice().sort(function (a, b) { return String(a.cat).localeCompare(String(b.cat), 'es') || String(a.desc).localeCompare(String(b.desc), 'es'); });
    var conExist = filas.filter(function (r) { return r.current > 0; }).length;
    var agotados = filas.filter(function (r) { return r.current === 0; }).length;
    var negativos = filas.filter(function (r) { return r.current < 0; }).length;
    var cuerpo = '<div class="stats">' +
      '<div class="stat"><span>Productos</span><strong>' + filas.length + '</strong></div>' +
      '<div class="stat"><span>Con existencia</span><strong>' + conExist + '</strong></div>' +
      '<div class="stat"><span>Agotados</span><strong>' + agotados + '</strong></div>' +
      '<div class="stat"><span>Saldo negativo</span><strong>' + negativos + '</strong></div></div>';
    cuerpo += '<table class="inv"><thead><tr><th>Descripción de producto</th><th>Código</th><th>Unidad</th><th class="n">Inicial</th><th class="n">Entradas</th><th class="n">Actualiz.</th><th class="n">Salidas</th><th class="n">Existencia</th></tr></thead><tbody>';
    var actual = null;
    filas.forEach(function (r) {
      if (r.cat !== actual) {
        actual = r.cat;
        var n = filas.filter(function (x) { return x.cat === actual; }).length;
        cuerpo += '<tr class="cat"><td colspan="8">' + esc(actual || 'SIN CATEGORÍA') + ' <span class="muted">· ' + n + ' producto(s)</span></td></tr>';
      }
      cuerpo += '<tr class="' + (r.current < 0 ? 'neg' : '') + '"><td>' + esc(r.desc) + '</td><td class="c">' + esc(r.code || '—') + '</td><td>' + esc(r.unit || '—') + '</td><td class="n">' + num(r.initial) + '</td><td class="n">' + num(r.entries) + '</td><td class="n">' + num(r.updates || 0) + '</td><td class="n">' + num(r.exits) + '</td><td class="n ex"><strong>' + num(r.current) + '</strong></td></tr>';
    });
    cuerpo += '</tbody></table>';
    if (omitidos) cuerpo += '<p class="small muted">Se omitieron ' + omitidos + ' producto(s) del Catálogo con existencia cero y sin movimientos.</p>';
    var meta = 'Carga inicial: ' + esc(fecha(estado.loadedAt)) + '<br>Impreso: ' + esc(fecha(new Date())) + (quienImprime() ? '<br>Por: ' + esc(quienImprime()) : '');
    return documento(categoria ? 'Inventario por Categoría' : 'Inventario General', categoria ? 'Categoría: ' + categoria : 'Todas las categorías', meta, cuerpo);
  }

  /* ------------------------------------------------------------------ */
  /* Aguas: un bloque por actualización                                  */
  /* ------------------------------------------------------------------ */
  function salidasGarrafon(desdeMs) {
    var A = api();
    var historial = typeof getHistorial === 'function' ? getHistorial() : [];
    var lista = [];
    historial.forEach(function (h) {
      if (!h || h.cancelado || (typeof isManualHistorialEntry === 'function' && isManualHistorialEntry(h) && !(Array.isArray(h.partidas) && h.partidas.length))) return;
      var iso = A && A.parseDate ? A.parseDate(h) : null;
      var t = iso ? new Date(iso).getTime() : NaN;
      if (!Number.isFinite(t) || t <= desdeMs) return;
      (Array.isArray(h.partidas) ? h.partidas : []).forEach(function (p) {
        var d = norm(p.desc);
        if (d.indexOf('garrafon') < 0 || d.indexOf('vacio') >= 0 || d.indexOf('vacia') >= 0) return;
        var q = qty(p.cant);
        if (Number.isFinite(q) && q > 0) lista.push({ t: t, folio: String(h.folio || '—'), fecha: String(h.fecha || ''), carguese: String(h.cargueseA || 'SIN DEPARTAMENTO').trim() || 'SIN DEPARTAMENTO', entregado: String(h.entregadoA || ''), qty: q });
      });
    });
    return lista.sort(function (a, b) { return a.t - b.t; });
  }

  function agrupar(salidas) {
    var mapa = {};
    salidas.forEach(function (s) {
      var k = norm(s.carguese);
      if (!mapa[k]) mapa[k] = { nombre: s.carguese, total: 0, notas: 0 };
      mapa[k].total += s.qty; mapa[k].notas += 1;
    });
    return Object.keys(mapa).map(function (k) { return mapa[k]; }).sort(function (a, b) { return b.total - a.total || a.nombre.localeCompare(b.nombre, 'es'); });
  }

  /* Gráfica de barras horizontales en SVG: una sola serie (garrafones entregados), sin
     leyenda (el título la nombra), valor al final de cada barra, barras de 14px con el
     extremo redondeado y separación entre filas. */
  function grafica(grupos) {
    if (!grupos.length) return '<p class="muted">Sin entregas de garrafones en este periodo.</p>';
    var max = Math.max.apply(null, grupos.map(function (g) { return g.total; })) || 1;
    var W = 340, etiqueta = 120, valorAncho = 34, fila = 20, barra = 12;
    var largoMax = W - etiqueta - valorAncho - 6;
    var H = grupos.length * fila + 4;
    var partes = ['<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Garrafones entregados por departamento" style="max-width:' + W + 'px;font-family:Arial,sans-serif">'];
    partes.push('<line x1="' + etiqueta + '" y1="0" x2="' + etiqueta + '" y2="' + H + '" stroke="#cbd5e1" stroke-width="1"/>');
    grupos.forEach(function (g, i) {
      var y = i * fila + 4;
      var w = Math.max(2, g.total / max * largoMax);
      var r = Math.min(4, w / 2);
      var nombre = g.nombre.length > 22 ? g.nombre.slice(0, 21) + '…' : g.nombre;
      partes.push('<text x="' + (etiqueta - 6) + '" y="' + (y + barra - 2) + '" text-anchor="end" font-size="9" fill="#334155">' + esc(nombre) + '<title>' + esc(g.nombre) + '</title></text>');
      // Extremo de datos redondeado (4px) y base recta sobre el eje.
      partes.push('<path d="M' + etiqueta + ' ' + y + ' H' + (etiqueta + w - r) + ' Q' + (etiqueta + w) + ' ' + y + ' ' + (etiqueta + w) + ' ' + (y + r) + ' V' + (y + barra - r) + ' Q' + (etiqueta + w) + ' ' + (y + barra) + ' ' + (etiqueta + w - r) + ' ' + (y + barra) + ' H' + etiqueta + ' Z" fill="' + COLOR_BARRA + '"><title>' + esc(g.nombre) + ': ' + num(g.total) + '</title></path>');
      partes.push('<text x="' + (etiqueta + w + 4) + '" y="' + (y + barra - 2) + '" font-size="9" font-weight="700" fill="#1e293b">' + num(g.total) + '</text>');
    });
    partes.push('</svg>');
    return partes.join('');
  }

  function tablaGrupos(grupos, total) {
    if (!grupos.length) return '<p class="muted">Ningún departamento o parador pidió garrafones en este periodo.</p>';
    return '<table class="small"><thead><tr><th>Departamento / parador (Cárguese a)</th><th class="n">Notas</th><th class="n">Garrafones</th><th class="n">%</th></tr></thead><tbody>' +
      grupos.map(function (g) { return '<tr><td>' + esc(g.nombre) + '</td><td class="n">' + g.notas + '</td><td class="n"><strong>' + num(g.total) + '</strong></td><td class="n">' + (total ? Math.round(g.total / total * 100) : 0) + '%</td></tr>'; }).join('') +
      '<tr class="total"><td>Total</td><td class="n">' + grupos.reduce(function (s, g) { return s + g.notas; }, 0) + '</td><td class="n">' + num(total) + '</td><td class="n">100%</td></tr></tbody></table>';
  }

  function reporteAguas(conFolios) {
    var A = api();
    var st = A && A.getWater ? A.getWater() : null;
    if (!st || !st.loadedAt) throw new Error('Todavía no hay una carga inicial del Inventario de Aguas.');
    var ahora = new Date();
    var baseMs = new Date(st.loadedAt).getTime();
    var hitos = [{ at: st.loadedAt, tipo: st.previousArchive ? 'Conteo físico (nuevo ciclo)' : 'Carga inicial', clase: 'carga', full: Number(st.initialFull || 0), empty: Number(st.initialEmpty || 0), note: st.note || '' }];
    (st.movements || []).slice().sort(function (a, b) { return new Date(a.at) - new Date(b.at); }).forEach(function (m) {
      if (!Number.isFinite(new Date(m.at).getTime())) return;
      hitos.push({ at: m.at, tipo: m.type === 'in' ? 'Entrada de garrafones' : m.type === 'count' ? 'Conteo físico' : 'Actualización', clase: m.type, full: Number(m.full || 0), empty: Number(m.empty || 0), note: m.note || '' });
    });
    var salidas = salidasGarrafon(baseMs);
    var full = 0, empty = 0, bloques = '';
    var totalCiclo = 0;
    hitos.forEach(function (h, i) {
      var ini = new Date(h.at).getTime();
      var fin = i + 1 < hitos.length ? new Date(hitos[i + 1].at).getTime() : ahora.getTime();
      var esUltimo = i + 1 >= hitos.length;
      if (h.clase === 'carga' || h.clase === 'count') { full = h.full; empty = h.empty; }
      else if (h.clase === 'in') { full += h.full; empty += h.empty; }
      var fullIni = full, emptyIni = empty;
      var propias = salidas.filter(function (s) { return s.t >= ini && (esUltimo ? s.t <= fin : s.t < fin); });
      if (i === 0) propias = propias.filter(function (s) { return s.t > ini; });
      var entregados = propias.reduce(function (s, x) { return s + x.qty; }, 0);
      full -= entregados; empty += entregados;
      totalCiclo += entregados;
      var grupos = agrupar(propias);
      var detalle = h.clase === 'in' ? 'Ingresaron ' + num(h.full) + ' llenos' : 'Llenos ' + num(h.full) + ' · Vacíos ' + num(h.empty);
      bloques += '<section class="block">' +
        '<h2>Bloque ' + (i + 1) + ' · ' + esc(h.tipo) + '<span class="badge">' + esc(detalle) + '</span></h2>' +
        '<div class="rango">Del <strong>' + esc(fecha(h.at)) + '</strong> al <strong>' + esc(fecha(fin)) + '</strong>' + (esUltimo ? ' (fecha de impresión)' : ' (siguiente actualización)') + ' · ' + dias(h.at, fin) + (h.note ? ' · Nota: ' + esc(h.note) : '') + '</div>' +
        '<div class="stats">' +
        '<div class="stat"><span>Llenos al iniciar</span><strong>' + num(fullIni) + '</strong></div>' +
        '<div class="stat"><span>Vacíos al iniciar</span><strong>' + num(emptyIni) + '</strong></div>' +
        '<div class="stat"><span>Entregados en el bloque</span><strong>' + num(entregados) + '</strong></div>' +
        '<div class="stat"><span>Llenos al ' + (esUltimo ? 'imprimir' : 'cerrar') + '</span><strong>' + num(full) + '</strong></div>' +
        '<div class="stat"><span>Total garrafones</span><strong>' + num(full + empty) + '</strong></div></div>' +
        '<div class="grid2"><div>' + tablaGrupos(grupos, entregados) + '</div><div><div class="small" style="font-weight:700;margin-bottom:4px">Garrafones entregados por departamento / parador</div>' + grafica(grupos) + '</div></div>' +
        (conFolios && propias.length ? '<table class="small"><thead><tr><th>Folio</th><th>Fecha</th><th>Cárguese a</th><th>Entregado a</th><th class="n">Garrafones</th></tr></thead><tbody>' + propias.map(function (s) { return '<tr><td>' + esc(s.folio) + '</td><td>' + esc(s.fecha) + '</td><td>' + esc(s.carguese) + '</td><td>' + esc(s.entregado) + '</td><td class="n">' + num(s.qty) + '</td></tr>'; }).join('') + '</tbody></table>' : '') +
        '</section>';
    });
    // Comprobación con el cálculo del propio sistema.
    var sistema = A.calculateWater ? A.calculateWater() : null;
    var gruposCiclo = agrupar(salidas.filter(function (s) { return s.t <= ahora.getTime(); }));
    var resumen = '<section class="block"><h2>Resumen del periodo completo</h2>' +
      '<div class="rango">Del <strong>' + esc(fecha(st.loadedAt)) + '</strong> al <strong>' + esc(fecha(ahora)) + '</strong> (fecha de impresión) · ' + dias(st.loadedAt, ahora) + ' · ' + hitos.length + ' actualización(es)</div>' +
      '<div class="stats"><div class="stat"><span>Garrafones entregados</span><strong>' + num(totalCiclo) + '</strong></div>' +
      '<div class="stat"><span>Llenos actuales</span><strong>' + num(sistema ? sistema.full : full) + '</strong></div>' +
      '<div class="stat"><span>Vacíos actuales</span><strong>' + num(sistema ? sistema.empty : empty) + '</strong></div>' +
      '<div class="stat"><span>Total actual</span><strong>' + num(sistema ? sistema.total : full + empty) + '</strong></div></div>' +
      '<div class="grid2"><div>' + tablaGrupos(gruposCiclo, totalCiclo) + '</div><div><div class="small" style="font-weight:700;margin-bottom:4px">Total del periodo por departamento / parador</div>' + grafica(gruposCiclo) + '</div></div>' +
      (st.previousArchive && st.previousArchive.fileName ? '<p class="small muted">Ciclo anterior archivado en BASE_DATOS/ARCHIVO_INVENTARIOS_AGUAS/' + esc(st.previousArchive.fileName) + ' (cerrado el ' + esc(fecha(st.previousArchive.archivedAt)) + ').</p>' : '') +
      '</section>';
    var meta = 'Impreso: ' + esc(fecha(ahora)) + (quienImprime() ? '<br>Por: ' + esc(quienImprime()) : '');
    return documento('Inventario de Aguas', 'Entregas de garrafones por departamento / parador, un bloque por actualización', meta, bloques + resumen);
  }

  /* Exponer para pruebas o para imprimir desde otros botones. */
  window.SistemaAlmacenImpresionInventarios = {
    abrir: abrirOpciones,
    generar: function (tipo, opcion, soloConMovimiento) { return tipo === 'aguas' ? reporteAguas(!!opcion) : reporteGeneral(tipo === 'categoria' ? opcion : '', !!soloConMovimiento); }
  };

  function iniciar() { asegurarBoton(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
  // Si la sección se reconstruye, se vuelve a colocar el botón.
  var orig = window.switchDbSection;
  if (typeof orig === 'function') window.switchDbSection = function (section) { var r = orig.apply(this, arguments); if (section === 'inventarios') setTimeout(asegurarBoton, 0); return r; };
})();
