/*
 * Sistema Almacén · v1.9 · Historial de ENTRADAS (Notas de Entrada ING-)
 * ------------------------------------------------------------------
 * - El Historial se divide en dos segmentos: "Salidas" (el historial de siempre, sin
 *   cambios) y "Entradas" (nuevo).
 * - Nueva nota de entrada: se carga el PDF (factura/remisión), el lector + OCR detecta
 *   proveedor, fecha, folio del documento y los productos; cada producto se compara con
 *   el Catálogo (los parecidos se proponen o se asignan solos). Todo es editable:
 *   texto, cantidades, unidad, "cómo entra", y se pueden añadir partidas con el
 *   autorrellenado del Catálogo.
 * - Al guardar recibe un folio ING-0001, ING-0002…:
 *     ENTRADAS_ALMACEN/ING-0001 - <nombre del pdf>.pdf   (copia del PDF)
 *     ENTRADAS_ALMACEN/ING-0001.html                     (nota de entrada imprimible)
 *     BASE_DATOS/ENTRADAS/entradas.json                   (base de datos ENTRADAS)
 * - Solo es registro de ingreso: NO modifica el inventario.
 * - La nota imita el diseño de la Nota de Salida (incluido el diseño que publique ADMIN),
 *   sin firmas.
 */
(function () {
  'use strict';

  var CARPETA_PDF = 'ENTRADAS_ALMACEN';
  var CARPETA_BD = 'ENTRADAS';
  var ARCHIVO_BD = 'entradas.json';
  var LOCAL_KEY = 'SistemaAlmacen_Entradas_v1';
  var TIPOS = ['Compra con factura', 'Remisión', 'Reposición', 'Devolución', 'Donación', 'Transferencia', 'Otro'];
  var AUTO = 0.6;

  var segmento = 'salidas';
  var bd = null;
  var ed = null;           // estado del editor
  var filaSeq = 0;
  var urlsTemporales = [];

  /* ================================================================ */
  /* Utilidades                                                        */
  /* ================================================================ */
  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function norm(v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  function num(v) {
    if (typeof v === 'number') return v;
    var t = String(v == null ? '' : v).trim().replace(/\s/g, '');
    if (!t) return NaN;
    if (t.indexOf(',') >= 0 && t.indexOf('.') >= 0) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    else if (t.indexOf(',') >= 0) t = /,\d{3}$/.test(t) ? t.replace(',', '') : t.replace(',', '.');
    var n = Number(t); return isFinite(n) ? n : NaN;
  }
  function fmt(n) { n = Number(n || 0); return isFinite(n) ? new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 }).format(n) : '0'; }
  function fechaHora(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? '—' : d.toLocaleString('es-MX'); }
  function fechaDoc(ymd) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : (ymd || '—'); }
  function hoyYmd() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function cuenta() { try { return currentSessionAccount || null; } catch (e) { return null; } }
  function rol() { var c = cuenta(); return c ? String(c.role || '').trim().toUpperCase() : ''; }
  function usuario() { var c = cuenta(); return c ? String(c.fullName || c.username || 'Usuario') : 'Usuario'; }
  // Crear/editar notas de entrada: solo ADMIN y ALMACEN. El resto solo consulta lo ya cargado.
  function puedeEditar() { return ['ADMIN', 'ALMACEN'].indexOf(rol()) >= 0; }
  function catalogo() { try { var c = typeof getCatalog === 'function' ? getCatalog() : []; return Array.isArray(c) ? c : []; } catch (e) { return []; } }
  function lector() { return window.SistemaAlmacenLectorFacturas; }
  function folioNum(f) { var m = /ING-(\d+)/i.exec(String(f || '')); return m ? Number(m[1]) : 0; }
  function folioTexto(n) { return 'ING-' + String(n).padStart(4, '0'); }
  function nombreSeguro(n) { return String(n || 'documento.pdf').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'documento.pdf'; }
  function auditar(etiqueta, detalle) { try { if (typeof window.auditRecord === 'function') window.auditRecord('basedatos', etiqueta, detalle || ''); } catch (e) { /* noop */ } }
  function urlTemporal(blob) { var u = URL.createObjectURL(blob); urlsTemporales.push(u); return u; }
  function liberarUrls() { urlsTemporales.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) { /* noop */ } }); urlsTemporales = []; }

  /* ================================================================ */
  /* Almacenamiento                                                    */
  /* ================================================================ */
  function raiz() { return (typeof salidasDirHandle !== 'undefined' && salidasDirHandle) ? salidasDirHandle : null; }
  async function dirBD(crear) { var r = raiz(); if (!r) return null; var b = await r.getDirectoryHandle('BASE_DATOS', { create: !!crear }); return b.getDirectoryHandle(CARPETA_BD, { create: !!crear }); }
  async function dirPdf(crear) { var r = raiz(); if (!r) return null; return r.getDirectoryHandle(CARPETA_PDF, { create: !!crear }); }
  function vacia() { return { schemaVersion: 1, folioSiguiente: 1, entradas: [], config: { sumarInventario: { activo: false } }, updatedAt: '' }; }
  function cfgInv(s) { s.config = s.config || {}; s.config.sumarInventario = s.config.sumarInventario || { activo: false }; return s.config.sumarInventario; }

  async function cargar() {
    var disco = null;
    try { var d = await dirBD(false); if (d) { var h = await d.getFileHandle(ARCHIVO_BD); disco = JSON.parse(await (await h.getFile()).text()); } }
    catch (e) { if (e && e.name !== 'NotFoundError') console.warn('Entradas: no se pudo leer', e); }
    var local = null; try { local = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null'); } catch (e) { local = null; }
    var s = disco || (raiz() ? null : local) || vacia();
    if (!Array.isArray(s.entradas)) s.entradas = [];
    bd = s;
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(s)); } catch (e) { /* noop (puede ser grande) */ }
    return s;
  }
  async function guardarBD(s) {
    s.updatedAt = new Date().toISOString();
    var d = await dirBD(true);
    if (!d) throw new Error('No hay carpeta enlazada: abre el sistema con el acceso directo "Sistema Almacén".');
    var h = await d.getFileHandle(ARCHIVO_BD, { create: true });
    var w = await h.createWritable(); await w.write(JSON.stringify(s, null, 2)); await w.close();
    bd = s;
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(s)); } catch (e) { /* noop */ }
  }
  async function escribir(dir, nombre, datos) { var h = await dir.getFileHandle(nombre, { create: true }); var w = await h.createWritable(); await w.write(datos); await w.close(); }
  async function leerPdfGuardado(ruta) {
    var d = await dirPdf(false); if (!d) throw new Error('No hay carpeta enlazada.');
    var h = await d.getFileHandle(ruta); return h.getFile();
  }

  /* ================================================================ */
  /* Segmentos del Historial                                           */
  /* ================================================================ */
  var CLS_SEG_ON = 'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-extrabold shadow bg-amber-600 text-white';
  var CLS_SEG_OFF = 'flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-bold bg-white text-slate-700 border border-slate-200 hover:bg-amber-50';

  function asegurarSegmentos() {
    var sec = $('dbSectionHistorial');
    if (!sec || $('histSegmentos')) return;
    var salidas = document.createElement('div');
    salidas.id = 'histSegSalidas';
    salidas.className = 'space-y-4';
    while (sec.firstChild) salidas.appendChild(sec.firstChild);
    var barra = document.createElement('div');
    barra.id = 'histSegmentos';
    barra.className = 'flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2';
    barra.innerHTML = '<button type="button" id="histSegBtnSalidas" class="' + CLS_SEG_ON + '"><i class="fas fa-file-export"></i> Salidas</button>' +
      '<button type="button" id="histSegBtnEntradas" class="' + CLS_SEG_OFF + '"><i class="fas fa-file-import"></i> Entradas</button>' +
      '<span class="ml-auto text-[11px] text-slate-500" id="histSegAyuda">Notas de salida del almacén.</span>';
    var entradas = document.createElement('div');
    entradas.id = 'histSegEntradas';
    entradas.className = 'space-y-4 hidden';
    entradas.innerHTML =
      '<div class="flex flex-wrap items-center gap-2 rounded-xl border border-teal-100 bg-teal-50 p-4">' +
      '<div class="relative min-w-[220px] flex-1"><i class="fas fa-search pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400"></i>' +
      '<input id="entBuscar" type="search" autocomplete="off" placeholder="Buscar por proveedor, producto o folio (ING- o factura)" class="w-full rounded-lg border border-teal-300 bg-white py-2 pl-8 pr-3 text-sm"></div>' +
      '<span class="text-xs font-bold text-teal-900">Ordenar por:</span>' +
      '<select id="entOrden" class="rounded border border-teal-300 bg-white px-2 py-1 text-xs"><option value="ingreso">Fecha de ingreso</option><option value="documento">Fecha del documento</option><option value="folio">Folio</option></select>' +
      '<select id="entSentido" class="rounded border border-teal-300 bg-white px-2 py-1 text-xs"><option value="desc">Descendente</option><option value="asc">Ascendente</option></select>' +
      '<button type="button" id="entNueva" class="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white shadow"><i class="fas fa-plus mr-1"></i>Nueva nota de entrada</button></div>' +
      '<div id="entInvBarra" class="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2">' +
      '<button type="button" id="entInvSwitch" role="switch" aria-checked="false" class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full bg-slate-300 transition" title="Sumar al inventario las nuevas notas de entrada"><span class="inline-block h-5 w-5 translate-x-0.5 rounded-full bg-white shadow transition"></span></button>' +
      '<div class="min-w-0 flex-1"><p class="text-xs font-extrabold text-slate-800">Sumar automáticamente al inventario las notas de entrada</p><p id="entInvTexto" class="text-[11px] text-slate-500">Desactivado.</p></div></div>' +
      '<p id="entEstado" class="text-[11px] text-slate-500" aria-live="polite"></p>' +
      '<div class="overflow-x-auto rounded-xl border border-slate-200"><table class="w-full border-collapse text-left"><thead><tr class="border-b border-slate-200 bg-slate-100 text-xs uppercase tracking-wider text-slate-600">' +
      '<th class="w-24 p-3 text-center">Folio</th><th class="w-40 p-3">Ingreso</th><th class="p-3">Proveedor</th><th class="w-28 p-3">Fecha doc.</th><th class="w-28 p-3">Factura / Remisión</th><th class="w-36 p-3">Cómo entra</th><th class="w-20 p-3 text-center">Partidas</th><th class="w-44 p-3 text-center">Acciones</th>' +
      '</tr></thead><tbody id="entTbody" class="divide-y divide-slate-200 text-sm"></tbody></table></div>';
    sec.appendChild(barra);
    sec.appendChild(salidas);
    sec.appendChild(entradas);
    $('histSegBtnSalidas').onclick = function () { cambiarSegmento('salidas'); };
    $('histSegBtnEntradas').onclick = function () { cambiarSegmento('entradas'); };
    $('entBuscar').addEventListener('input', pintarLista);
    $('entOrden').onchange = pintarLista;
    $('entSentido').onchange = pintarLista;
    $('entNueva').onclick = function () { abrirEditor(null); };
    $('entInvSwitch').onclick = alternarSumaInventario;
  }

  function cambiarSegmento(seg) {
    asegurarSegmentos();
    segmento = seg;
    var ent = seg === 'entradas';
    $('histSegSalidas').classList.toggle('hidden', ent);
    $('histSegEntradas').classList.toggle('hidden', !ent);
    $('histSegBtnSalidas').className = ent ? CLS_SEG_OFF : CLS_SEG_ON;
    $('histSegBtnEntradas').className = ent ? CLS_SEG_ON.replace('bg-amber-600', 'bg-teal-700') : CLS_SEG_OFF;
    $('histSegAyuda').textContent = ent ? 'Notas de entrada (registro de ingreso; no modifican el inventario).' : 'Notas de salida del almacén.';
    var acciones = $('dbActionButtonsContainer');
    if (acciones) acciones.style.display = ent ? 'none' : '';
    $('entNueva').classList.toggle('hidden', !puedeEditar());
    var soloVer = $('entSoloVer');
    if (!soloVer) { soloVer = document.createElement('span'); soloVer.id = 'entSoloVer'; soloVer.className = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] font-bold text-slate-500'; soloVer.innerHTML = '<i class="fas fa-eye mr-1"></i>Solo consulta: cargan notas de entrada ADMIN y ALMACEN'; $('entNueva').parentNode.appendChild(soloVer); }
    soloVer.classList.toggle('hidden', puedeEditar());
    if (ent) refrescar();
  }

  async function refrescar() {
    $('entEstado').textContent = 'Cargando notas de entrada…';
    try { await cargar(); pintarLista(); }
    catch (e) { $('entEstado').textContent = 'No se pudieron cargar las entradas: ' + (e.message || e); }
  }

  function textoBusqueda(e) {
    return norm([e.folio, e.proveedor, e.rfc, e.folioDocumento, e.tipo, e.observaciones].concat((e.partidas || []).map(function (p) { return p.desc + ' ' + p.code; })).join(' | '));
  }
  function pintarLista() {
    var tb = $('entTbody'); if (!tb || !bd) return;
    pintarInterruptor();
    var q = norm($('entBuscar').value);
    var orden = $('entOrden').value, sentido = $('entSentido').value === 'asc' ? 1 : -1;
    var lista = bd.entradas.filter(function (e) { return !q || q.split(' ').every(function (t) { return textoBusqueda(e).indexOf(t) >= 0; }); });
    lista.sort(function (a, b) {
      var r;
      if (orden === 'folio') r = folioNum(a.folio) - folioNum(b.folio);
      else if (orden === 'documento') r = String(a.fechaDocumento || '').localeCompare(String(b.fechaDocumento || '')) || folioNum(a.folio) - folioNum(b.folio);
      else r = String(a.creadaEn || '').localeCompare(String(b.creadaEn || '')) || folioNum(a.folio) - folioNum(b.folio);
      return r * sentido;
    });
    $('entEstado').textContent = bd.entradas.length ? (lista.length + ' de ' + bd.entradas.length + ' nota(s) de entrada' + (q ? ' coinciden con la búsqueda.' : '.') + ' PDF en ' + CARPETA_PDF + ', base de datos en BASE_DATOS/' + CARPETA_BD + '.') : '';
    if (!lista.length) {
      tb.innerHTML = '<tr><td colspan="8" class="p-8 text-center text-sm text-slate-500">' + (bd.entradas.length ? 'Ninguna nota de entrada coincide con la búsqueda.' : 'Todavía no hay notas de entrada. ' + (puedeEditar() ? 'Usa "Nueva nota de entrada" para cargar el PDF de una factura o remisión.' : '')) + '</td></tr>';
      return;
    }
    tb.innerHTML = lista.map(function (e) {
      var hit = q ? (e.partidas || []).filter(function (p) { return q.split(' ').every(function (t) { return norm(p.desc + ' ' + p.code).indexOf(t) >= 0; }); }).slice(0, 2).map(function (p) { return '<div class="text-[10px] text-teal-700"><i class="fas fa-box mr-1"></i>' + esc(p.desc) + ' · ' + fmt(p.cant) + ' ' + esc(p.unit || '') + '</div>'; }).join('') : '';
      var inv = e.inventario || {};
      var insignia = inv.estado === 'sumada' ? '<div class="mt-1 text-[9px] font-bold text-emerald-700" title="Sumada al inventario el ' + esc(fechaHora(inv.en)) + '">✓ En inventario</div>'
        : inv.estado === 'error' ? '<div class="mt-1 text-[9px] font-bold text-rose-700" title="' + esc(inv.mensaje || '') + '">⚠ No se sumó</div>' : '';
      return '<tr class="hover:bg-teal-50/40"><td class="p-3 text-center font-black text-teal-800">' + esc(e.folio) + insignia + '</td><td class="p-3 text-xs">' + esc(fechaHora(e.creadaEn)) + '</td>' +
        '<td class="p-3"><div class="font-semibold">' + esc(e.proveedor || '—') + '</div>' + (e.rfc ? '<div class="text-[10px] text-slate-400">' + esc(e.rfc) + '</div>' : '') + hit + '</td>' +
        '<td class="p-3 text-xs">' + esc(fechaDoc(e.fechaDocumento)) + '</td><td class="p-3 text-xs">' + esc(e.folioDocumento || '—') + '</td><td class="p-3 text-xs">' + esc(e.tipo || '—') + '</td>' +
        '<td class="p-3 text-center">' + (e.partidas || []).length + '</td>' +
        '<td class="whitespace-nowrap p-3 text-center"><button type="button" data-ver="' + esc(e.id) + '" class="rounded bg-teal-700 px-2 py-1 text-[11px] font-bold text-white"><i class="fas fa-eye"></i> Ver</button> ' +
        '<button type="button" data-pdf="' + esc(e.id) + '" class="rounded bg-rose-600 px-2 py-1 text-[11px] font-bold text-white"' + (e.pdf ? '' : ' disabled') + '><i class="fas fa-file-pdf"></i> PDF</button> ' +
        '<button type="button" data-imp="' + esc(e.id) + '" class="rounded bg-slate-700 px-2 py-1 text-[11px] font-bold text-white"><i class="fas fa-print"></i></button></td></tr>';
    }).join('');
    tb.querySelectorAll('[data-ver]').forEach(function (b) { b.onclick = function () { verDetalle(b.getAttribute('data-ver')); }; });
    tb.querySelectorAll('[data-pdf]').forEach(function (b) { b.onclick = function () { abrirPdf(b.getAttribute('data-pdf')); }; });
    tb.querySelectorAll('[data-imp]').forEach(function (b) { b.onclick = function () { var e = buscar(b.getAttribute('data-imp')); if (e) imprimir(notaHtml(e)); }; });
  }
  function buscar(id) { return (bd && bd.entradas || []).filter(function (e) { return e.id === id; })[0] || null; }

  /* ================================================================ */
  /* Nota de entrada (HTML que imita la Nota de Salida, sin firmas)    */
  /* ================================================================ */
  function diseno() { try { return typeof noteDesignConfig !== 'undefined' && typeof normalizeNoteDesignConfig === 'function' ? normalizeNoteDesignConfig(noteDesignConfig) : null; } catch (e) { return null; } }
  function notaHtml(e) {
    var c = diseno();
    var extra = '';
    try { if (c && typeof noteDesignExportCss === 'function') extra = noteDesignExportCss(c); } catch (err) { extra = ''; }
    var titulo = c && c.title ? String(c.title).replace(/SALIDA/g, 'ENTRADA').replace(/Salida/g, 'Entrada') : 'NOTA DE ENTRADA ALMACÉN DE REFACCIONES';
    if (!/ENTRADA/i.test(titulo)) titulo = 'NOTA DE ENTRADA ALMACÉN DE REFACCIONES';
    var th = function (k, d) { return esc((c && c[k]) || d); };
    var filas = (e.partidas || []).map(function (p, i) {
      return '<tr><td style="text-align:center">' + (i + 1) + '</td><td>' + esc(p.cat || '—') + '</td><td style="text-align:center;font-weight:bold">' + esc(fmt(p.cant)) + '</td><td style="text-align:center">' + esc(p.unit || '') + '</td><td>' + esc(p.desc) + '</td><td style="text-align:center;font-family:monospace">' + esc(p.code || '—') + '</td></tr>';
    }).join('');
    var total = (e.partidas || []).reduce(function (s, p) { return s + (Number(p.cant) || 0); }, 0);
    return '<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Nota de Entrada - ' + esc(e.folio) + '</title><style>' +
      '*{box-sizing:border-box}body{font-family:Inter,Arial,Helvetica,sans-serif;background:#f8fafc;margin:0;padding:20px;color:#1e293b}' +
      '.page-container{max-width:800px;margin:0 auto;background:white;border:2px solid #0f172a;padding:24px}' +
      '.header{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:2px solid #0f172a;padding-bottom:12px;margin-bottom:16px}' +
      '.header h2{margin:0;font-size:20px;font-weight:800;text-transform:uppercase}' +
      '.folio-box{padding:8px 12px;border:1px solid #1e293b;background:#f1f5f9;font-weight:800;white-space:nowrap;font-family:monospace;font-size:15px}' +
      '.info-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;padding:12px;background:#f8fafc;margin-bottom:16px;font-size:12px}' +
      '.info-grid div strong{display:block;font-size:10px;text-transform:uppercase;letter-spacing:.04em;margin-bottom:2px}' +
      'table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #1e293b;padding:8px}th{background:#e2e8f0;text-transform:uppercase;font-size:11px}' +
      '.pie{margin-top:14px;display:flex;justify-content:space-between;font-size:10px;color:#64748b}' +
      '@media print{@page{size:letter portrait;margin:.4in}body{background:white;padding:0}.page-container{border:none}}' +
      extra +
      '.info-grid div:last-child{grid-column:auto}.info-grid div.ancho{grid-column:1 / -1}' +
      '</style></head><body><div class="page-container">' +
      '<div class="header"><h2>' + esc(titulo) + '</h2><div class="folio-box">' + th('folioLabel', 'FOLIO:') + ' ' + esc(e.folio) + '</div></div>' +
      '<div class="info-grid"><div><strong>Proveedor:</strong>' + esc(e.proveedor || '—') + (e.rfc ? '<br><span style="font-size:10px;color:#64748b">RFC ' + esc(e.rfc) + '</span>' : '') + '</div>' +
      '<div><strong>Fecha:</strong>' + esc(fechaDoc(e.fechaDocumento)) + '</div>' +
      '<div><strong>Factura / Remisión:</strong>' + esc(e.folioDocumento || '—') + '</div>' +
      '<div><strong>Cómo entra:</strong>' + esc(e.tipo || '—') + '</div>' +
      '<div><strong>Ingreso al sistema:</strong>' + esc(fechaHora(e.creadaEn)) + '</div>' +
      '<div><strong>Registró:</strong>' + esc(e.usuario || '—') + '</div>' +
      (e.observaciones ? '<div class="ancho"><strong>Observaciones:</strong>' + esc(e.observaciones) + '</div>' : '') +
      (e.observacionSalidas ? '<div class="ancho"><strong>Observación:</strong>' + esc(e.observacionSalidas) + '</div>' : '') + '</div>' +
      '<table><thead><tr><th style="width:56px">' + th('tablePartida', 'Partida') + '</th><th>' + th('tableCategory', 'Categoría') + '</th><th style="width:80px">' + th('tableQuantity', 'Cantidad') + '</th><th style="width:70px">' + th('tableUnit', 'Unidad') + '</th><th>' + th('tableDescriptionCopy', 'Descripción de Producto') + '</th><th style="width:90px">' + th('tableCode', 'Código') + '</th></tr></thead><tbody>' + filas + '</tbody></table>' +
      '<div class="pie"><span>' + (e.partidas || []).length + ' partida(s) · ' + fmt(total) + ' unidad(es)</span><span>' + (e.pdf ? 'Documento: ' + esc(e.pdf.archivo) : '') + '</span></div>' +
      '</div></body></html>';
  }

  function imprimir(html) {
    var v = $('entPrintFrame'); if (v) v.remove();
    var f = document.createElement('iframe');
    f.id = 'entPrintFrame'; f.setAttribute('aria-hidden', 'true');
    f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(f);
    f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
    setTimeout(function () { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { alert('No se pudo imprimir: ' + (e.message || e)); } }, 350);
    try { if (typeof window.auditRecord === 'function') window.auditRecord('impresion', 'Imprimió nota de entrada', ''); } catch (e) { /* noop */ }
  }

  async function abrirPdf(id) {
    var e = buscar(id); if (!e || !e.pdf) return;
    var win = window.open('', '_blank');
    try {
      var f = await leerPdfGuardado(e.pdf.archivo);
      var url = URL.createObjectURL(new Blob([await f.arrayBuffer()], { type: 'application/pdf' }));
      if (win) win.location.href = url; else window.open(url, '_blank');
    } catch (err) { if (win) win.close(); alert('No se pudo abrir el PDF: ' + (err.message || err)); }
  }

  /* ================================================================ */
  /* Modal genérico                                                    */
  /* ================================================================ */
  function modal(id, titulo, cuerpo, pie, ancho) {
    var m = $(id);
    if (!m) {
      m = document.createElement('div'); m.id = id;
      m.className = 'no-print fixed inset-0 z-[135] hidden items-center justify-center bg-slate-950/70 p-2 sm:p-3 backdrop-blur-sm';
      m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
      document.body.appendChild(m);
    }
    m.innerHTML = '<div class="flex h-[96vh] w-full ' + (ancho || 'max-w-[1500px]') + ' flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex items-center justify-between gap-3 bg-teal-900 px-5 py-3 text-white"><div><p class="text-[10px] font-black uppercase tracking-[.2em] text-teal-200">Historial · Entradas</p><h3 class="text-base font-extrabold">' + titulo + '</h3></div>' +
      '<button type="button" data-ent-cerrar class="rounded-lg bg-white/10 px-3 py-1 text-sm font-bold hover:bg-white/20" aria-label="Cerrar">✕</button></div>' +
      '<div id="' + id + 'Cuerpo" class="min-h-0 flex-1 overflow-auto">' + cuerpo + '</div>' +
      '<div id="' + id + 'Pie" class="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">' + (pie || '') + '</div></div>';
    m.querySelector('[data-ent-cerrar]').onclick = function () { cerrar(id); };
    m.classList.remove('hidden'); m.classList.add('flex');
    return m;
  }
  function cerrar(id) { var m = $(id); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } if (id === 'entEditorModal') { ed = null; } liberarUrls(); }

  /* ================================================================ */
  /* Editor: paso 1 (PDF) y lectura                                    */
  /* ================================================================ */
  function abrirEditor(entradaExistente) {
    if (!puedeEditar()) { alert('Solo ADMIN y ALMACEN pueden crear o editar notas de entrada.'); return; }
    if (!raiz()) { alert('Las notas de entrada necesitan la carpeta enlazada: abre el sistema con el acceso directo "Sistema Almacén".'); return; }
    if (entradaExistente) { iniciarEdicion(entradaExistente); return; }
    var m = modal('entEditorModal', 'Nueva nota de entrada',
      '<div class="mx-auto max-w-2xl space-y-4 p-6">' +
      '<label id="entZona" class="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-teal-300 bg-white p-10 text-center hover:bg-teal-50">' +
      '<i class="fas fa-file-pdf text-5xl text-rose-600"></i><span class="text-base font-extrabold text-slate-800">Selecciona o arrastra el PDF de la factura o remisión</span>' +
      '<span class="text-xs text-slate-500">Se detectan proveedor, fecha, folio y productos (texto del PDF u OCR si está escaneado). El selector abre en Descargas.</span>' +
      '<input id="entPdfInput" type="file" accept="application/pdf,.pdf" class="hidden"></label>' +
      '<label class="flex items-center gap-2 text-xs text-slate-600"><input id="entForzarOcr" type="checkbox"> Forzar OCR (PDF escaneado o texto incompleto)</label>' +
      '<p class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600">La nota de entrada es solo un <strong>registro de ingreso</strong>: no modifica el inventario. El PDF se copia a <strong>' + CARPETA_PDF + '</strong> con el folio ING asignado.</p></div>',
      '<button type="button" data-ent-cancelar class="rounded-lg bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700">Cancelar</button>', 'max-w-3xl');
    m.querySelector('[data-ent-cancelar]').onclick = function () { cerrar('entEditorModal'); };
    m.firstElementChild.classList.remove('h-[96vh]');
    var alElegir = function (fs) { leerYEditar(fs[0], $('entForzarOcr') && $('entForzarOcr').checked); };
    if (window.SistemaAlmacenPdf) window.SistemaAlmacenPdf.conectar($('entZona'), $('entPdfInput'), alElegir, { multiple: false });
    else $('entPdfInput').onchange = function (e) { if (e.target.files[0]) alElegir([e.target.files[0]]); };
  }

  function progresoUI(texto) {
    var c = $('entEditorModalCuerpo');
    if (!c) return;
    var p = $('entProgreso');
    if (!p) { c.innerHTML = '<div class="flex flex-col items-center justify-center gap-3 py-16 text-slate-600"><i class="fas fa-spinner fa-spin text-4xl text-teal-600"></i><p id="entProgreso" class="text-sm font-bold"></p></div>'; p = $('entProgreso'); $('entEditorModalPie').innerHTML = ''; }
    p.textContent = texto;
  }

  function detectarFechaFolio(paginas) {
    var L = lector(), lineas = [];
    paginas.slice(0, 2).forEach(function (pg) { (pg.lineas || (L && L._lineas ? L._lineas(pg.palabras) : [])).forEach(function (l) { lineas.push(String(l.texto || '')); }); });
    var meses = { ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12 };
    function aYmd(d, m, a) { d = Number(d); m = Number(m); a = Number(a); if (a < 100) a += 2000; if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12 && a >= 2000 && a <= 2100)) return ''; return a + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'); }
    function fechaDe(t) {
      var m = /\b(20\d{2})-(\d{2})-(\d{2})(?:T|\b)/.exec(t); if (m) return aYmd(m[3], m[2], m[1]);
      m = /\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](20\d{2}|\d{2})\b/.exec(t); if (m) return aYmd(m[1], m[2], m[3]);
      m = /\b(\d{1,2})\s*(?:de\s+|[\/\-.]\s*)?([a-záéíóú]{3,10})\.?\s*(?:de(?:l)?\s+|[\/\-.]\s*)?(20\d{2})\b/i.exec(t);
      if (m) { var k = norm(m[2]).slice(0, 3); if (meses[k]) return aYmd(m[1], meses[k], m[3]); }
      return '';
    }
    var fecha = '';
    lineas.some(function (t) { if (/fecha/i.test(t) && !/vencim|pago|timbrad|certific/i.test(t)) { fecha = fechaDe(t); } return !!fecha; });
    if (!fecha) lineas.some(function (t) { fecha = fechaDe(t); return !!fecha; });
    var folio = '', serie = '';
    lineas.forEach(function (t) {
      if (!folio && /folio/i.test(t)) {
        // "Folio fiscal" (UUID) no es el folio de la factura: se ignora aunque esté en la misma línea.
        var re = /folio(?!\s*fiscal)(?:\s+(?:interno|factura|de\s+factura|no\.?))?\s*[:#.\-]?\s*([A-Z0-9][A-Z0-9\-]{0,19})/gi, m;
        while (!folio && (m = re.exec(t))) { if (/\d/.test(m[1]) && !/^[0-9A-F]{8}-[0-9A-F]{4}/i.test(m[1])) folio = m[1].toUpperCase(); }
      }
      if (!serie) { var s = /\bserie\s*[:#.\-]?\s*([A-Z]{1,6}\d{0,4})\b/i.exec(t); if (s) serie = s[1].toUpperCase(); }
      if (!folio) { var r = /\b(?:remisi[oó]n|factura)\s*(?:no\.?|n[uú]m(?:ero)?\.?|#)\s*[:.\-]?\s*([A-Z0-9][A-Z0-9\-]{0,19})/i.exec(t); if (r && /\d/.test(r[1])) folio = r[1].toUpperCase(); }
    });
    return { fecha: fecha, folio: folio ? (serie && folio.indexOf(serie) !== 0 ? serie + '-' + folio : folio) : '' };
  }

  function sugerenciasDe(texto) {
    var L = lector(); if (!L || !L._coincidencias || !String(texto || '').trim()) return [];
    var cat = catalogo(), porCodigo = {}, porDesc = {};
    cat.forEach(function (p) { if (p.code) porCodigo[norm(p.code)] = p; var k = norm(p.desc) + '|' + norm(p.cat); if (!porDesc[k]) porDesc[k] = p; });
    var vistos = {};
    return (L._coincidencias(texto) || []).map(function (r) {
      var it = r.item || {};
      var p = (it.code && porCodigo[norm(it.code)]) || porDesc[norm(it.desc) + '|' + norm(it.cat)];
      return p ? { p: p, score: r.score } : null;
    }).filter(function (x) { if (!x) return false; var k = norm(x.p.code || x.p.desc); if (vistos[k]) return false; vistos[k] = true; return true; }).slice(0, 3);
  }

  async function leerYEditar(file, forzarOcr) {
    var L = lector();
    if (!L || !L._leerPdf) { alert('El lector de PDF no está disponible.'); return; }
    progresoUI('Preparando lector…');
    try {
      if (L._reiniciarIndice) L._reiniciarIndice();
      await new Promise(function (r) { setTimeout(r, 30); });
      var r = await L._leerPdf(file, { forzarOcr: !!forzarOcr }, progresoUI);
      progresoUI('Analizando productos y comparando con el Catálogo…');
      await new Promise(function (res) { setTimeout(res, 20); });
      var arts = L._extraer(r.paginas) || [];
      var prov = null; try { prov = L._proveedor(r.paginas); } catch (e) { prov = null; }
      var ff = detectarFechaFolio(r.paginas);
      var cat = catalogo(), porCodigo = {};
      cat.forEach(function (p) { if (p.code) porCodigo[norm(p.code)] = p; });
      var filas = arts.map(function (a) {
        var texto = String(a.desc || '').trim();
        var sug = sugerenciasDe(texto);
        var p = a.codigo && porCodigo[norm(a.codigo)] ? porCodigo[norm(a.codigo)] : (sug[0] && sug[0].score >= AUTO ? sug[0].p : null);
        var q = num(a.cant);
        return nuevaFila({
          desc: p ? p.desc : texto, code: p ? p.code : '', cat: p ? p.cat : '', unit: p ? (p.unit || a.unidad || '') : (a.unidad || ''),
          cant: isFinite(q) ? q : '', ocr: texto, score: p && sug[0] ? sug[0].score : 0, sugerencias: sug.map(function (s) { return { desc: s.p.desc, code: s.p.code, cat: s.p.cat, unit: s.p.unit, score: s.score }; })
        });
      });
      ed = {
        modo: 'nuevo', archivo: file, pdfUrl: urlTemporal(new Blob([await file.arrayBuffer()], { type: 'application/pdf' })), pdfNombre: file.name,
        proveedor: prov && prov.nombre ? prov.nombre : '', rfc: prov && prov.rfc ? prov.rfc : '', fechaDocumento: ff.fecha || hoyYmd(), folioDocumento: ff.folio,
        tipo: TIPOS[0], observaciones: '', filas: filas.length ? filas : [nuevaFila({})], paginas: r.totalPaginas,
        metodo: r.paginas.some(function (p) { return p.metodo === 'ocr'; }) ? 'OCR' : 'texto del PDF'
      };
      await cargar();
      pintarEditor();
    } catch (e) {
      console.error(e);
      alert('No se pudo leer el PDF: ' + (e.message || e));
      cerrar('entEditorModal');
    }
  }

  function nuevaFila(o) {
    return { id: ++filaSeq, desc: o.desc || '', code: o.code || '', cat: o.cat || '', unit: o.unit || '', cant: o.cant === undefined ? '' : o.cant, ocr: o.ocr || '', score: o.score || 0, sugerencias: o.sugerencias || [] };
  }

  async function iniciarEdicion(e) {
    var m = modal('entEditorModal', 'Editar nota de entrada ' + esc(e.folio), '', '');
    void m;
    progresoUI('Abriendo ' + e.folio + '…');
    var url = '';
    try { if (e.pdf) url = urlTemporal(new Blob([await (await leerPdfGuardado(e.pdf.archivo)).arrayBuffer()], { type: 'application/pdf' })); } catch (err) { url = ''; }
    ed = {
      modo: 'editar', id: e.id, folio: e.folio, pdfUrl: url, pdfNombre: e.pdf ? e.pdf.original : '',
      proveedor: e.proveedor || '', rfc: e.rfc || '', fechaDocumento: e.fechaDocumento || '', folioDocumento: e.folioDocumento || '', tipo: e.tipo || TIPOS[0], observaciones: e.observaciones || '',
      filas: (e.partidas || []).map(function (p) { return nuevaFila({ desc: p.desc, code: p.code, cat: p.cat, unit: p.unit, cant: p.cant, ocr: p.ocr || '', score: p.score || 0, sugerencias: p.ocr ? sugerenciasDe(p.ocr).map(function (s) { return { desc: s.p.desc, code: s.p.code, cat: s.p.cat, unit: s.p.unit, score: s.score }; }) : [] }); })
    };
    if (!ed.filas.length) ed.filas.push(nuevaFila({}));
    pintarEditor();
  }

  /* ================================================================ */
  /* Editor: nota de entrada editable                                   */
  /* ================================================================ */
  function proveedoresLista() {
    var m = {};
    catalogo().forEach(function (x) { var p = String(x.proveedor || '').trim(); if (p) m[norm(p)] = p; });
    (bd && bd.entradas || []).forEach(function (e) { if (e.proveedor) m[norm(e.proveedor)] = e.proveedor; });
    return Object.keys(m).map(function (k) { return m[k]; }).sort(function (a, b) { return a.localeCompare(b, 'es'); });
  }
  function datalists() {
    var dl = $('entListaCatalogo');
    if (!dl) { dl = document.createElement('datalist'); dl.id = 'entListaCatalogo'; document.body.appendChild(dl); }
    dl.innerHTML = catalogo().slice().sort(function (a, b) { return String(a.desc).localeCompare(String(b.desc), 'es'); })
      .map(function (p) { return '<option value="' + esc(p.desc) + '">' + esc((p.code || '') + ' · ' + (p.cat || '') + ' · ' + (p.unit || '')) + '</option>'; }).join('');
    var dp = $('entListaProveedores');
    if (!dp) { dp = document.createElement('datalist'); dp.id = 'entListaProveedores'; document.body.appendChild(dp); }
    dp.innerHTML = proveedoresLista().map(function (p) { return '<option value="' + esc(p) + '">'; }).join('');
  }
  function resolver(texto, codigo) {
    var cat = catalogo(), t = norm(texto);
    if (codigo) { var c = cat.filter(function (p) { return norm(p.code) === norm(codigo) && (!t || norm(p.desc) === t); })[0]; if (c) return c; }
    if (!t) return null;
    var porDesc = cat.filter(function (p) { return norm(p.desc) === t; });
    if (porDesc.length) return porDesc[0];
    return cat.filter(function (p) { return norm(p.code) === t; })[0] || null;
  }

  function pintarEditor() {
    if (!ed) return;
    datalists();
    var folio = ed.modo === 'editar' ? ed.folio : folioTexto(siguienteFolio(bd));
    var tipos = TIPOS.indexOf(ed.tipo) < 0 ? TIPOS.concat([ed.tipo]) : TIPOS;
    var cuerpo =
      '<div class="grid h-full min-h-0 grid-cols-1 lg:grid-cols-2">' +
      '<div class="flex min-h-[320px] flex-col border-r border-slate-200 bg-slate-800">' +
      (ed.pdfUrl ? '<iframe title="PDF del documento" src="' + esc(ed.pdfUrl) + '#view=FitH" class="h-full w-full flex-1 border-0 bg-white"></iframe>' : '<div class="m-auto p-6 text-center text-sm text-slate-300">Sin PDF disponible</div>') +
      '<p class="bg-slate-900 px-3 py-1 text-[10px] text-slate-300">' + esc(ed.pdfNombre || '') + (ed.metodo ? ' · leído con ' + esc(ed.metodo) : '') + '</p></div>' +
      '<div class="min-h-0 overflow-auto bg-slate-100 p-3">' +
      '<div class="mx-auto max-w-[820px] border-2 border-slate-900 bg-white p-5 shadow">' +
      '<div class="mb-4 flex items-center justify-between gap-3 border-b-2 border-slate-900 pb-3"><h2 class="text-lg font-extrabold uppercase text-slate-900">Nota de Entrada Almacén de Refacciones</h2>' +
      '<div class="whitespace-nowrap border border-slate-800 bg-slate-100 px-3 py-2 font-mono text-sm font-extrabold">FOLIO: ' + esc(folio) + (ed.modo === 'editar' ? '' : '<span class="block text-[9px] font-normal text-slate-500">se asigna al guardar</span>') + '</div></div>' +
      '<div class="mb-4 grid grid-cols-1 gap-3 bg-slate-50 p-3 text-xs sm:grid-cols-3">' +
      campo('Proveedor *', '<input id="entProv" list="entListaProveedores" value="' + esc(ed.proveedor) + '" class="w-full rounded border border-slate-300 px-2 py-1.5 text-sm" placeholder="Nombre del proveedor">', 'sm:col-span-2') +
      campo('RFC', '<input id="entRfc" value="' + esc(ed.rfc) + '" class="w-full rounded border border-slate-300 px-2 py-1.5 text-sm uppercase">') +
      campo('Fecha *', '<input id="entFecha" type="date" value="' + esc(ed.fechaDocumento) + '" class="w-full rounded border border-slate-300 px-2 py-1.5 text-sm">') +
      campo('Factura / Remisión', '<input id="entFolioDoc" value="' + esc(ed.folioDocumento) + '" class="w-full rounded border border-slate-300 px-2 py-1.5 text-sm" placeholder="Folio del documento">') +
      campo('Cómo entra', '<input id="entTipo" list="entListaTipos" value="' + esc(ed.tipo) + '" class="w-full rounded border border-slate-300 px-2 py-1.5 text-sm"><datalist id="entListaTipos">' + tipos.map(function (t) { return '<option value="' + esc(t) + '">'; }).join('') + '</datalist>') +
      campo('Observaciones', '<input id="entObs" value="' + esc(ed.observaciones) + '" class="w-full rounded border border-slate-300 px-2 py-1.5 text-sm">', 'sm:col-span-3') +
      '</div>' +
      '<div id="entResumen" class="mb-2 text-[11px] text-slate-600"></div>' +
      '<div class="overflow-x-auto"><table class="w-full border-collapse text-xs"><thead><tr class="bg-slate-200 text-[10px] uppercase text-slate-800">' +
      '<th class="w-10 border border-slate-800 p-1.5">#</th><th class="w-24 border border-slate-800 p-1.5">Categoría</th><th class="w-20 border border-slate-800 p-1.5">Cantidad</th><th class="w-16 border border-slate-800 p-1.5">Unidad</th><th class="border border-slate-800 p-1.5">Descripción de producto</th><th class="w-20 border border-slate-800 p-1.5">Código</th><th class="w-8 border border-slate-800 p-1.5"></th>' +
      '</tr></thead><tbody id="entFilas"></tbody></table></div>' +
      '<button type="button" id="entMasFila" class="mt-3 rounded-lg border border-teal-300 bg-teal-50 px-3 py-2 text-xs font-bold text-teal-900"><i class="fas fa-plus mr-1"></i>Añadir partida</button>' +
      '<p class="mt-3 text-[10px] text-slate-400">Escribe para buscar en el Catálogo (autorrellenado). Las sugerencias comparan lo leído en el PDF con los productos que ya existen.</p>' +
      '</div></div></div>';
    var pie = '<span class="mr-auto text-[11px] text-slate-500">Solo registro de ingreso: no modifica el inventario.</span>' +
      '<button type="button" id="entCancelar" class="rounded-lg bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700">Cancelar</button>' +
      '<button type="button" id="entGuardar" class="rounded-lg bg-teal-700 px-5 py-2 text-xs font-bold text-white"><i class="fas fa-save mr-1"></i>' + (ed.modo === 'editar' ? 'Guardar cambios' : 'Guardar nota de entrada') + '</button>';
    modal('entEditorModal', ed.modo === 'editar' ? 'Editar nota de entrada ' + esc(ed.folio) : 'Nueva nota de entrada', cuerpo, pie);
    $('entCancelar').onclick = function () { if (confirm('¿Descartar esta nota de entrada?')) cerrar('entEditorModal'); };
    $('entGuardar').onclick = guardar;
    $('entMasFila').onclick = function () { ed.filas.push(nuevaFila({})); pintarFilas(); var ins = document.querySelectorAll('#entFilas input[data-c="desc"]'); if (ins.length) ins[ins.length - 1].focus(); };
    [['entProv', 'proveedor'], ['entRfc', 'rfc'], ['entFecha', 'fechaDocumento'], ['entFolioDoc', 'folioDocumento'], ['entTipo', 'tipo'], ['entObs', 'observaciones']].forEach(function (par) {
      $(par[0]).addEventListener('input', function (ev) { ed[par[1]] = ev.target.value; });
    });
    pintarFilas();
  }
  function campo(etq, control, extra) { return '<label class="block ' + (extra || '') + '"><span class="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-slate-600">' + etq + '</span>' + control + '</label>'; }
  function siguienteFolio(s) {
    var max = 0; (s && s.entradas || []).forEach(function (e) { max = Math.max(max, folioNum(e.folio)); });
    return Math.max(Number(s && s.folioSiguiente) || 1, max + 1);
  }

  function estadoFila(f) {
    if (!String(f.desc).trim()) return { cls: 'text-slate-400', txt: '' };
    var p = resolver(f.desc, f.code);
    if (p) return { cls: 'text-emerald-700', txt: '✓ En Catálogo' + (f.ocr && norm(f.ocr) !== norm(p.desc) ? ' · leído: «' + f.ocr + '»' : '') };
    return { cls: 'text-rose-700', txt: '⚠ No está en el Catálogo' + (f.ocr ? ' · leído: «' + f.ocr + '»' : '') };
  }
  function pintarFilas() {
    var tb = $('entFilas'); if (!tb) return;
    tb.innerHTML = ed.filas.map(function (f, i) {
      var st = estadoFila(f);
      var sug = f.sugerencias.filter(function (s) { return norm(s.desc) !== norm(f.desc); });
      return '<tr data-fila="' + f.id + '" class="align-top"><td class="border border-slate-800 p-1 text-center font-bold">' + (i + 1) + '</td>' +
        '<td class="border border-slate-800 p-1 text-[10px]" data-cat>' + esc(f.cat || '—') + '</td>' +
        '<td class="border border-slate-800 p-1"><input data-c="cant" type="number" min="0" step="any" value="' + esc(f.cant) + '" class="w-full rounded border border-slate-300 px-1 py-1 text-center text-sm font-bold"></td>' +
        '<td class="border border-slate-800 p-1"><input data-c="unit" value="' + esc(f.unit) + '" class="w-full rounded border border-slate-300 px-1 py-1 text-center text-xs uppercase"></td>' +
        '<td class="border border-slate-800 p-1"><input data-c="desc" list="entListaCatalogo" autocomplete="off" value="' + esc(f.desc) + '" class="w-full rounded border border-slate-300 px-2 py-1 text-sm" placeholder="Escribe para buscar en el Catálogo">' +
        '<div data-st class="mt-0.5 text-[10px] ' + st.cls + '">' + esc(st.txt) + '</div>' +
        (sug.length ? '<div class="mt-1 flex flex-wrap gap-1">' + sug.map(function (s, k) { return '<button type="button" data-sug="' + k + '" class="rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-900 hover:bg-teal-100" title="Usar este producto del Catálogo">' + esc(s.desc) + ' · ' + Math.round(s.score * 100) + '%</button>'; }).join('') + '</div>' : '') +
        '</td><td class="border border-slate-800 p-1 text-center font-mono text-[10px]" data-code>' + esc(f.code || '—') + '</td>' +
        '<td class="border border-slate-800 p-1 text-center"><button type="button" data-quitar class="rounded bg-rose-100 px-1.5 py-0.5 text-rose-700" title="Quitar partida">✕</button></td></tr>';
    }).join('');
    tb.querySelectorAll('tr[data-fila]').forEach(function (tr) {
      var f = ed.filas.filter(function (x) { return String(x.id) === tr.getAttribute('data-fila'); })[0];
      var desc = tr.querySelector('[data-c="desc"]');
      var aplicar = function (p) {
        f.desc = p.desc; f.code = p.code || ''; f.cat = p.cat || ''; f.unit = p.unit || f.unit;
        desc.value = f.desc; tr.querySelector('[data-c="unit"]').value = f.unit;
        tr.querySelector('[data-cat]').textContent = f.cat || '—'; tr.querySelector('[data-code]').textContent = f.code || '—';
        var st = estadoFila(f); var e = tr.querySelector('[data-st]'); e.className = 'mt-0.5 text-[10px] ' + st.cls; e.textContent = st.txt;
        resumen();
      };
      desc.addEventListener('input', function () {
        f.desc = desc.value;
        var p = resolver(desc.value, null);
        if (p) aplicar(p);
        else { f.code = ''; f.cat = ''; tr.querySelector('[data-cat]').textContent = '—'; tr.querySelector('[data-code]').textContent = '—'; var st = estadoFila(f); var e = tr.querySelector('[data-st]'); e.className = 'mt-0.5 text-[10px] ' + st.cls; e.textContent = st.txt; resumen(); }
      });
      tr.querySelector('[data-c="cant"]').addEventListener('input', function (e) { f.cant = e.target.value; resumen(); });
      tr.querySelector('[data-c="unit"]').addEventListener('input', function (e) { f.unit = e.target.value.toUpperCase(); });
      tr.querySelectorAll('[data-sug]').forEach(function (b) {
        b.onclick = function () { var s = f.sugerencias.filter(function (x) { return norm(x.desc) !== norm(f.desc); })[Number(b.getAttribute('data-sug'))]; if (s) { aplicar(s); pintarFilas(); } };
      });
      tr.querySelector('[data-quitar]').onclick = function () { ed.filas = ed.filas.filter(function (x) { return x !== f; }); if (!ed.filas.length) ed.filas.push(nuevaFila({})); pintarFilas(); };
    });
    resumen();
  }
  function resumen() {
    var r = $('entResumen'); if (!r || !ed) return;
    var con = ed.filas.filter(function (f) { return String(f.desc).trim(); });
    var cat = con.filter(function (f) { return resolver(f.desc, f.code); }).length;
    var sinCant = con.filter(function (f) { return !(num(f.cant) > 0); }).length;
    r.innerHTML = '<strong>' + con.length + '</strong> partida(s) · <span class="text-emerald-700 font-bold">' + cat + ' en Catálogo</span>' +
      (con.length - cat ? ' · <span class="text-rose-700 font-bold">' + (con.length - cat) + ' fuera del Catálogo</span>' : '') +
      (sinCant ? ' · <span class="text-amber-700 font-bold">' + sinCant + ' sin cantidad</span>' : '');
  }

  /* ================================================================ */
  /* Guardar                                                           */
  /* ================================================================ */
  async function guardar() {
    var prov = String(ed.proveedor || '').trim();
    if (!prov) { alert('Escribe el proveedor.'); $('entProv').focus(); return; }
    if (!ed.fechaDocumento) { alert('Indica la fecha del documento.'); $('entFecha').focus(); return; }
    var partidas = [], errores = [];
    ed.filas.forEach(function (f, i) {
      var d = String(f.desc || '').trim(); var c = String(f.cant == null ? '' : f.cant).trim();
      if (!d && !c) return;
      if (!d) { errores.push('Partida ' + (i + 1) + ': falta la descripción.'); return; }
      var q = num(c);
      if (!(q > 0)) { errores.push('Partida ' + (i + 1) + ' (' + d + '): cantidad no válida.'); return; }
      var p = resolver(d, f.code);
      partidas.push({ desc: p ? p.desc : d, code: p ? (p.code || '') : '', cat: p ? (p.cat || '') : '', unit: String(f.unit || (p && p.unit) || '').toUpperCase(), cant: q, ocr: f.ocr || '', enCatalogo: !!p });
    });
    if (errores.length) { alert(errores.join('\n')); return; }
    if (!partidas.length) { alert('Añade al menos una partida con cantidad.'); return; }
    var fuera = partidas.filter(function (p) { return !p.enCatalogo; });
    if (fuera.length && !confirm(fuera.length + ' partida(s) no están en el Catálogo:\n' + fuera.slice(0, 8).map(function (p) { return '• ' + p.desc; }).join('\n') + '\n\n¿Guardar así de todos modos?')) return;
    var b = $('entGuardar'); b.disabled = true; b.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i>Guardando…';
    try {
      var s = JSON.parse(JSON.stringify(await cargar()));
      var ahora = new Date().toISOString();
      var entrada;
      if (ed.modo === 'editar') {
        entrada = s.entradas.filter(function (x) { return x.id === ed.id; })[0];
        if (!entrada) throw new Error('La nota ' + ed.folio + ' ya no existe en la base de datos.');
        entrada.editadaEn = ahora; entrada.editadaPor = usuario();
      } else {
        var n = siguienteFolio(s);
        entrada = { id: 'ing_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7), folio: folioTexto(n), creadaEn: ahora, usuario: usuario() };
        s.folioSiguiente = n + 1;
        var dp = await dirPdf(true);
        var nombrePdf = entrada.folio + ' - ' + nombreSeguro(ed.pdfNombre).replace(/\.pdf$/i, '') + '.pdf';
        await escribir(dp, nombrePdf, await ed.archivo.arrayBuffer());
        entrada.pdf = { archivo: nombrePdf, original: ed.pdfNombre, tam: ed.archivo.size };
        entrada.lectura = { metodo: ed.metodo, paginas: ed.paginas };
        s.entradas.push(entrada);
      }
      entrada.proveedor = prov; entrada.rfc = String(ed.rfc || '').trim().toUpperCase();
      entrada.fechaDocumento = ed.fechaDocumento; entrada.folioDocumento = String(ed.folioDocumento || '').trim();
      entrada.tipo = String(ed.tipo || '').trim() || TIPOS[0]; entrada.observaciones = String(ed.observaciones || '').trim();
      entrada.partidas = partidas;
      entrada.nota = entrada.folio + '.html';
      // v1.11 · Entradas → Inventario (sin retroactividad): solo se suma una entrada NUEVA guardada con el interruptor encendido.
      var anteriores = ed.modo === 'editar' && entrada.inventario && entrada.inventario.estado === 'sumada' ? (entrada.inventario.items || []) : null;
      var sumar = null;
      if (ed.modo !== 'editar') {
        if (cfgInv(s).activo) { entrada.inventario = { estado: 'pendiente', interruptorDesde: cfgInv(s).desde }; sumar = itemsInventario(partidas); }
        else entrada.inventario = { estado: 'no', motivo: 'Interruptor desactivado al registrar la entrada' };
      }
      var dp2 = await dirPdf(true);
      await escribir(dp2, entrada.nota, notaHtml(entrada));
      await guardarBD(s);
      var avisoInv = '';
      if (sumar) avisoInv = await sumarAlInventario(entrada.id, sumar, 'Nota de entrada ' + entrada.folio + ' · ' + prov);
      else if (anteriores) avisoInv = await ajustarEdicion(entrada.id, anteriores, itemsInventario(partidas), entrada.folio);
      if (avisoInv) alert(avisoInv);
      auditar((ed.modo === 'editar' ? 'Editó' : 'Registró') + ' nota de entrada ' + entrada.folio, prov + '; ' + partidas.length + ' partida(s)');
      var id = entrada.id, folio = entrada.folio, editar = ed.modo === 'editar';
      cerrar('entEditorModal');
      if (segmento === 'entradas') pintarLista();
      verDetalle(id, (editar ? 'Cambios guardados en ' : 'Nota de entrada guardada con folio ') + folio + '.');
    } catch (e) {
      console.error(e);
      alert('No se pudo guardar la nota de entrada: ' + (e.message || e));
      if (b) { b.disabled = false; b.innerHTML = '<i class="fas fa-save mr-1"></i>Reintentar'; }
    }
  }

  /* ================================================================ */
  /* Entradas → Inventario                                             */
  /* ================================================================ */
  function itemsInventario(partidas) {
    var m = {}, orden = [];
    (partidas || []).forEach(function (p) {
      if (!p.enCatalogo && !p.code) return; // solo productos del Catálogo existen en el inventario
      var k = String(p.code || '').toUpperCase() || ('D:' + norm(p.desc));
      if (m[k]) m[k].qty += Number(p.cant) || 0;
      else { m[k] = { code: p.code || '', cat: p.cat || '', desc: p.desc, unit: p.unit || '', qty: Number(p.cant) || 0 }; orden.push(k); }
    });
    return orden.map(function (k) { return m[k]; }).filter(function (x) { return x.qty > 0; });
  }
  async function marcarInventario(id, cambio) {
    var s = JSON.parse(JSON.stringify(await cargar()));
    var e = s.entradas.filter(function (x) { return x.id === id; })[0];
    if (!e) return;
    cambio(e);
    await guardarBD(s);
    try { var dp = await dirPdf(true); await escribir(dp, e.nota || (e.folio + '.html'), notaHtml(e)); } catch (err) { /* noop */ }
  }
  async function sumarAlInventario(id, items, nota) {
    var A = window.SistemaAlmacenInventarios;
    try {
      if (!items.length) { await marcarInventario(id, function (e) { e.inventario = { estado: 'no', motivo: 'Ninguna partida está en el Catálogo' }; }); return ''; }
      if (!A || typeof A.addEntries !== 'function') throw new Error('El módulo de Inventarios no está disponible.');
      var r = await A.addEntries(items, { source: 'nota-entrada', note: nota });
      await marcarInventario(id, function (e) { e.inventario = { estado: 'sumada', en: new Date().toISOString(), por: usuario(), items: items, sincronizado: !!r.synced }; });
      return '';
    } catch (err) {
      await marcarInventario(id, function (e) { e.inventario = { estado: 'error', mensaje: err.message || String(err), items: items }; });
      return 'La nota de entrada se guardó, pero NO se pudo sumar al inventario: ' + (err.message || err) + '\n\nPuedes reintentarlo desde "Ver" → "Sumar al inventario".';
    }
  }
  // Al editar una entrada ya sumada: los aumentos se suman; las disminuciones se avisan (el inventario no resta entradas).
  async function ajustarEdicion(id, antes, despues, folio) {
    var mapa = {};
    antes.forEach(function (x) { var k = String(x.code || '').toUpperCase() || ('D:' + norm(x.desc)); mapa[k] = (mapa[k] || 0) - x.qty; });
    var info = {};
    despues.forEach(function (x) { var k = String(x.code || '').toUpperCase() || ('D:' + norm(x.desc)); mapa[k] = (mapa[k] || 0) + x.qty; info[k] = x; });
    antes.forEach(function (x) { var k = String(x.code || '').toUpperCase() || ('D:' + norm(x.desc)); if (!info[k]) info[k] = x; });
    var suben = [], bajan = [];
    Object.keys(mapa).forEach(function (k) { var d = Math.round(mapa[k] * 1000) / 1000; if (d > 0) suben.push(Object.assign({}, info[k], { qty: d })); else if (d < 0) bajan.push(info[k].desc + ' (' + fmt(d) + ')'); });
    if (suben.length) {
      try { await window.SistemaAlmacenInventarios.addEntries(suben, { source: 'nota-entrada', note: 'Ajuste por edición de ' + folio }); }
      catch (err) { return 'No se pudieron sumar al inventario los aumentos de la edición: ' + (err.message || err); }
    }
    await marcarInventario(id, function (e) { e.inventario.items = despues; e.inventario.editadaEn = new Date().toISOString(); });
    return bajan.length ? 'Esta entrada ya estaba sumada al inventario. Las cantidades que BAJARON no se restan solas; corrígelas en Inventarios → Actualizar datos:\n• ' + bajan.join('\n• ') : '';
  }
  function textoInventario(e) {
    var inv = e.inventario || {};
    if (inv.estado === 'sumada') return 'Sumada al inventario el ' + fechaHora(inv.en) + (inv.por ? ' · ' + inv.por : '');
    if (inv.estado === 'error') return 'No se pudo sumar: ' + (inv.mensaje || '');
    if (inv.estado === 'pendiente') return 'Pendiente de sumar';
    if (inv.estado === 'no') return 'No se sumó (' + (inv.motivo || 'interruptor desactivado') + ')';
    return 'No se sumó (registrada antes del interruptor)';
  }
  function pintarInterruptor() {
    var b = $('entInvSwitch'); if (!b || !bd) return;
    var c = cfgInv(bd);
    b.setAttribute('aria-checked', c.activo ? 'true' : 'false');
    b.className = 'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ' + (c.activo ? 'bg-emerald-600' : 'bg-slate-300');
    b.firstChild.className = 'inline-block h-5 w-5 rounded-full bg-white shadow transition ' + (c.activo ? 'translate-x-5' : 'translate-x-0.5');
    b.disabled = !puedeEditar();
    b.style.opacity = puedeEditar() ? '' : '.5';
    $('entInvTexto').textContent = c.activo ? 'Activado desde el ' + fechaHora(c.desde) + (c.por ? ' por ' + c.por : '') + '. Solo se suman las notas de entrada registradas a partir de ese momento.'
      : 'Desactivado' + (c.hasta ? ' desde el ' + fechaHora(c.hasta) : '') + '. Las notas de entrada nuevas solo quedan como registro de ingreso.';
  }
  async function alternarSumaInventario() {
    if (!puedeEditar()) return;
    var activar = !(bd && cfgInv(bd).activo);
    var msg = activar ? 'Activar la suma automática al inventario.\n\nSolo se sumarán las notas de entrada que se registren a partir de ahora. Las ' + ((bd && bd.entradas.length) || 0) + ' entrada(s) ya registradas NO se suman.\n\n¿Activar?'
      : '¿Desactivar la suma automática? Las nuevas notas de entrada dejarán de sumarse al inventario hasta volver a activarlo.';
    if (!confirm(msg)) return;
    try {
      var s = JSON.parse(JSON.stringify(await cargar()));
      var c = cfgInv(s), ahora = new Date().toISOString();
      if (activar) { c.activo = true; c.desde = ahora; c.por = usuario(); }
      else { c.activo = false; c.hasta = ahora; }
      c.historial = (c.historial || []).concat([{ accion: activar ? 'activó' : 'desactivó', en: ahora, por: usuario() }]).slice(-50);
      await guardarBD(s);
      auditar((activar ? 'Activó' : 'Desactivó') + ' la suma automática de notas de entrada al inventario', '');
      pintarLista();
    } catch (e) { alert('No se pudo cambiar el interruptor: ' + (e.message || e)); }
  }

  /* ================================================================ */
  /* Detalle: PDF + nota + información de ingreso                      */
  /* ================================================================ */
  async function verDetalle(id, mensaje) {
    if (!bd) await cargar();
    var e = buscar(id); if (!e) { alert('No se encontró la nota de entrada.'); return; }
    var total = (e.partidas || []).reduce(function (s, p) { return s + (Number(p.cant) || 0); }, 0);
    var info = [['Folio', e.folio], ['Ingreso al sistema', fechaHora(e.creadaEn)], ['Registró', e.usuario], ['Última edición', e.editadaEn ? fechaHora(e.editadaEn) + ' · ' + (e.editadaPor || '') : '—'],
      ['Proveedor', e.proveedor + (e.rfc ? ' · ' + e.rfc : '')], ['Fecha del documento', fechaDoc(e.fechaDocumento)], ['Factura / Remisión', e.folioDocumento || '—'], ['Cómo entra', e.tipo],
      ['Partidas', (e.partidas || []).length + ' · ' + fmt(total) + ' unidad(es)'], ['PDF', e.pdf ? CARPETA_PDF + '/' + e.pdf.archivo : '—'], ['PDF original', e.pdf ? e.pdf.original : '—'],
      ['Nota', CARPETA_PDF + '/' + (e.nota || e.folio + '.html')], ['Inventario', textoInventario(e)], ['Retiros (salidas)', e.observacionSalidas ? e.observacionSalidas.replace(/^.*?:\s*/, '') : '—'], ['Leído con', e.lectura ? e.lectura.metodo + ' · ' + (e.lectura.paginas || '?') + ' página(s)' : '—']];
    var cuerpo = '<div class="grid h-full min-h-0 grid-cols-1 lg:grid-cols-2">' +
      '<div class="flex min-h-[320px] flex-col bg-slate-800"><div id="entDetPdf" class="flex flex-1 items-center justify-center text-sm text-slate-300">Cargando PDF…</div></div>' +
      '<div class="flex min-h-0 flex-col overflow-auto bg-slate-100">' +
      (mensaje ? '<p class="m-3 mb-0 rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs font-bold text-emerald-800"><i class="fas fa-check-circle mr-1"></i>' + esc(mensaje) + '</p>' : '') +
      '<details class="m-3 rounded-xl border border-teal-200 bg-white p-3 text-xs" open><summary class="cursor-pointer font-extrabold text-teal-900">Información de ingreso en el sistema</summary>' +
      '<dl class="mt-2 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">' + info.map(function (r) { return '<div><dt class="text-[10px] font-bold uppercase text-slate-500">' + esc(r[0]) + '</dt><dd class="break-words text-slate-800">' + esc(r[1] || '—') + '</dd></div>'; }).join('') + '</dl></details>' +
      '<iframe id="entDetNota" title="Nota de entrada" class="mx-3 mb-3 min-h-[520px] flex-1 rounded-xl border border-slate-200 bg-white"></iframe></div></div>';
    var pie = '<button type="button" id="entDetCerrar" class="rounded-lg bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700">Cerrar</button>' +
      (puedeEditar() ? '<button type="button" id="entDetEditar" class="rounded-lg border border-teal-300 bg-white px-4 py-2 text-xs font-bold text-teal-900"><i class="fas fa-pen mr-1"></i>Editar</button>' : '') +
      (e.pdf ? '<button type="button" id="entDetPdfBtn" class="rounded-lg bg-rose-600 px-4 py-2 text-xs font-bold text-white"><i class="fas fa-file-pdf mr-1"></i>Abrir PDF</button>' : '') +
      (puedeEditar() && e.inventario && e.inventario.estado === 'error' ? '<button type="button" id="entDetSumar" class="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white"><i class="fas fa-plus mr-1"></i>Sumar al inventario</button>' : '') +
      '<button type="button" id="entDetImprimir" class="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white"><i class="fas fa-print mr-1"></i>Imprimir nota</button>';
    modal('entDetalleModal', 'Nota de entrada ' + esc(e.folio) + ' · ' + esc(e.proveedor || ''), cuerpo, pie);
    $('entDetNota').srcdoc = notaHtml(e);
    $('entDetCerrar').onclick = function () { cerrar('entDetalleModal'); };
    $('entDetImprimir').onclick = function () { imprimir(notaHtml(e)); };
    if ($('entDetPdfBtn')) $('entDetPdfBtn').onclick = function () { abrirPdf(e.id); };
    if ($('entDetSumar')) $('entDetSumar').onclick = async function () { this.disabled = true; var m = await sumarAlInventario(e.id, e.inventario.items || itemsInventario(e.partidas), 'Nota de entrada ' + e.folio + ' · ' + e.proveedor); await cargar(); if (segmento === 'entradas') pintarLista(); cerrar('entDetalleModal'); verDetalle(e.id, m || 'Entrada sumada al inventario.'); };
    if ($('entDetEditar')) $('entDetEditar').onclick = function () { cerrar('entDetalleModal'); abrirEditor(e); };
    if (e.pdf) {
      try {
        var f = await leerPdfGuardado(e.pdf.archivo);
        var u = urlTemporal(new Blob([await f.arrayBuffer()], { type: 'application/pdf' }));
        var c = $('entDetPdf'); if (c) c.outerHTML = '<iframe title="PDF del documento" src="' + esc(u) + '#view=FitH" class="h-full w-full flex-1 border-0 bg-white"></iframe>';
      } catch (err) { var c2 = $('entDetPdf'); if (c2) c2.textContent = 'No se encontró el PDF en ' + CARPETA_PDF + ' (' + e.pdf.archivo + ').'; }
    } else { var c3 = $('entDetPdf'); if (c3) c3.textContent = 'Esta nota no tiene PDF.'; }
  }

  /* ================================================================ */
  /* Integración                                                       */
  /* ================================================================ */
  var anterior = window.switchDbSection;
  if (typeof anterior === 'function') {
    window.switchDbSection = function (section) {
      var r = anterior.apply(this, arguments);
      try {
        asegurarSegmentos();
        var acciones = $('dbActionButtonsContainer');
        if (section === 'historial') cambiarSegmento(segmento);
        else if (acciones) acciones.style.display = '';
      } catch (e) { console.warn(e); }
      return r;
    };
  }
  asegurarSegmentos();
  document.addEventListener('DOMContentLoaded', asegurarSegmentos);

  // API para "Agregar desde entradas", trazabilidad y unificación de proveedores.
  async function mutarEntradas(fn) {
    var s = JSON.parse(JSON.stringify(await cargar()));
    var tocadas = await fn(s) || [];
    await guardarBD(s);
    var dp = await dirPdf(true);
    for (var i = 0; i < tocadas.length; i++) { try { await escribir(dp, tocadas[i].nota || (tocadas[i].folio + '.html'), notaHtml(tocadas[i])); } catch (e) { console.warn(e); } }
    if (segmento === 'entradas' && $('entTbody')) pintarLista();
    return s;
  }
  window.SistemaAlmacenEntradas = { _cargar: cargar, _mutar: mutarEntradas, abrirNueva: function () { abrirEditor(null); }, ver: verDetalle, refrescar: refrescar, segmento: cambiarSegmento, _notaHtml: notaHtml, _detectar: detectarFechaFolio, _bd: function () { return bd; } };
})();
