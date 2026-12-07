/*
 * Sistema Almacén · v1.4 · Papelería de Marly DAF
 * ------------------------------------------------------------------
 * Apartado independiente dentro de Base de Datos:
 *   - Inventario propio (productos tomados del Catálogo con autorrellenado).
 *   - Notas de salida internas (folio MD-0001…). NO se guardan en el Historial
 *     ni generan archivos en SALIDA_DIGITAL: solo descuentan de este inventario
 *     y se imprimen.
 *   - Actualizar información: añadir producto/entradas, reiniciar cantidad
 *     de productos o actualización global.
 *   - Actualización global: muestra el sobrante, suma al Inventario General
 *     los productos con existencia de 1 o más, archiva el ciclo anterior con
 *     sus salidas (BASE_DATOS/PAPELERIA_MARLY_DAF/ARCHIVO) e inicia un ciclo
 *     nuevo sin salidas.
 * Datos: BASE_DATOS/PAPELERIA_MARLY_DAF/marly_daf.json (respaldo en localStorage).
 * No modifica ninguna función existente: solo envuelve switchDbSection.
 */
(function () {
  'use strict';

  var CARPETA = 'PAPELERIA_MARLY_DAF';
  var ARCHIVO = 'marly_daf.json';
  var CARPETA_ARCHIVO = 'ARCHIVO';
  var LOCAL_KEY = 'SistemaAlmacen_MarlyDAF_v1';
  // v1.12: contraseña maestra verificada con addons/seguridad.js (ya no está en el código)
  function claveOk(t) { return typeof window.claveMaestraValida === 'function' && window.claveMaestraValida(t); }
  var TITULO = 'Papelería de Marly DAF';

  var TAB_INACTIVO = 'px-4 py-2 rounded-lg text-sm font-bold bg-slate-200 text-slate-700 hover:bg-slate-300 transition flex items-center gap-2';
  var TAB_ACTIVO = 'px-4 py-2 rounded-lg text-sm font-bold bg-rose-700 text-white shadow transition flex items-center gap-2';

  var estado = null;          // copia en memoria del archivo
  var captura = null;         // { modo, filas:[...] }
  var globalAutorizada = false;
  var filaSeq = 0;

  /* ================================================================ */
  /* Utilidades                                                        */
  /* ================================================================ */
  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function norm(v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  function nuevoId(p) { return p + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8); }
  function num(v) {
    if (typeof v === 'number') return v;
    var t = String(v == null ? '' : v).trim().replace(/\s/g, '');
    if (!t) return NaN;
    if (t.indexOf(',') >= 0 && t.indexOf('.') >= 0) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    else if (t.indexOf(',') >= 0) t = t.replace(',', '.');
    var n = Number(t);
    return isFinite(n) ? n : NaN;
  }
  function fmt(n) { n = Number(n || 0); return isFinite(n) ? new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 }).format(n) : '0'; }
  function fecha(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? '—' : d.toLocaleString('es-MX'); }
  function fechaCorta(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('es-MX'); }
  function cuenta() { try { return (typeof currentSessionAccount !== 'undefined' && currentSessionAccount) ? currentSessionAccount : null; } catch (e) { return null; } }
  function rol() { var c = cuenta(); return c ? String(c.role || '').trim().toUpperCase() : ''; }
  function usuario() { var c = cuenta(); return c ? String(c.fullName || c.username || 'Usuario') : 'Usuario'; }
  function puedeEditar() { return ['ADMIN', 'ALMACEN'].indexOf(rol()) >= 0; }
  function puedeVer() { return ['ADMIN', 'ALMACEN', 'JEF COMPRAS'].indexOf(rol()) >= 0; }
  function catalogo() { try { var c = typeof getCatalog === 'function' ? getCatalog() : []; return Array.isArray(c) ? c : []; } catch (e) { return []; } }
  function claveProducto(p) {
    var code = String(p && p.code || '').trim().toUpperCase();
    if (code) return 'CODE:' + code;
    return 'DESC:' + norm(p && p.desc) + '|CAT:' + norm(p && p.cat);
  }
  function auditar(etiqueta, detalle) {
    try { if (typeof window.auditRecord === 'function') window.auditRecord('inventario', TITULO + ': ' + etiqueta, detalle || ''); } catch (e) { /* noop */ }
  }
  function estadoVacio() { return { schemaVersion: 1, folioSiguiente: 1, ciclo: null, archivos: [], updatedAt: '' }; }
  function folioTexto(n) { return 'MD-' + String(n).padStart(4, '0'); }

  /* ================================================================ */
  /* Almacenamiento (BASE_DATOS/PAPELERIA_MARLY_DAF)                   */
  /* ================================================================ */
  async function carpeta(crear) {
    if (typeof salidasDirHandle === 'undefined' || !salidasDirHandle) return null;
    var base = await salidasDirHandle.getDirectoryHandle('BASE_DATOS', { create: !!crear });
    return base.getDirectoryHandle(CARPETA, { create: !!crear });
  }
  function leerLocal() { try { return JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null'); } catch (e) { return null; } }

  async function cargar() {
    var local = leerLocal();
    var disco = null, hayCarpeta = false;
    try {
      var dir = await carpeta(false);
      if (dir) {
        hayCarpeta = true;
        var h = await dir.getFileHandle(ARCHIVO, { create: false });
        disco = JSON.parse(await (await h.getFile()).text());
      }
    } catch (e) {
      if (e && e.name !== 'NotFoundError') console.warn('Marly DAF: no se pudo leer ' + ARCHIVO, e);
    }
    var elegido = disco || (hayCarpeta && !local ? null : local) || estadoVacio();
    if (disco && local && String(local.updatedAt || '') > String(disco.updatedAt || '')) elegido = local; // cambios locales aún sin sincronizar
    if (!elegido.archivos) elegido.archivos = [];
    if (!elegido.folioSiguiente) elegido.folioSiguiente = 1;
    estado = elegido;
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(estado)); } catch (e) { /* noop */ }
    return estado;
  }

  async function guardar(s) {
    s.updatedAt = new Date().toISOString();
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(s)); } catch (e) { /* noop */ }
    estado = s;
    var dir = await carpeta(true);
    if (!dir) return { synced: false };
    var h = await dir.getFileHandle(ARCHIVO, { create: true });
    var w = await h.createWritable();
    await w.write(JSON.stringify(s, null, 2));
    await w.close();
    return { synced: true };
  }

  // Relee el archivo justo antes de cambiarlo (seguro con 3 equipos) y aplica el cambio.
  async function mutar(fn) {
    var s = JSON.parse(JSON.stringify(await cargar()));
    var r = await fn(s);
    var g = await guardar(s);
    return { resultado: r, synced: g.synced };
  }

  async function escribirEnArchivo(nombre, contenido) {
    var dir = await carpeta(true);
    if (!dir) throw new Error('No hay carpeta enlazada: no se puede archivar el ciclo. Abre el sistema con el lanzador.');
    var arch = await dir.getDirectoryHandle(CARPETA_ARCHIVO, { create: true });
    var h = await arch.getFileHandle(nombre, { create: true });
    var w = await h.createWritable();
    await w.write(contenido);
    await w.close();
  }
  async function leerDeArchivo(nombre) {
    var dir = await carpeta(false);
    if (!dir) throw new Error('No hay carpeta enlazada.');
    var arch = await dir.getDirectoryHandle(CARPETA_ARCHIVO, { create: false });
    var h = await arch.getFileHandle(nombre, { create: false });
    return (await h.getFile()).text();
  }

  /* ================================================================ */
  /* Cálculo de existencias                                            */
  /* ================================================================ */
  function calcular(ciclo) {
    if (!ciclo) return [];
    var filas = (ciclo.productos || []).map(function (p) {
      return { key: p.key, code: p.code, cat: p.cat, desc: p.desc, unit: p.unit, inicial: Number(p.inicial || 0), entradas: 0, salidas: 0, reinicios: 0, existencia: Number(p.inicial || 0) };
    });
    var mapa = {};
    filas.forEach(function (f) { mapa[f.key] = f; });
    var eventos = [];
    (ciclo.movimientos || []).forEach(function (m) {
      (m.items || []).forEach(function (it) { if (mapa[it.key]) eventos.push({ at: new Date(m.at).getTime(), tipo: m.tipo, fila: mapa[it.key], qty: Number(it.qty || 0), orden: 0 }); });
    });
    (ciclo.salidas || []).forEach(function (s) {
      if (s.cancelada) return;
      (s.partidas || []).forEach(function (it) { if (mapa[it.key]) eventos.push({ at: new Date(s.at).getTime(), tipo: 'salida', fila: mapa[it.key], qty: Number(it.qty || 0), orden: 1 }); });
    });
    eventos.sort(function (a, b) { return a.at - b.at || a.orden - b.orden; });
    eventos.forEach(function (e) {
      if (e.tipo === 'entrada') { e.fila.existencia += e.qty; e.fila.entradas += e.qty; }
      else if (e.tipo === 'reinicio') { e.fila.existencia = e.qty; e.fila.reinicios++; }
      else if (e.tipo === 'salida') { e.fila.existencia -= e.qty; e.fila.salidas += e.qty; }
    });
    return filas.sort(function (a, b) { return String(a.desc).localeCompare(String(b.desc), 'es', { sensitivity: 'base', numeric: true }) || String(a.cat).localeCompare(String(b.cat), 'es'); });
  }

  function resolverCatalogo(texto) {
    var t = norm(texto);
    if (!t) return null;
    var cat = catalogo();
    var porCodigo = cat.filter(function (x) { return norm(x.code) === t; });
    if (porCodigo.length) return porCodigo[0];
    var exacto = cat.filter(function (x) { return norm(x.desc) === t; });
    if (exacto.length) return exacto[0];
    // "DESCRIPCIÓN · CÓDIGO" (formato de la lista de autorrellenado)
    var m = String(texto).split(' · ');
    if (m.length > 1) {
      var code = norm(m[m.length - 1]);
      var c2 = cat.filter(function (x) { return norm(x.code) === code; });
      if (c2.length) return c2[0];
    }
    return null;
  }
  function resolverMarly(texto) {
    var t = norm(texto);
    if (!t || !estado || !estado.ciclo) return null;
    var prods = estado.ciclo.productos || [];
    var m = String(texto).split(' · ');
    if (m.length > 1) {
      var code = norm(m[m.length - 1]);
      var a = prods.filter(function (x) { return norm(x.code) === code; });
      if (a.length) return a[0];
    }
    return prods.filter(function (x) { return norm(x.code) === t; })[0] || prods.filter(function (x) { return norm(x.desc) === t; })[0] || null;
  }
  function etiqueta(p) { return p.code ? p.desc + ' · ' + p.code : p.desc; }

  /* ================================================================ */
  /* Interfaz: pestaña y sección                                       */
  /* ================================================================ */
  function asegurarTab() {
    if ($('tabBtnMarly')) return;
    var fest = $('tabBtnFestividades');
    var fila = fest ? fest.parentElement : document.querySelector('#db-view .bg-slate-100.border-b .flex.gap-2');
    if (!fila) return;
    var b = document.createElement('button');
    b.id = 'tabBtnMarly';
    b.type = 'button';
    b.className = TAB_INACTIVO;
    b.innerHTML = '<i class="fas fa-paperclip"></i> ' + TITULO;
    b.addEventListener('click', function () { window.switchDbSection('marly'); });
    if (fest) fila.insertBefore(b, fest); else fila.appendChild(b);
    actualizarVisibilidadTab();
  }
  function actualizarVisibilidadTab() {
    var b = $('tabBtnMarly');
    if (b) b.classList.toggle('hidden', !puedeVer());
  }

  function asegurarSeccion() {
    if ($('dbSectionMarly')) return;
    var ref = $('dbSectionInventarios') || $('dbSectionFestividades');
    if (!ref) return;
    var s = document.createElement('div');
    s.id = 'dbSectionMarly';
    s.className = 'space-y-4 hidden';
    s.innerHTML =
      '<div class="rounded-xl border border-rose-200 bg-gradient-to-r from-rose-50 to-amber-50 p-4">' +
      '<h3 class="text-lg font-black text-rose-950"><i class="fas fa-paperclip mr-2"></i>' + TITULO + '</h3>' +
      '<p class="mt-1 text-xs text-rose-900">Inventario de papelería separado del Inventario General. Sus notas de salida son internas (folio MD-): descuentan solo de aquí, no aparecen en el Historial y no generan archivos; únicamente se imprimen.</p></div>' +
      '<p id="marlyEstado" class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600" aria-live="polite">Cargando…</p>' +
      '<div id="marlyVacio" class="hidden rounded-xl border border-dashed border-rose-300 bg-white p-6 text-center">' +
      '<i class="fas fa-paperclip text-3xl text-rose-600"></i><h5 class="mt-2 font-black text-slate-800">Todavía no hay inventario de Marly DAF</h5>' +
      '<p class="mx-auto mt-1 max-w-xl text-xs text-slate-500">Selecciona productos del Catálogo con el autorrellenado y escribe sus cantidades.</p>' +
      '<div class="mt-4 flex flex-wrap justify-center gap-2"><button type="button" data-marly-write onclick="marlyAbrirCaptura(\'inicial\')" class="rounded-lg bg-rose-700 px-4 py-2 text-xs font-bold text-white"><i class="fas fa-plus mr-1"></i>Crear inventario de Marly DAF</button>' +
      '<button type="button" onclick="marlyAbrirArchivo()" class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700"><i class="fas fa-box-archive mr-1"></i>Ciclos archivados</button></div></div>' +
      '<div id="marlyContenido" class="hidden space-y-3">' +
      '<div class="flex flex-wrap items-center justify-between gap-2"><p id="marlyCicloInfo" class="text-[11px] text-slate-500"></p>' +
      '<div class="flex flex-wrap gap-2">' +
      '<button type="button" data-marly-write onclick="marlyAbrirSalida()" class="rounded-lg bg-rose-700 px-3 py-2 text-xs font-bold text-white"><i class="fas fa-file-export mr-1"></i>Nueva nota de salida</button>' +
      '<button type="button" data-marly-write onclick="marlyAbrirActualizar()" class="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white"><i class="fas fa-arrows-rotate mr-1"></i>Actualizar información</button>' +
      '<button type="button" onclick="marlyAbrirSalidas()" class="rounded-lg border border-rose-300 bg-white px-3 py-2 text-xs font-bold text-rose-900"><i class="fas fa-list mr-1"></i>Salidas del ciclo <span id="marlyNumSalidas">0</span></button>' +
      '<button type="button" onclick="marlyImprimirInventario()" class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700"><i class="fas fa-print mr-1"></i>Imprimir inventario</button>' +
      '<button type="button" onclick="marlyAbrirArchivo()" class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700"><i class="fas fa-box-archive mr-1"></i>Ciclos archivados</button>' +
      '</div></div>' +
      '<div id="marlyResumen" class="grid grid-cols-2 gap-2 md:grid-cols-4"></div>' +
      '<input id="marlyBuscar" type="search" oninput="marlyRender()" placeholder="Buscar producto, código o categoría" class="w-full max-w-md rounded-lg border border-slate-300 px-3 py-2 text-sm">' +
      '<div class="max-h-[60vh] overflow-auto rounded-xl border border-slate-200 bg-white"><table class="w-full text-left text-xs"><thead class="sticky top-0 bg-slate-100 text-[10px] uppercase text-slate-600"><tr>' +
      '<th class="p-2">Categoría</th><th class="p-2">Código</th><th class="p-2">Descripción</th><th class="p-2">Unidad</th><th class="p-2 text-right">Inicial</th><th class="p-2 text-right">Entradas</th><th class="p-2 text-right">Salidas</th><th class="p-2 text-right">Existencia</th></tr></thead><tbody id="marlyTabla"></tbody></table></div>' +
      '</div>';
    ref.parentNode.insertBefore(s, ref.nextSibling);
  }

  function setEstado(texto, error) {
    var p = $('marlyEstado');
    if (!p) return;
    p.textContent = texto;
    p.className = 'rounded-lg border px-3 py-2 text-xs ' + (error ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-slate-200 bg-slate-50 text-slate-600');
  }

  function aplicarPermisos() {
    var ok = puedeEditar();
    document.querySelectorAll('[data-marly-write]').forEach(function (el) { el.classList.toggle('hidden', !ok); });
  }

  function render() {
    if (!$('dbSectionMarly')) return;
    var ciclo = estado && estado.ciclo;
    $('marlyVacio').classList.toggle('hidden', !!ciclo);
    $('marlyContenido').classList.toggle('hidden', !ciclo);
    aplicarPermisos();
    if (!ciclo) return;
    var filas = calcular(ciclo);
    var activas = (ciclo.salidas || []).filter(function (s) { return !s.cancelada; });
    $('marlyNumSalidas').textContent = '(' + activas.length + ')';
    $('marlyCicloInfo').textContent = 'Ciclo iniciado el ' + fecha(ciclo.iniciadoEn) + (ciclo.iniciadoPor ? ' por ' + ciclo.iniciadoPor : '') + '.';
    var con = filas.filter(function (f) { return f.existencia > 0; }).length;
    var ago = filas.filter(function (f) { return f.existencia === 0; }).length;
    var neg = filas.filter(function (f) { return f.existencia < 0; }).length;
    $('marlyResumen').innerHTML =
      tile('Productos', filas.length, 'border-slate-200 bg-white', 'text-slate-500', 'text-slate-800') +
      tile('Con existencia', con, 'border-emerald-200 bg-emerald-50', 'text-emerald-700', 'text-emerald-900') +
      tile('Agotados', ago, 'border-amber-200 bg-amber-50', 'text-amber-700', 'text-amber-900') +
      tile('Saldo negativo', neg, 'border-rose-200 bg-rose-50', 'text-rose-700', 'text-rose-900');
    var q = norm(($('marlyBuscar') || {}).value || '');
    var vis = filas.filter(function (f) { return !q || [f.desc, f.code, f.cat].some(function (v) { return norm(v).indexOf(q) >= 0; }); });
    $('marlyTabla').innerHTML = vis.length ? vis.map(function (f) {
      var color = f.existencia < 0 ? 'text-rose-700' : (f.existencia === 0 ? 'text-amber-700' : 'text-emerald-800');
      return '<tr class="border-t border-slate-100"><td class="p-2">' + esc(f.cat) + '</td><td class="p-2 font-mono text-[10px]">' + esc(f.code || '—') + '</td><td class="p-2 font-semibold">' + esc(f.desc) + '</td><td class="p-2">' + esc(f.unit || '—') + '</td>' +
        '<td class="p-2 text-right">' + fmt(f.inicial) + '</td><td class="p-2 text-right">' + fmt(f.entradas) + '</td><td class="p-2 text-right">' + fmt(f.salidas) + '</td><td class="p-2 text-right font-black ' + color + '">' + fmt(f.existencia) + (f.reinicios ? ' <span class="text-[9px] font-bold text-slate-400" title="Cantidad reiniciada">↺</span>' : '') + '</td></tr>';
    }).join('') : '<tr><td colspan="8" class="p-6 text-center text-slate-500">Sin resultados.</td></tr>';
  }
  function tile(t, n, caja, et, val) {
    return '<div class="rounded-lg border ' + caja + ' p-3"><p class="text-[10px] font-bold uppercase ' + et + '">' + t + '</p><p class="mt-1 text-xl font-black ' + val + '">' + n + '</p></div>';
  }

  async function refrescar() {
    try {
      await cargar();
      render();
      var ciclo = estado.ciclo;
      setEstado(ciclo ? 'Inventario de Marly DAF cargado. ' + (typeof salidasDirHandle !== 'undefined' && salidasDirHandle ? 'Sincronizado con BASE_DATOS/' + CARPETA + '.' : 'Sin carpeta enlazada: solo en este equipo.') : 'Aún no se ha creado el inventario de Marly DAF.');
    } catch (e) {
      console.error(e);
      setEstado(e.message || 'No se pudo cargar el inventario de Marly DAF.', true);
    }
  }

  /* ================================================================ */
  /* Modales                                                           */
  /* ================================================================ */
  function modal(id, titulo, cuerpo, pie, ancho) {
    var m = $(id);
    if (!m) {
      m = document.createElement('div');
      m.id = id;
      m.className = 'no-print fixed inset-0 z-[135] hidden items-center justify-center bg-slate-950/70 p-2 sm:p-4 backdrop-blur-sm';
      m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
      document.body.appendChild(m);
    }
    m.innerHTML = '<div class="flex max-h-[94vh] w-full ' + (ancho || 'max-w-4xl') + ' flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex items-center justify-between gap-3 bg-rose-900 px-5 py-3 text-white"><div><p class="text-[10px] font-black uppercase tracking-[.2em] text-rose-200">' + TITULO + '</p><h3 class="text-base font-extrabold">' + titulo + '</h3></div>' +
      '<button type="button" data-marly-cerrar="' + id + '" class="rounded-lg bg-white/10 px-3 py-1 text-sm font-bold hover:bg-white/20" aria-label="Cerrar">✕</button></div>' +
      '<div class="flex-1 space-y-3 overflow-auto p-4">' + cuerpo + '</div>' +
      '<div class="flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">' + (pie || '') + '</div></div>';
    m.querySelectorAll('[data-marly-cerrar]').forEach(function (b) { b.onclick = function () { cerrar(b.getAttribute('data-marly-cerrar')); }; });
    m.classList.remove('hidden'); m.classList.add('flex');
    return m;
  }
  function cerrar(id) { var m = $(id); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }
  var BTN_CANCELAR = function (id, txt) { return '<button type="button" data-marly-cerrar="' + id + '" class="rounded-lg bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700">' + (txt || 'Cancelar') + '</button>'; };

  function datalistCatalogo() {
    var dl = $('marlyListaCatalogo');
    if (!dl) { dl = document.createElement('datalist'); dl.id = 'marlyListaCatalogo'; document.body.appendChild(dl); }
    dl.innerHTML = catalogo().map(function (p) { return '<option value="' + esc(etiqueta(p)) + '">' + esc(p.cat || '') + '</option>'; }).join('');
  }
  function datalistMarly() {
    var dl = $('marlyListaInventario');
    if (!dl) { dl = document.createElement('datalist'); dl.id = 'marlyListaInventario'; document.body.appendChild(dl); }
    var filas = calcular(estado && estado.ciclo);
    dl.innerHTML = filas.map(function (f) { return '<option value="' + esc(etiqueta(f)) + '">Existencia: ' + esc(fmt(f.existencia)) + ' ' + esc(f.unit || '') + '</option>'; }).join('');
  }

  /* ---------------- Captura de productos (inicial / entrada / reinicio / global) ---------------- */
  var MODOS = {
    inicial: { titulo: 'Crear inventario de Marly DAF', ayuda: 'Escribe el nombre o código del producto: el autorrellenado lo toma del Catálogo (categoría, código y unidad). Indica la cantidad inicial de cada uno.', columna: 'Cantidad inicial', lista: 'marlyListaCatalogo', boton: 'Guardar inventario' },
    entrada: { titulo: 'Añadir producto / entradas', ayuda: 'La cantidad se SUMA a la existencia actual. Si el producto todavía no está en el inventario de Marly DAF, se agrega.', columna: 'Cantidad a sumar', lista: 'marlyListaCatalogo', boton: 'Sumar al inventario' },
    reinicio: { titulo: 'Reiniciar cantidad de producto', ayuda: 'La cantidad escrita REEMPLAZA la existencia actual del producto a partir de este momento (por ejemplo, después de un conteo). Las salidas anteriores se conservan en el ciclo.', columna: 'Nueva existencia', lista: 'marlyListaInventario', boton: 'Reiniciar cantidades' },
    global: { titulo: 'Actualización global · nuevo inventario', ayuda: 'Captura el nuevo inventario de Marly DAF. Al guardar: se sumará el sobrante indicado al Inventario General, se archivará el ciclo actual con sus salidas y comenzará un ciclo nuevo sin salidas. Las filas sin cantidad no se incluirán.', columna: 'Cantidad nueva', lista: 'marlyListaCatalogo', boton: 'Archivar y comenzar ciclo nuevo' }
  };

  function abrirCaptura(modo, prellenar) {
    if (!puedeEditar()) { alert('Solo ADMIN y ALMACEN pueden modificar el inventario de Marly DAF.'); return; }
    if (modo === 'inicial' && estado && estado.ciclo) { alert('El inventario de Marly DAF ya existe. Usa "Actualizar información".'); return; }
    if ((modo === 'entrada' || modo === 'reinicio') && !(estado && estado.ciclo)) { alert('Primero crea el inventario de Marly DAF.'); return; }
    if (modo === 'global' && !globalAutorizada) { abrirGlobal(); return; }
    datalistCatalogo(); datalistMarly();
    var cfg = MODOS[modo];
    captura = { modo: modo, filas: [] };
    (prellenar || []).forEach(function (p) { captura.filas.push({ id: ++filaSeq, texto: etiqueta(p), qty: '' }); });
    if (!captura.filas.length) for (var i = 0; i < 3; i++) captura.filas.push({ id: ++filaSeq, texto: '', qty: '' });
    modal('marlyCapturaModal', cfg.titulo,
      '<p class="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-950">' + cfg.ayuda + '</p>' +
      '<div class="overflow-auto rounded-xl border border-slate-200"><table class="w-full text-left text-xs"><thead class="bg-slate-100 text-[10px] uppercase text-slate-600"><tr><th class="p-2">Producto (autorrellenado)</th><th class="p-2">Categoría · Unidad · Existencia</th><th class="p-2 w-32">' + cfg.columna + '</th><th class="p-2 w-10"></th></tr></thead><tbody id="marlyCapturaFilas"></tbody></table></div>' +
      '<button type="button" id="marlyCapturaMas" class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700"><i class="fas fa-plus mr-1"></i>Añadir fila</button>' +
      '<label class="block text-xs font-bold text-slate-600">Observaciones (opcional)<input id="marlyCapturaNota" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Origen, conteo, factura…"></label>',
      BTN_CANCELAR('marlyCapturaModal') + '<button type="button" id="marlyCapturaGuardar" class="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white"><i class="fas fa-save mr-1"></i>' + cfg.boton + '</button>', 'max-w-5xl');
    if (modo === 'global') $('marlyCapturaModal').querySelectorAll('[data-marly-cerrar]').forEach(function (b) { b.addEventListener('click', function () { globalAutorizada = false; }); });
    $('marlyCapturaMas').onclick = function () { captura.filas.push({ id: ++filaSeq, texto: '', qty: '' }); pintarCaptura(); var ins = $('marlyCapturaFilas').querySelectorAll('input[data-campo="texto"]'); if (ins.length) ins[ins.length - 1].focus(); };
    $('marlyCapturaGuardar').onclick = guardarCaptura;
    pintarCaptura();
  }

  function infoFila(f) {
    var modo = captura.modo;
    var p = modo === 'reinicio' ? resolverMarly(f.texto) : resolverCatalogo(f.texto);
    if (!f.texto.trim()) return '<span class="text-slate-400">—</span>';
    if (!p) return '<span class="font-bold text-rose-700">' + (modo === 'reinicio' ? 'No está en el inventario de Marly DAF' : 'No está en el Catálogo') + '</span>';
    var actual = estado && estado.ciclo ? calcular(estado.ciclo).filter(function (r) { return r.key === claveProducto(p); })[0] : null;
    return esc(p.cat || 'SIN CATEGORÍA') + ' · ' + esc(p.unit || '—') + (actual && modo !== 'global' ? ' · <strong>Existencia: ' + fmt(actual.existencia) + '</strong>' : (modo === 'entrada' && estado && estado.ciclo ? ' · <span class="text-emerald-700 font-bold">Nuevo en Marly DAF</span>' : ''));
  }

  function pintarCaptura() {
    var cfg = MODOS[captura.modo];
    var tb = $('marlyCapturaFilas');
    tb.innerHTML = captura.filas.map(function (f) {
      return '<tr class="border-t border-slate-100" data-fila="' + f.id + '"><td class="p-2"><input data-campo="texto" list="' + cfg.lista + '" autocomplete="off" value="' + esc(f.texto) + '" class="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm" placeholder="Escribe para buscar"></td>' +
        '<td class="p-2 text-[11px] text-slate-600" data-info>' + infoFila(f) + '</td>' +
        '<td class="p-2"><input data-campo="qty" type="number" min="0" step="any" value="' + esc(f.qty) + '" class="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"></td>' +
        '<td class="p-2"><button type="button" data-quitar class="rounded bg-rose-100 px-2 py-1 text-rose-700" title="Quitar fila">✕</button></td></tr>';
    }).join('');
    tb.querySelectorAll('tr[data-fila]').forEach(function (tr) {
      var f = captura.filas.filter(function (x) { return String(x.id) === tr.getAttribute('data-fila'); })[0];
      tr.querySelector('[data-campo="texto"]').addEventListener('input', function (e) { f.texto = e.target.value; tr.querySelector('[data-info]').innerHTML = infoFila(f); });
      tr.querySelector('[data-campo="texto"]').addEventListener('change', function (e) {
        var p = captura.modo === 'reinicio' ? resolverMarly(e.target.value) : resolverCatalogo(e.target.value);
        if (p) { f.texto = etiqueta(p); e.target.value = f.texto; }
        tr.querySelector('[data-info]').innerHTML = infoFila(f);
      });
      tr.querySelector('[data-campo="qty"]').addEventListener('input', function (e) { f.qty = e.target.value; });
      tr.querySelector('[data-quitar]').addEventListener('click', function () { captura.filas = captura.filas.filter(function (x) { return x !== f; }); pintarCaptura(); });
    });
  }

  function leerCaptura() {
    var modo = captura.modo, errores = [], items = {}, orden = [];
    captura.filas.forEach(function (f, i) {
      var texto = String(f.texto || '').trim(), qtyTxt = String(f.qty == null ? '' : f.qty).trim();
      if (!texto && !qtyTxt) return;
      if (modo === 'global' && texto && !qtyTxt) return; // fila precargada sin cantidad: no se incluye
      var p = modo === 'reinicio' ? resolverMarly(texto) : resolverCatalogo(texto);
      if (!p) { errores.push('Fila ' + (i + 1) + ': "' + texto + '" ' + (modo === 'reinicio' ? 'no está en el inventario de Marly DAF.' : 'no está en el Catálogo.')); return; }
      var q = num(qtyTxt);
      if (!isFinite(q) || q < 0) { errores.push('Fila ' + (i + 1) + ': la cantidad está vacía o no es válida.'); return; }
      if (modo === 'entrada' && q === 0) return;
      var key = claveProducto(p);
      if (items[key]) {
        if (modo === 'reinicio') { errores.push('"' + p.desc + '" aparece más de una vez.'); return; }
        items[key].qty += q;
      } else {
        items[key] = { key: key, code: String(p.code || '').trim(), cat: String(p.cat || 'SIN CATEGORÍA').trim(), desc: String(p.desc || '').trim(), unit: String(p.unit || '').trim(), qty: q };
        orden.push(key);
      }
    });
    return { errores: errores, items: orden.map(function (k) { return items[k]; }) };
  }

  async function guardarCaptura() {
    var modo = captura.modo;
    var r = leerCaptura();
    if (r.errores.length) { alert(r.errores.join('\n')); return; }
    if (!r.items.length) { alert('No hay productos con cantidad para guardar.'); return; }
    var nota = ($('marlyCapturaNota') || {}).value || '';
    var boton = $('marlyCapturaGuardar');
    if (modo === 'global') return ejecutarGlobal(r.items, nota);
    var pregunta = { inicial: '¿Crear el inventario de Marly DAF con ' + r.items.length + ' producto(s)?', entrada: '¿Sumar entradas a ' + r.items.length + ' producto(s)?', reinicio: '¿Reiniciar la existencia de ' + r.items.length + ' producto(s)?' }[modo];
    if (!confirm(pregunta)) return;
    boton.disabled = true;
    try {
      var res = await mutar(function (s) {
        var ahora = new Date().toISOString();
        if (modo === 'inicial') {
          if (s.ciclo) throw new Error('Otro equipo ya creó el inventario de Marly DAF. Cierra esta ventana para verlo.');
          s.ciclo = { id: nuevoId('marlyciclo'), iniciadoEn: ahora, iniciadoPor: usuario(), nota: nota, productos: r.items.map(function (x) { return { key: x.key, code: x.code, cat: x.cat, desc: x.desc, unit: x.unit, inicial: x.qty }; }), movimientos: [], salidas: [] };
          return;
        }
        if (!s.ciclo) throw new Error('El inventario de Marly DAF ya no existe (otro equipo hizo una actualización global).');
        var existentes = {};
        s.ciclo.productos.forEach(function (p) { existentes[p.key] = p; });
        if (modo === 'entrada') {
          r.items.forEach(function (x) { if (!existentes[x.key]) { s.ciclo.productos.push({ key: x.key, code: x.code, cat: x.cat, desc: x.desc, unit: x.unit, inicial: 0 }); existentes[x.key] = true; } });
        } else {
          var faltan = r.items.filter(function (x) { return !existentes[x.key]; });
          if (faltan.length) throw new Error('Ya no están en el inventario: ' + faltan.map(function (x) { return x.desc; }).join(', '));
        }
        s.ciclo.movimientos.push({ id: nuevoId('marlymov'), at: ahora, tipo: modo, usuario: usuario(), nota: nota, items: r.items.map(function (x) { return { key: x.key, desc: x.desc, qty: x.qty }; }) });
      });
      cerrar('marlyCapturaModal');
      render();
      var txt = { inicial: 'Inventario de Marly DAF creado', entrada: 'Entradas sumadas', reinicio: 'Cantidades reiniciadas' }[modo];
      setEstado(txt + (res.synced ? ' y sincronizado.' : ' solo en este equipo (sin carpeta enlazada).'), !res.synced);
      auditar(txt, r.items.length + ' producto(s)' + (nota ? '; ' + nota : ''));
    } catch (e) {
      alert(e.message || 'No se pudo guardar.');
      await refrescar();
    } finally { if (boton) boton.disabled = false; }
  }

  /* ---------------- Actualizar información ---------------- */
  function abrirActualizar() {
    if (!puedeEditar()) return;
    if (!(estado && estado.ciclo)) { alert('Primero crea el inventario de Marly DAF.'); return; }
    var op = function (accion, icono, color, titulo, texto) {
      return '<button type="button" data-accion="' + accion + '" class="w-full rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-rose-300 hover:bg-rose-50"><span class="inline-flex h-10 w-10 items-center justify-center rounded-lg ' + color + '"><i class="fas ' + icono + ' text-lg"></i></span><strong class="mt-2 block text-sm text-slate-900">' + titulo + '</strong><span class="mt-1 block text-xs text-slate-500">' + texto + '</span></button>';
    };
    var m = modal('marlyActualizarModal', 'Actualizar información',
      '<div class="grid grid-cols-1 gap-3 md:grid-cols-3">' +
      op('entrada', 'fa-plus', 'bg-emerald-100 text-emerald-800', 'Añadir más producto', 'Suma cantidades a productos existentes o agrega productos nuevos del Catálogo.') +
      op('reinicio', 'fa-rotate-left', 'bg-amber-100 text-amber-800', 'Reiniciar cantidad', 'Reemplaza la existencia de uno o varios productos por la cantidad que indiques.') +
      op('global', 'fa-box-archive', 'bg-rose-100 text-rose-800', 'Actualización global', 'Muestra el sobrante, lo pasa al Inventario General, archiva este ciclo con sus salidas e inicia uno nuevo.') +
      '</div>', BTN_CANCELAR('marlyActualizarModal', 'Cerrar'), 'max-w-4xl');
    m.querySelectorAll('[data-accion]').forEach(function (b) {
      b.onclick = function () { cerrar('marlyActualizarModal'); var a = b.getAttribute('data-accion'); if (a === 'global') { globalAutorizada = false; abrirGlobal(); } else abrirCaptura(a); };
    });
  }

  /* ---------------- Actualización global: paso 1 (sobrante) ---------------- */
  function generalCargado() {
    try { var g = window.SistemaAlmacenInventarios && window.SistemaAlmacenInventarios.getGeneral(); return !!(g && g.loadedAt); } catch (e) { return false; }
  }
  function enCatalogo(f) {
    var cat = catalogo();
    var code = String(f.code || '').trim().toUpperCase();
    if (code && cat.some(function (x) { return String(x.code || '').trim().toUpperCase() === code; })) return true;
    return cat.some(function (x) { return norm(x.desc) === norm(f.desc); });
  }
  function clasificarSobrante(filas) {
    return filas.map(function (f) {
      var pasa = f.existencia >= 1 && enCatalogo(f);
      var motivo = f.existencia >= 1 ? (pasa ? 'Se sumará al Inventario General · ' + (f.cat || 'SIN CATEGORÍA') : 'No está en el Catálogo: no se puede pasar') : 'No se toma en cuenta (0 o menos)';
      return { f: f, pasa: pasa, motivo: motivo };
    });
  }

  async function abrirGlobal() {
    if (!puedeEditar()) return;
    try { if (window.SistemaAlmacenInventarios) await window.SistemaAlmacenInventarios.refresh(); } catch (e) { console.warn(e); }
    await cargar();
    if (!estado.ciclo) { alert('No hay un ciclo activo para archivar.'); render(); return; }
    var lista = clasificarSobrante(calcular(estado.ciclo));
    var pasan = lista.filter(function (x) { return x.pasa; });
    var hayGeneral = generalCargado();
    var salidas = (estado.ciclo.salidas || []).filter(function (s) { return !s.cancelada; }).length;
    var porCat = {};
    pasan.forEach(function (x) { var c = x.f.cat || 'SIN CATEGORÍA'; porCat[c] = (porCat[c] || 0) + 1; });
    var m = modal('marlyGlobalModal', 'Actualización global · sobrante del ciclo',
      '<p class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950"><strong>Paso 1 de 2.</strong> Este es el producto que sobró en el ciclo iniciado el ' + esc(fecha(estado.ciclo.iniciadoEn)) + ' (' + salidas + ' salida(s)). Los productos con <strong>1 o más</strong> se <strong>sumarán</strong> a las cantidades ya existentes del Inventario General, en su categoría. Los de 0 o menos no se toman en cuenta.</p>' +
      (hayGeneral ? '' : '<p class="rounded-lg border border-rose-300 bg-rose-50 p-3 text-xs font-bold text-rose-900">El Inventario General todavía no tiene carga inicial, por lo que no se puede pasar el sobrante. Crea primero el Inventario General (Base de Datos → Inventarios).</p>') +
      '<div class="grid grid-cols-1 gap-2 sm:grid-cols-3">' +
      tile('Productos del ciclo', lista.length, 'border-slate-200 bg-white', 'text-slate-500', 'text-slate-800') +
      tile('Pasarán al Inventario General', pasan.length, 'border-emerald-200 bg-emerald-50', 'text-emerald-700', 'text-emerald-900') +
      tile('No se toman en cuenta', lista.length - pasan.length, 'border-slate-200 bg-slate-50', 'text-slate-500', 'text-slate-700') + '</div>' +
      (pasan.length ? '<p class="text-[11px] text-slate-600"><strong>Por categoría:</strong> ' + Object.keys(porCat).sort().map(function (c) { return esc(c) + ' (' + porCat[c] + ')'; }).join(' · ') + '</p>' : '') +
      '<div class="max-h-[45vh] overflow-auto rounded-xl border border-slate-200"><table class="w-full text-left text-xs"><thead class="sticky top-0 bg-slate-100 text-[10px] uppercase text-slate-600"><tr><th class="p-2">Categoría</th><th class="p-2">Descripción</th><th class="p-2">Unidad</th><th class="p-2 text-right">Sobrante</th><th class="p-2">Destino</th></tr></thead><tbody>' +
      lista.map(function (x) {
        return '<tr class="border-t border-slate-100 ' + (x.pasa ? 'bg-emerald-50/60' : 'text-slate-400') + '"><td class="p-2">' + esc(x.f.cat) + '</td><td class="p-2 font-semibold">' + esc(x.f.desc) + '</td><td class="p-2">' + esc(x.f.unit || '—') + '</td><td class="p-2 text-right font-black">' + fmt(x.f.existencia) + '</td><td class="p-2 text-[11px] ' + (x.pasa ? 'font-bold text-emerald-800' : '') + '">' + esc(x.motivo) + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<label class="block max-w-xs text-xs font-bold text-slate-600">Contraseña de autorización<input id="marlyGlobalClave" type="password" autocomplete="off" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"></label>',
      BTN_CANCELAR('marlyGlobalModal') +
      '<button type="button" id="marlyGlobalImprimir" class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-bold text-slate-700"><i class="fas fa-print mr-1"></i>Imprimir sobrante</button>' +
      '<button type="button" id="marlyGlobalSeguir" ' + (hayGeneral ? '' : 'disabled') + ' class="rounded-lg bg-rose-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-40"><i class="fas fa-arrow-right mr-1"></i>Continuar: capturar nuevo inventario</button>', 'max-w-5xl');
    $('marlyGlobalImprimir').onclick = function () { imprimir(docSobrante(estado.ciclo, lista)); };
    $('marlyGlobalSeguir').onclick = function () {
      if (!claveOk($('marlyGlobalClave').value)) { alert('Contraseña incorrecta.'); $('marlyGlobalClave').focus(); return; }
      globalAutorizada = true;
      cerrar('marlyGlobalModal');
      abrirCaptura('global', calcular(estado.ciclo));
    };
    setTimeout(function () { var c = $('marlyGlobalClave'); if (c) c.focus(); }, 50);
    void m;
  }

  /* ---------------- Actualización global: paso 2 (ejecutar) ---------------- */
  async function ejecutarGlobal(nuevos, nota) {
    if (!globalAutorizada) { alert('La actualización global no está autorizada.'); return; }
    if (!confirm('Se pasará el sobrante (1 o más) al Inventario General, se archivará el ciclo actual con sus salidas y se iniciará un ciclo nuevo con ' + nuevos.length + ' producto(s).\n\n¿Continuar?')) return;
    var boton = $('marlyCapturaGuardar');
    if (boton) boton.disabled = true;
    setEstado('Realizando la actualización global…');
    try {
      if (!window.SistemaAlmacenInventarios || typeof window.SistemaAlmacenInventarios.addEntries !== 'function') throw new Error('El módulo de Inventarios no está disponible.');
      // 1) Estado fresco del disco y sobrante real en este momento.
      var s = JSON.parse(JSON.stringify(await cargar()));
      if (!s.ciclo) throw new Error('El ciclo ya fue archivado desde otro equipo.');
      var viejo = s.ciclo;
      var lista = clasificarSobrante(calcular(viejo));
      var pasan = lista.filter(function (x) { return x.pasa; });
      var cerradoEn = new Date().toISOString();
      var dl = new Date(cerradoEn), d2 = function (n) { return String(n).padStart(2, '0'); };
      var sello = dl.getFullYear() + d2(dl.getMonth() + 1) + d2(dl.getDate()) + '_' + d2(dl.getHours()) + d2(dl.getMinutes()) + d2(dl.getSeconds());
      var nombre = 'ciclo_' + sello;
      var traspaso = pasan.map(function (x) { return { code: x.f.code, cat: x.f.cat, desc: x.f.desc, unit: x.f.unit, qty: x.f.existencia }; });
      var registro = { schemaVersion: 1, tipo: 'ciclo_marly_daf', ciclo: viejo, cerradoEn: cerradoEn, cerradoPor: usuario(), nota: nota, existenciasFinales: lista.map(function (x) { return { code: x.f.code, cat: x.f.cat, desc: x.f.desc, unit: x.f.unit, inicial: x.f.inicial, entradas: x.f.entradas, salidas: x.f.salidas, existencia: x.f.existencia, destino: x.motivo } }), traspasoInventarioGeneral: traspaso };
      // 2) Archivo del ciclo (JSON + documento imprimible).
      await escribirEnArchivo(nombre + '.json', JSON.stringify(registro, null, 2));
      await escribirEnArchivo(nombre + '.html', docArchivo(registro));
      // 3) Sobrante → Inventario General (se suma a lo existente).
      var resInv = { count: 0, synced: true };
      if (traspaso.length) resInv = await window.SistemaAlmacenInventarios.addEntries(traspaso, { source: 'papeleria_marly_daf', sourceFile: nombre + '.json', note: 'Sobrante de ' + TITULO + ' (ciclo del ' + fechaCorta(viejo.iniciadoEn) + ' al ' + fechaCorta(cerradoEn) + ')' });
      // 4) Ciclo nuevo sin salidas.
      s.archivos = (s.archivos || []).concat([{ id: viejo.id, archivo: nombre + '.json', html: nombre + '.html', iniciadoEn: viejo.iniciadoEn, cerradoEn: cerradoEn, cerradoPor: usuario(), productos: (viejo.productos || []).length, salidas: (viejo.salidas || []).filter(function (x) { return !x.cancelada; }).length, traspasados: traspaso.length }]);
      s.ciclo = { id: nuevoId('marlyciclo'), iniciadoEn: new Date().toISOString(), iniciadoPor: usuario(), nota: nota, cicloAnterior: viejo.id, productos: nuevos.map(function (x) { return { key: x.key, code: x.code, cat: x.cat, desc: x.desc, unit: x.unit, inicial: x.qty }; }), movimientos: [], salidas: [] };
      var g = await guardar(s);
      globalAutorizada = false;
      cerrar('marlyCapturaModal');
      render();
      setEstado('Actualización global terminada: ' + traspaso.length + ' producto(s) sumados al Inventario General; ciclo archivado como ' + nombre + '.' + (g.synced && resInv.synced ? '' : ' Atención: parte de la información quedó solo en este equipo.'), !(g.synced && resInv.synced));
      auditar('Actualización global', 'Ciclo archivado ' + nombre + '; ' + traspaso.length + ' producto(s) sumados al Inventario General; nuevo ciclo con ' + nuevos.length + ' producto(s).');
      alert('Actualización global terminada.\n\n• Sobrante sumado al Inventario General: ' + traspaso.length + ' producto(s).\n• Ciclo anterior archivado: ' + CARPETA + '/' + CARPETA_ARCHIVO + '/' + nombre + '.html\n• Nuevo ciclo: ' + nuevos.length + ' producto(s), sin salidas.');
    } catch (e) {
      console.error(e);
      alert('No se pudo completar la actualización global: ' + (e.message || e));
      setEstado('La actualización global no se completó: ' + (e.message || e), true);
    } finally { if (boton) boton.disabled = false; }
  }

  /* ---------------- Nota de salida interna ---------------- */
  var salida = null;
  function abrirSalida() {
    if (!puedeEditar()) { alert('Solo ADMIN y ALMACEN pueden registrar salidas.'); return; }
    if (!(estado && estado.ciclo)) { alert('Primero crea el inventario de Marly DAF.'); return; }
    datalistMarly();
    salida = { filas: [{ id: ++filaSeq, texto: '', qty: '' }, { id: ++filaSeq, texto: '', qty: '' }, { id: ++filaSeq, texto: '', qty: '' }] };
    modal('marlySalidaModal', 'Nota de salida interna · folio ' + folioTexto(estado.folioSiguiente || 1) + ' (provisional)',
      '<p class="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-950">Esta nota descuenta solo del inventario de Marly DAF. No se registra en el Historial ni genera archivos; al guardarla podrás imprimirla.</p>' +
      '<div class="grid grid-cols-1 gap-3 md:grid-cols-3">' +
      '<label class="block text-xs font-bold text-slate-600">Entregado a *<input id="marlySalEntregado" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Nombre de quien recibe"></label>' +
      '<label class="block text-xs font-bold text-slate-600">Área / Departamento<input id="marlySalArea" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"></label>' +
      '<label class="block text-xs font-bold text-slate-600">Concepto / Observaciones<input id="marlySalConcepto" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"></label></div>' +
      '<div class="overflow-auto rounded-xl border border-slate-200"><table class="w-full text-left text-xs"><thead class="bg-slate-100 text-[10px] uppercase text-slate-600"><tr><th class="p-2">Producto (inventario de Marly DAF)</th><th class="p-2">Unidad · Existencia</th><th class="p-2 w-28">Cantidad</th><th class="p-2 w-10"></th></tr></thead><tbody id="marlySalFilas"></tbody></table></div>' +
      '<button type="button" id="marlySalMas" class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700"><i class="fas fa-plus mr-1"></i>Añadir partida</button>',
      BTN_CANCELAR('marlySalidaModal') + '<button type="button" id="marlySalGuardar" class="rounded-lg bg-rose-700 px-4 py-2 text-xs font-bold text-white"><i class="fas fa-save mr-1"></i>Guardar e imprimir</button>', 'max-w-5xl');
    $('marlySalMas').onclick = function () { salida.filas.push({ id: ++filaSeq, texto: '', qty: '' }); pintarSalida(); };
    $('marlySalGuardar').onclick = guardarSalida;
    pintarSalida();
    setTimeout(function () { $('marlySalEntregado').focus(); }, 50);
  }
  function infoSalida(f) {
    if (!String(f.texto).trim()) return '<span class="text-slate-400">—</span>';
    var p = resolverMarly(f.texto);
    if (!p) return '<span class="font-bold text-rose-700">No está en el inventario de Marly DAF</span>';
    var r = calcular(estado.ciclo).filter(function (x) { return x.key === p.key; })[0];
    var ex = r ? r.existencia : 0;
    return esc(p.unit || '—') + ' · <strong class="' + (ex > 0 ? 'text-emerald-800' : 'text-rose-700') + '">Existencia: ' + fmt(ex) + '</strong>';
  }
  function pintarSalida() {
    var tb = $('marlySalFilas');
    tb.innerHTML = salida.filas.map(function (f) {
      return '<tr class="border-t border-slate-100" data-fila="' + f.id + '"><td class="p-2"><input data-campo="texto" list="marlyListaInventario" autocomplete="off" value="' + esc(f.texto) + '" class="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm" placeholder="Escribe para buscar"></td><td class="p-2 text-[11px] text-slate-600" data-info>' + infoSalida(f) + '</td>' +
        '<td class="p-2"><input data-campo="qty" type="number" min="0" step="any" value="' + esc(f.qty) + '" class="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"></td><td class="p-2"><button type="button" data-quitar class="rounded bg-rose-100 px-2 py-1 text-rose-700" title="Quitar">✕</button></td></tr>';
    }).join('');
    tb.querySelectorAll('tr[data-fila]').forEach(function (tr) {
      var f = salida.filas.filter(function (x) { return String(x.id) === tr.getAttribute('data-fila'); })[0];
      var inp = tr.querySelector('[data-campo="texto"]');
      inp.addEventListener('input', function () { f.texto = inp.value; tr.querySelector('[data-info]').innerHTML = infoSalida(f); });
      inp.addEventListener('change', function () { var p = resolverMarly(inp.value); if (p) { f.texto = etiqueta(p); inp.value = f.texto; } tr.querySelector('[data-info]').innerHTML = infoSalida(f); });
      tr.querySelector('[data-campo="qty"]').addEventListener('input', function (e) { f.qty = e.target.value; });
      tr.querySelector('[data-quitar]').addEventListener('click', function () { salida.filas = salida.filas.filter(function (x) { return x !== f; }); pintarSalida(); });
    });
  }
  async function guardarSalida() {
    var entregado = $('marlySalEntregado').value.trim();
    if (!entregado) { alert('Indica a quién se entrega.'); $('marlySalEntregado').focus(); return; }
    var errores = [], partidas = {}, orden = [];
    salida.filas.forEach(function (f, i) {
      var t = String(f.texto || '').trim(), qt = String(f.qty == null ? '' : f.qty).trim();
      if (!t && !qt) return;
      var p = resolverMarly(t);
      if (!p) { errores.push('Partida ' + (i + 1) + ': "' + t + '" no está en el inventario de Marly DAF.'); return; }
      var q = num(qt);
      if (!isFinite(q) || q <= 0) { errores.push('Partida ' + (i + 1) + ': cantidad no válida.'); return; }
      if (partidas[p.key]) partidas[p.key].qty += q;
      else { partidas[p.key] = { key: p.key, code: p.code, cat: p.cat, desc: p.desc, unit: p.unit, qty: q }; orden.push(p.key); }
    });
    if (errores.length) { alert(errores.join('\n')); return; }
    if (!orden.length) { alert('Añade al menos una partida.'); return; }
    var lista = orden.map(function (k) { return partidas[k]; });
    var boton = $('marlySalGuardar');
    boton.disabled = true;
    try {
      var res = await mutar(function (s) {
        if (!s.ciclo) throw new Error('El ciclo fue archivado desde otro equipo.');
        var ex = {};
        calcular(s.ciclo).forEach(function (r) { ex[r.key] = r.existencia; });
        var falta = lista.filter(function (x) { return !(x.key in ex) || x.qty > ex[x.key]; });
        if (falta.length) throw new Error('Existencia insuficiente:\n' + falta.map(function (x) { return '• ' + x.desc + ': pides ' + fmt(x.qty) + ', hay ' + fmt(ex[x.key] || 0); }).join('\n'));
        var n = s.folioSiguiente || 1;
        s.folioSiguiente = n + 1;
        var reg = { id: nuevoId('marlysal'), folio: folioTexto(n), at: new Date().toISOString(), usuario: usuario(), entregadoA: entregado, area: $('marlySalArea').value.trim(), concepto: $('marlySalConcepto').value.trim(), partidas: lista };
        s.ciclo.salidas.push(reg);
        return reg;
      });
      cerrar('marlySalidaModal');
      render();
      setEstado('Nota ' + res.resultado.folio + ' guardada' + (res.synced ? ' y sincronizada.' : ' solo en este equipo.'), !res.synced);
      auditar('Nota de salida ' + res.resultado.folio, lista.length + ' partida(s); entregado a ' + entregado);
      imprimir(docNota(res.resultado));
    } catch (e) {
      alert(e.message || 'No se pudo guardar la salida.');
      await cargar(); datalistMarly(); pintarSalida();
    } finally { boton.disabled = false; }
  }

  /* ---------------- Salidas del ciclo ---------------- */
  async function abrirSalidas() {
    await cargar();
    var ciclo = estado.ciclo;
    if (!ciclo) { alert('No hay un ciclo activo.'); return; }
    var sal = (ciclo.salidas || []).slice().reverse();
    var m = modal('marlySalidasModal', 'Salidas del ciclo actual',
      '<p class="text-xs text-slate-600">Ciclo iniciado el ' + esc(fecha(ciclo.iniciadoEn)) + '. Estas salidas son internas: al hacer una actualización global se archivan junto con el ciclo.</p>' +
      (sal.length ? '<div class="max-h-[60vh] overflow-auto rounded-xl border border-slate-200"><table class="w-full text-left text-xs"><thead class="sticky top-0 bg-slate-100 text-[10px] uppercase text-slate-600"><tr><th class="p-2">Folio</th><th class="p-2">Fecha</th><th class="p-2">Entregado a</th><th class="p-2">Área</th><th class="p-2 text-right">Partidas</th><th class="p-2">Estado</th><th class="p-2"></th></tr></thead><tbody>' +
        sal.map(function (s) {
          return '<tr class="border-t border-slate-100 ' + (s.cancelada ? 'text-slate-400 line-through' : '') + '"><td class="p-2 font-black">' + esc(s.folio) + '</td><td class="p-2">' + esc(fecha(s.at)) + '</td><td class="p-2">' + esc(s.entregadoA) + '</td><td class="p-2">' + esc(s.area || '—') + '</td><td class="p-2 text-right">' + (s.partidas || []).length + '</td>' +
            '<td class="p-2 no-underline">' + (s.cancelada ? '<span class="rounded bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600">CANCELADA</span>' : '<span class="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">VIGENTE</span>') + '</td>' +
            '<td class="p-2 whitespace-nowrap"><button type="button" data-imp="' + esc(s.id) + '" class="rounded bg-slate-800 px-2 py-1 text-[10px] font-bold text-white"><i class="fas fa-print"></i> Imprimir</button>' + (!s.cancelada && puedeEditar() ? ' <button type="button" data-can="' + esc(s.id) + '" class="rounded bg-rose-100 px-2 py-1 text-[10px] font-bold text-rose-800">Cancelar</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">Todavía no hay salidas en este ciclo.</div>'),
      BTN_CANCELAR('marlySalidasModal', 'Cerrar') + (sal.length ? '<button type="button" id="marlySalidasRelacion" class="rounded-lg bg-slate-800 px-4 py-2 text-xs font-bold text-white"><i class="fas fa-print mr-1"></i>Imprimir relación de salidas</button>' : ''), 'max-w-5xl');
    m.querySelectorAll('[data-imp]').forEach(function (b) { b.onclick = function () { var s = sal.filter(function (x) { return x.id === b.getAttribute('data-imp'); })[0]; if (s) imprimir(docNota(s)); }; });
    m.querySelectorAll('[data-can]').forEach(function (b) { b.onclick = function () { cancelarSalida(b.getAttribute('data-can')); }; });
    if ($('marlySalidasRelacion')) $('marlySalidasRelacion').onclick = function () { imprimir(docRelacion(ciclo)); };
  }
  async function cancelarSalida(id) {
    var clave = prompt('Contraseña de autorización para cancelar la nota:');
    if (clave == null) return;
    if (!claveOk(clave)) { alert('Contraseña incorrecta.'); return; }
    var motivo = prompt('Motivo de la cancelación:') || '';
    try {
      var res = await mutar(function (s) {
        var x = s.ciclo && (s.ciclo.salidas || []).filter(function (y) { return y.id === id; })[0];
        if (!x) throw new Error('La nota ya no está en el ciclo actual.');
        x.cancelada = true; x.canceladaEn = new Date().toISOString(); x.canceladaPor = usuario(); x.motivo = motivo;
        return x;
      });
      render();
      auditar('Canceló nota ' + res.resultado.folio, motivo);
      abrirSalidas();
    } catch (e) { alert(e.message || 'No se pudo cancelar.'); }
  }

  /* ---------------- Ciclos archivados ---------------- */
  async function abrirArchivo() {
    await cargar();
    var lista = (estado.archivos || []).slice().reverse();
    var m = modal('marlyArchivoModal', 'Ciclos archivados',
      '<p class="text-xs text-slate-600">Cada actualización global guarda el ciclo anterior con su inventario, entradas, salidas y el sobrante enviado al Inventario General en BASE_DATOS/' + CARPETA + '/' + CARPETA_ARCHIVO + '.</p>' +
      (lista.length ? '<div class="space-y-2">' + lista.map(function (a) {
        return '<div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3"><div><p class="text-sm font-black text-slate-800">' + esc(fechaCorta(a.iniciadoEn)) + ' → ' + esc(fechaCorta(a.cerradoEn)) + '</p><p class="text-[11px] text-slate-500">' + a.productos + ' producto(s) · ' + a.salidas + ' salida(s) · ' + a.traspasados + ' pasados al Inventario General · cerró ' + esc(a.cerradoPor || '') + '</p></div>' +
          '<button type="button" data-ver="' + esc(a.html) + '" class="rounded-lg bg-slate-800 px-3 py-2 text-xs font-bold text-white"><i class="fas fa-print mr-1"></i>Ver / imprimir</button></div>';
      }).join('') + '</div>' : '<div class="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">Aún no hay ciclos archivados.</div>'),
      BTN_CANCELAR('marlyArchivoModal', 'Cerrar'), 'max-w-3xl');
    m.querySelectorAll('[data-ver]').forEach(function (b) {
      b.onclick = async function () {
        try { imprimir(await leerDeArchivo(b.getAttribute('data-ver'))); } catch (e) { alert('No se pudo abrir el archivo: ' + (e.message || e)); }
      };
    });
  }

  /* ================================================================ */
  /* Documentos imprimibles                                            */
  /* ================================================================ */
  var CSS = '*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#1e293b;margin:0;padding:0;font-size:11px;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
    '@page{size:letter portrait;margin:0.45in}h1{font-size:16px;margin:0}h2{font-size:12px;margin:16px 0 6px;color:#881337;border-bottom:2px solid #fecdd3;padding-bottom:3px}' +
    '.cab{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:3px solid #881337;padding-bottom:8px;margin-bottom:10px}.cab small{color:#64748b}.folio{font-size:18px;font-weight:900;color:#881337}' +
    'table{width:100%;border-collapse:collapse;margin-top:6px}th{background:#f1f5f9;font-size:9px;text-transform:uppercase;text-align:left;padding:5px;border:1px solid #cbd5e1}td{padding:4px 5px;border:1px solid #e2e8f0;vertical-align:top}.num{text-align:right;font-variant-numeric:tabular-nums}' +
    '.datos{display:grid;grid-template-columns:1fr 1fr;gap:4px 16px;margin:8px 0}.datos b{color:#475569}.firmas{display:flex;gap:40px;margin-top:60px}.firmas div{flex:1;border-top:1px solid #334155;text-align:center;padding-top:4px}' +
    '.nota{margin-top:10px;font-size:9px;color:#64748b}.ok{background:#ecfdf5}.gris{color:#94a3b8}.cancel{color:#94a3b8;text-decoration:line-through}.salto{page-break-inside:avoid}';
  function doc(titulo, cuerpo) {
    return '<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>' + esc(titulo) + '</title><style>' + CSS + '</style></head><body>' + cuerpo + '</body></html>';
  }
  function cab(titulo, sub, derecha) {
    return '<div class="cab"><div><small>ALMACÉN CENTRAL · ' + esc(TITULO.toUpperCase()) + '</small><h1>' + esc(titulo) + '</h1><small>' + esc(sub || '') + '</small></div><div style="text-align:right">' + (derecha || '') + '</div></div>';
  }
  function tablaPartidas(partidas) {
    return '<table><thead><tr><th style="width:28px">#</th><th>Código</th><th>Descripción</th><th>Unidad</th><th class="num">Cantidad</th></tr></thead><tbody>' +
      (partidas || []).map(function (p, i) { return '<tr><td>' + (i + 1) + '</td><td>' + esc(p.code || '—') + '</td><td>' + esc(p.desc) + '</td><td>' + esc(p.unit || '—') + '</td><td class="num"><b>' + fmt(p.qty) + '</b></td></tr>'; }).join('') + '</tbody></table>';
  }
  function docNota(s) {
    return doc('Nota ' + s.folio,
      cab('Nota de salida interna', 'Impreso el ' + new Date().toLocaleString('es-MX'), '<div class="folio">' + esc(s.folio) + '</div><small>' + esc(fecha(s.at)) + '</small>' + (s.cancelada ? '<div style="color:#be123c;font-weight:900">CANCELADA</div>' : '')) +
      '<div class="datos"><div><b>Entregado a:</b> ' + esc(s.entregadoA) + '</div><div><b>Área / Departamento:</b> ' + esc(s.area || '—') + '</div><div><b>Concepto:</b> ' + esc(s.concepto || '—') + '</div><div><b>Registró:</b> ' + esc(s.usuario || '—') + '</div></div>' +
      tablaPartidas(s.partidas) +
      '<div class="firmas"><div>Entrega</div><div>Recibe: ' + esc(s.entregadoA) + '</div></div>' +
      '<p class="nota">Documento interno de ' + esc(TITULO) + '. No forma parte del Historial de Notas de Salida del almacén.</p>');
  }
  function tablaInventario(filas) {
    return '<table><thead><tr><th>Categoría</th><th>Código</th><th>Descripción</th><th>Unidad</th><th class="num">Inicial</th><th class="num">Entradas</th><th class="num">Salidas</th><th class="num">Existencia</th></tr></thead><tbody>' +
      filas.map(function (f) { return '<tr><td>' + esc(f.cat) + '</td><td>' + esc(f.code || '—') + '</td><td>' + esc(f.desc) + '</td><td>' + esc(f.unit || '—') + '</td><td class="num">' + fmt(f.inicial) + '</td><td class="num">' + fmt(f.entradas) + '</td><td class="num">' + fmt(f.salidas) + '</td><td class="num"><b>' + fmt(f.existencia) + '</b></td></tr>'; }).join('') + '</tbody></table>';
  }
  function docInventario(ciclo) {
    return doc('Inventario ' + TITULO, cab('Inventario', 'Ciclo iniciado el ' + fecha(ciclo.iniciadoEn), '<small>Impreso el<br>' + esc(new Date().toLocaleString('es-MX')) + '</small>') + tablaInventario(calcular(ciclo)));
  }
  function docRelacion(ciclo) {
    var sal = (ciclo.salidas || []);
    return doc('Relación de salidas ' + TITULO, cab('Relación de salidas internas', 'Ciclo iniciado el ' + fecha(ciclo.iniciadoEn), '<small>Impreso el<br>' + esc(new Date().toLocaleString('es-MX')) + '</small>') +
      '<table><thead><tr><th>Folio</th><th>Fecha</th><th>Entregado a</th><th>Área</th><th>Producto</th><th>Unidad</th><th class="num">Cantidad</th></tr></thead><tbody>' +
      sal.map(function (s) {
        return (s.partidas || []).map(function (p, i) { return '<tr class="' + (s.cancelada ? 'cancel' : '') + '"><td>' + (i ? '' : '<b>' + esc(s.folio) + '</b>' + (s.cancelada ? ' (cancelada)' : '')) + '</td><td>' + (i ? '' : esc(fecha(s.at))) + '</td><td>' + (i ? '' : esc(s.entregadoA)) + '</td><td>' + (i ? '' : esc(s.area || '—')) + '</td><td>' + esc(p.desc) + '</td><td>' + esc(p.unit || '—') + '</td><td class="num">' + fmt(p.qty) + '</td></tr>'; }).join('');
      }).join('') + '</tbody></table>');
  }
  function tablaSobrante(lista) {
    return '<table><thead><tr><th>Categoría</th><th>Código</th><th>Descripción</th><th>Unidad</th><th class="num">Sobrante</th><th>Destino</th></tr></thead><tbody>' +
      lista.map(function (x) { var f = x.f || x; var pasa = x.pasa != null ? x.pasa : false; return '<tr class="' + (pasa ? 'ok' : 'gris') + '"><td>' + esc(f.cat) + '</td><td>' + esc(f.code || '—') + '</td><td>' + esc(f.desc) + '</td><td>' + esc(f.unit || '—') + '</td><td class="num"><b>' + fmt(f.existencia) + '</b></td><td>' + esc(x.motivo || f.destino || '') + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  function docSobrante(ciclo, lista) {
    return doc('Sobrante ' + TITULO, cab('Sobrante del ciclo (vista previa)', 'Ciclo iniciado el ' + fecha(ciclo.iniciadoEn), '<small>Impreso el<br>' + esc(new Date().toLocaleString('es-MX')) + '</small>') + tablaSobrante(lista) +
      '<p class="nota">Los productos con 1 o más se sumarán al Inventario General en su categoría. Los de 0 o menos no se toman en cuenta.</p>');
  }
  function docArchivo(reg) {
    var c = reg.ciclo;
    var filas = reg.existenciasFinales.map(function (f) { return { f: f, pasa: /^Se sumar/.test(f.destino), motivo: f.destino }; });
    return doc('Ciclo archivado ' + TITULO,
      cab('Ciclo archivado', 'Del ' + fecha(c.iniciadoEn) + ' al ' + fecha(reg.cerradoEn), '<small>Cerró: ' + esc(reg.cerradoPor || '—') + '</small>') +
      (reg.nota ? '<p><b>Observaciones:</b> ' + esc(reg.nota) + '</p>' : '') +
      '<h2>Existencias al cierre</h2>' + tablaInventario(reg.existenciasFinales.map(function (f) { return f; })) +
      '<h2>Sobrante enviado al Inventario General (' + reg.traspasoInventarioGeneral.length + ')</h2>' + tablaSobrante(filas.filter(function (x) { return x.pasa; })) +
      '<h2>Entradas y reinicios</h2>' + ((c.movimientos || []).length ? '<table><thead><tr><th>Fecha</th><th>Tipo</th><th>Usuario</th><th>Productos</th><th>Observaciones</th></tr></thead><tbody>' + c.movimientos.map(function (m) { return '<tr><td>' + esc(fecha(m.at)) + '</td><td>' + (m.tipo === 'reinicio' ? 'Reinicio de cantidad' : 'Entrada') + '</td><td>' + esc(m.usuario || '') + '</td><td>' + (m.items || []).map(function (i) { return esc(i.desc) + ': <b>' + fmt(i.qty) + '</b>'; }).join('<br>') + '</td><td>' + esc(m.nota || '') + '</td></tr>'; }).join('') + '</tbody></table>' : '<p class="nota">Sin entradas ni reinicios.</p>') +
      '<h2>Notas de salida del ciclo (' + (c.salidas || []).length + ')</h2>' + ((c.salidas || []).length ? docRelacion(c).replace(/^[\s\S]*?<table>/, '<table>').replace(/<\/body>[\s\S]*$/, '') : '<p class="nota">Sin salidas.</p>'));
  }

  function imprimir(html) {
    var viejo = $('marlyPrintFrame'); if (viejo) viejo.remove();
    var frame = document.createElement('iframe');
    frame.id = 'marlyPrintFrame';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
    document.body.appendChild(frame);
    var d = frame.contentDocument;
    d.open(); d.write(html); d.close();
    var lanzado = false;
    function lanzar() { if (lanzado) return; lanzado = true; setTimeout(function () { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (e) { alert('No se pudo abrir la impresión: ' + (e.message || e)); } }, 150); }
    frame.onload = lanzar;
    setTimeout(lanzar, 600);
    try { if (typeof window.auditRecord === 'function') window.auditRecord('impresion', 'Imprimió documento de ' + TITULO, ''); } catch (e) { /* noop */ }
  }

  /* ================================================================ */
  /* Integración con Base de Datos                                     */
  /* ================================================================ */
  function activarSeccion() {
    document.querySelectorAll('#db-view [id^="dbSection"]').forEach(function (el) { if (el.id !== 'dbSectionMarly') el.classList.add('hidden'); });
    ['tabBtnCatalogo', 'tabBtnInventarios'].forEach(function (id) { var t = $(id); if (t) t.className = TAB_INACTIVO; });
    $('dbSectionMarly').classList.remove('hidden');
    $('tabBtnMarly').className = TAB_ACTIVO;
    var acciones = $('dbActionButtonsContainer');
    if (acciones) acciones.innerHTML = puedeEditar() ? '' : '<span class="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-500"><i class="fas fa-eye mr-1"></i>' + TITULO + ' · solo lectura</span>';
    try { currentDbSection = 'marly'; } catch (e) { /* noop */ }
    refrescar();
  }

  var anterior = window.switchDbSection;
  if (typeof anterior === 'function') {
    window.switchDbSection = function (section) {
      if (section === 'marly') {
        if (!puedeVer()) { alert('Tu rango no tiene acceso a ' + TITULO + '.'); return; }
        asegurarTab(); asegurarSeccion();
        var r = anterior.apply(this, ['catalogo'].concat([].slice.call(arguments, 1)));
        activarSeccion();
        return r;
      }
      var sec = $('dbSectionMarly'); if (sec) sec.classList.add('hidden');
      var tab = $('tabBtnMarly'); if (tab) tab.className = TAB_INACTIVO;
      actualizarVisibilidadTab();
      return anterior.apply(this, arguments);
    };
  }

  var rolAnterior = window.authApplyRoleUI;
  if (typeof rolAnterior === 'function') {
    window.authApplyRoleUI = function () {
      var r = rolAnterior.apply(this, arguments);
      try { actualizarVisibilidadTab(); aplicarPermisos(); } catch (e) { /* noop */ }
      return r;
    };
  }

  function iniciar() { asegurarTab(); asegurarSeccion(); actualizarVisibilidadTab(); }
  iniciar();
  document.addEventListener('DOMContentLoaded', iniciar);

  Object.assign(window, {
    marlyAbrirCaptura: abrirCaptura, marlyAbrirSalida: abrirSalida, marlyAbrirActualizar: abrirActualizar,
    marlyAbrirSalidas: abrirSalidas, marlyAbrirArchivo: abrirArchivo, marlyRender: render,
    marlyImprimirInventario: function () { if (estado && estado.ciclo) imprimir(docInventario(estado.ciclo)); }
  });
  window.SistemaAlmacenMarly = { refrescar: refrescar, estado: function () { return estado ? JSON.parse(JSON.stringify(estado)) : null; }, calcular: function () { return calcular(estado && estado.ciclo); } };
})();
