/*
 * Nota de Salida: "Buscar por folio" y "Añadir partida" al final de la nota.
 *
 *  - Buscar por folio (en el lugar donde estaba "Añadir Partida" en la barra superior):
 *    si existe una nota con ese folio, se muestra en la Nota de Salida en SOLO LECTURA.
 *  - "Autorizar edición" habilita los campos; "Guardar cambios" usa el mismo guardado que
 *    ya existe ("Actualizar Documento"), conservando el folio, la fecha original y por lo
 *    tanto la quincena asignada.
 *  - "Añadir partida" queda debajo de la tabla y solo agrega filas.
 */
(function () {
  'use strict';
  if (window.__notaFolioCargado) return;
  window.__notaFolioCargado = true;

  var modo = null; // { folio, entrada, fecha, fechaDate, quincena, autorizado, guardado, archivoAnterior }

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function auditar(accion, detalle) { try { if (typeof window.auditRecord === 'function') window.auditRecord('cambio', accion, detalle); } catch (e) { /* noop */ } }

  function normalizarFolio(texto) {
    var t = String(texto || '').trim().toUpperCase().replace(/\s+/g, '');
    if (/^\d+$/.test(t)) return t.padStart(4, '0');
    var m = t.match(/^FM-?(\d+)$/);
    if (m) return 'FM-' + m[1].padStart(4, '0');
    return t;
  }

  function fechaDeEntrada(h) {
    var iso = null;
    try { if (window.SistemaAlmacenInventarios && typeof window.SistemaAlmacenInventarios.parseDate === 'function') iso = window.SistemaAlmacenInventarios.parseDate(h); } catch (e) { /* noop */ }
    var d = iso ? new Date(iso) : null;
    if ((!d || isNaN(d.getTime())) && typeof parseParadoresDate === 'function') d = parseParadoresDate(h.fecha);
    if ((!d || isNaN(d.getTime())) && h.fechaISO) d = new Date(h.fechaISO);
    return d && !isNaN(d.getTime()) ? d : null;
  }

  function nombreArchivo(folio, carguese) {
    return folio + '-' + String(carguese || 'GENERAL').replace(/[\/\\:*?"<>|\s]/g, '_') + '.html';
  }

  /* Mientras se consulta una nota guardada, FECHA Y HORA y la quincena muestran los datos
     originales (lo llama updateClock); así el guardado conserva fecha y quincena. */
  window.notaFolioFechaFija = function () {
    if (!modo) return false;
    ['liveDateTime', 'liveDateTime2'].forEach(function (id) { var el = $(id); if (el && el.innerText !== modo.fecha) el.innerText = modo.fecha; });
    if (modo.fechaDate && typeof updateQuincenaWatermarks === 'function') updateQuincenaWatermarks(modo.fechaDate);
    return true;
  };

  function formularioConDatos() {
    var algo = ['cargueseA', 'conceptoS', 'entregadoA'].some(function (id) { return ($(id) && $(id).value.trim()); });
    if (algo) return true;
    for (var i = 1; i <= (typeof rowCount === 'number' ? rowCount : 0); i++) { var d = $('desc-' + i); if (d && d.value.trim()) return true; }
    return false;
  }

  function camposNota() {
    var wrap = $('firstCopyWrapper');
    return wrap ? Array.prototype.slice.call(wrap.querySelectorAll('input, select, textarea')) : [];
  }

  function aplicarBloqueo() {
    var app = $('main-app');
    var bloquear = !!modo && !modo.autorizado;
    if (app) app.classList.toggle('nota-solo-lectura', bloquear);
    camposNota().forEach(function (el) {
      if (bloquear) { if (!el.readOnly) { el.readOnly = true; el.dataset.notaFolioBloqueo = '1'; } }
      else if (el.dataset.notaFolioBloqueo === '1') { el.readOnly = false; delete el.dataset.notaFolioBloqueo; }
    });
    pintarBanner();
  }

  function pintarBanner() {
    var app = $('main-app');
    var banner = $('notaFolioBanner');
    if (!modo) { if (banner) banner.remove(); return; }
    if (!banner && app) {
      banner = document.createElement('div');
      banner.id = 'notaFolioBanner';
      banner.className = 'no-print mb-4 rounded-xl border px-4 py-3 shadow-sm';
      app.insertBefore(banner, app.firstChild);
    }
    if (!banner) return;
    var bloqueada = !modo.autorizado;
    var cancelada = !!modo.entrada.cancelado;
    banner.className = 'no-print mb-4 rounded-xl border px-4 py-3 shadow-sm ' + (bloqueada ? 'border-sky-300 bg-sky-50 text-sky-950' : 'border-amber-300 bg-amber-50 text-amber-950');
    var estado = cancelada ? '<span class="ml-2 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-black uppercase text-rose-800">Cancelada</span>'
      : bloqueada ? '<span class="ml-2 rounded-full bg-sky-200 px-2 py-0.5 text-[10px] font-black uppercase text-sky-900"><i class="fas fa-lock mr-1"></i>Solo lectura</span>'
        : '<span class="ml-2 rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-black uppercase text-amber-900"><i class="fas fa-lock-open mr-1"></i>Edición autorizada</span>';
    var guardado = modo.guardado ? '<span class="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black uppercase text-emerald-800"><i class="fas fa-check mr-1"></i>Cambios guardados</span>' : '';
    banner.innerHTML =
      '<div class="flex flex-wrap items-center justify-between gap-3">' +
      '<div class="min-w-0"><p class="text-sm font-extrabold"><i class="fas fa-magnifying-glass mr-1"></i>Nota de Salida guardada · Folio <span class="font-mono">' + esc(modo.folio) + '</span>' + estado + guardado + '</p>' +
      '<p class="mt-0.5 text-xs">Quincena asignada: <strong>' + esc(modo.quincena) + '</strong> · Fecha original: <strong>' + esc(modo.fecha) + '</strong> · Al guardar se conservan el folio y la quincena.</p></div>' +
      '<div class="flex flex-wrap gap-2">' +
      (bloqueada && !cancelada ? '<button type="button" id="notaFolioAutorizarBtn" class="rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white hover:bg-amber-500"><i class="fas fa-key mr-1"></i>Autorizar edición</button>' : '') +
      (!cancelada ? '<button type="button" id="notaFolioGuardarBtn" ' + (bloqueada ? 'disabled title="Primero autoriza la edición"' : '') + ' class="rounded-lg px-3 py-2 text-xs font-bold ' + (bloqueada ? 'bg-slate-200 text-slate-400 cursor-not-allowed' : 'bg-emerald-600 text-white hover:bg-emerald-500') + '"><i class="fas fa-save mr-1"></i>Guardar cambios</button>' : '') +
      '<button type="button" id="notaFolioCerrarBtn" class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"><i class="fas fa-xmark mr-1"></i>Cerrar y nueva nota</button>' +
      '</div></div>';
    var a = $('notaFolioAutorizarBtn'); if (a) a.onclick = autorizarEdicion;
    var g = $('notaFolioGuardarBtn'); if (g) g.onclick = function () { if (modo && modo.autorizado) finalizeDocumentPrompt(); };
    var c = $('notaFolioCerrarBtn'); if (c) c.onclick = function () { cerrarNota(); };
  }

  function salirModo() {
    if (!modo) return;
    modo = null;
    aplicarBloqueo();
    try { updateClock(); } catch (e) { /* noop */ }
  }

  function cerrarNota() {
    if (modo && modo.autorizado && !modo.guardado && !confirm('Hay una edición autorizada sin guardar. ¿Cerrar la nota y descartar los cambios?')) return;
    clearForm();
  }

  function autorizarEdicion() {
    if (!modo) return;
    if (!authRequireRoles('ADMIN', 'ALMACEN')) return;
    if (!confirm('¿Autorizar la edición de la Nota de Salida folio ' + modo.folio + '?\n\nAl guardar se conservarán el folio ' + modo.folio + ' y la quincena "' + modo.quincena + '".')) return;
    modo.autorizado = true;
    modo.guardado = false;
    aplicarBloqueo();
    auditar('Autorizó edición de Nota de Salida', 'Folio ' + modo.folio + ' (búsqueda por folio).');
    var primero = $('cargueseA'); if (primero) primero.focus();
  }

  function cargarNota(h) {
    if (typeof isEditingFolio === 'undefined') return;
    // Si la Base de Datos está abierta, se regresa a la Nota de Salida.
    var db = $('db-view');
    if (db && !db.classList.contains('hidden') && typeof closeDatabaseTab === 'function') closeDatabaseTab();

    var fecha = fechaDeEntrada(h);
    var quincena = (typeof getQuincenaInfo === 'function') ? getQuincenaInfo(fecha || h.fecha).label : '';
    modo = {
      folio: String(h.folio), entrada: h, fecha: String(h.fecha || (fecha ? fecha.toLocaleString('es-MX') : '')),
      fechaDate: fecha, quincena: quincena, autorizado: false, guardado: false,
      archivoAnterior: nombreArchivo(String(h.folio), h.cargueseA)
    };

    isEditingFolio = modo.folio;
    pendingFolioUpdate = false;
    isDocumentSaved = false;
    $('notificationBar') && $('notificationBar').classList.add('hidden');
    $('mainHeader') && $('mainHeader').classList.remove('mt-10');

    $('cargueseA').value = h.cargueseA || '';
    $('cargueseA2').innerText = h.cargueseA || '---';
    $('conceptoS').value = h.concepto || '';
    $('conceptoS2').innerText = h.concepto || '---';
    $('entregadoA').value = h.entregadoA || '';
    $('entregadoA2').innerText = h.entregadoA || '---';
    $('displayFolio').innerText = modo.folio;
    $('displayFolio2').innerText = modo.folio;

    $('itemsTableBody').innerHTML = '';
    $('itemsTableBody2').innerHTML = '';
    rowCount = 0;
    (Array.isArray(h.partidas) ? h.partidas : []).forEach(function (p) { addRow(p.code, p.cat, p.desc, p.unit, p.cant); });
    while (rowCount < 10) addRow();

    var btn = $('btnFinalizar');
    if (btn) {
      btn.innerHTML = '<i class="fas fa-save"></i> Actualizar Documento';
      btn.classList.remove('bg-amber-600', 'hover:bg-amber-500');
      btn.classList.add('bg-blue-600', 'hover:bg-blue-500');
    }
    var titulo = $('modalFinalizarTitle'); if (titulo) titulo.innerText = 'Actualizar Nota de Salida (folio ' + modo.folio + ')';

    updateClock();
    aplicarBloqueo();
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
    if (typeof window.auditRecord === 'function') { try { window.auditRecord('consulta', 'Consultó Nota de Salida por folio', 'Folio ' + modo.folio + '.'); } catch (e) { /* noop */ } }
  }

  window.notaBuscarPorFolio = async function () {
    if (!authRequireRoles('ADMIN', 'ALMACEN')) return;
    var input = $('notaBuscarFolioInput');
    var texto = input ? input.value : '';
    if (!String(texto).trim()) { alert('Escribe el folio que deseas buscar.'); if (input) input.focus(); return; }
    var folio = normalizarFolio(texto);
    // v1.11: el cuadro se limpia en cuanto se ejecuta la búsqueda (para corregir o buscar otro folio sin borrar a mano).
    if (input) input.value = '';

    // Se leen los datos más recientes de la carpeta (otra PC pudo guardar hace poco).
    try { if (typeof refreshDatabaseFromFolder === 'function') await refreshDatabaseFromFolder(); } catch (e) { /* se usa la copia local */ }
    var historial = typeof getHistorial === 'function' ? getHistorial() : [];
    var crudo = String(texto).trim().toUpperCase();
    var h = historial.find(function (x) { return String(x.folio).toUpperCase() === folio; }) || historial.find(function (x) { return String(x.folio).toUpperCase() === crudo; });
    if (!h) { alert('No existe una Nota de Salida con el folio ' + folio + '.'); if (input) input.focus(); return; }

    if (typeof isManualHistorialEntry === 'function' && isManualHistorialEntry(h)) {
      if (confirm('El folio ' + h.folio + ' es una salida manual digitalizada (PDF), no una Nota de Salida editable. ¿Abrir su PDF?') && typeof abrirPdfSalidaManual === 'function') abrirPdfSalidaManual(h.folio);
      return;
    }
    if (modo && modo.folio === String(h.folio) && !modo.guardado && modo.autorizado) { pintarBanner(); return; }
    var cambiosSinGuardar = modo ? (modo.autorizado && !modo.guardado) : (formularioConDatos() && !isDocumentSaved);
    if (cambiosSinGuardar && !confirm('La Nota de Salida actual tiene datos sin guardar. ¿Reemplazarla por la nota con folio ' + h.folio + '?')) return;

    cargarNota(h);
    if (h.cancelado) alert('La nota con folio ' + h.folio + ' está CANCELADA. Se muestra solo para consulta.');
  };

  window.notaAnadirPartida = function () {
    if (modo && !modo.autorizado) { alert('La nota está en solo lectura. Pulsa "Autorizar edición" para agregar partidas.'); return; }
    addRow();
    var input = $('desc-' + rowCount);
    var fila = $('row-' + rowCount);
    if (fila && fila.scrollIntoView) fila.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (input) input.focus({ preventScroll: true });
  };

  /* ------------------------------------------------------------------ */
  /* Envolturas mínimas de funciones existentes                          */
  /* ------------------------------------------------------------------ */
  function envolver(nombre, fabrica) {
    var original = window[nombre];
    if (typeof original === 'function') window[nombre] = fabrica(original);
  }

  // "Limpiar" (y cualquier limpieza del formulario) cierra la consulta por folio.
  envolver('clearForm', function (orig) {
    return function () { salirModo(); return orig.apply(this, arguments); };
  });

  // Abrir una nota desde el Historial (ventana de edición) cierra primero esta consulta.
  envolver('editHistorialNota', function (orig) {
    return function () { salirModo(); return orig.apply(this, arguments); };
  });

  // En solo lectura no se puede finalizar/actualizar hasta autorizar la edición.
  envolver('finalizeDocumentPrompt', function (orig) {
    return function () {
      if (modo && !modo.autorizado) { alert('Esta nota está en solo lectura. Pulsa "Autorizar edición" para modificarla y guardarla.'); return Promise.resolve(); }
      return orig.apply(this, arguments);
    };
  });

  // Tras guardar, se mantiene el folio consultado (sin crear uno nuevo) y se vuelve a bloquear.
  envolver('saveStyledDocument', function (orig) {
    return async function () {
      var activo = modo;
      if (!activo) return orig.apply(this, arguments);
      if (!activo.autorizado) { alert('Primero autoriza la edición.'); return; }
      if (String(isEditingFolio) !== activo.folio) isEditingFolio = activo.folio;
      var resultado = await orig.apply(this, arguments);
      if (modo === activo && isDocumentSaved) {
        isEditingFolio = activo.folio;
        pendingFolioUpdate = false;
        var btn = $('btnFinalizar');
        if (btn) { btn.innerHTML = '<i class="fas fa-save"></i> Actualizar Documento'; btn.classList.remove('bg-amber-600', 'hover:bg-amber-500'); btn.classList.add('bg-blue-600', 'hover:bg-blue-500'); }
        var nuevo = (typeof getHistorial === 'function' ? getHistorial() : []).find(function (x) { return String(x.folio) === activo.folio; });
        if (nuevo) activo.entrada = nuevo;
        await apartarArchivoAnterior(activo, nuevo);
        activo.guardado = true;
        activo.autorizado = false;
        aplicarBloqueo();
        auditar('Actualizó Nota de Salida desde búsqueda por folio', 'Folio ' + activo.folio + '; quincena ' + activo.quincena + ' conservada.');
      }
      return resultado;
    };
  });

  /* Si al editar cambió "Cárguese a", el nombre del archivo en SALIDA_DIGITAL cambia. Para que
     no queden dos archivos con el mismo folio, el anterior se aparta (no se borra) en
     SALIDA_DIGITAL/_VERSIONES_ANTERIORES. */
  async function apartarArchivoAnterior(activo, nuevo) {
    try {
      if (!nuevo || typeof salidasDirHandle === 'undefined' || !salidasDirHandle) return;
      var nuevoNombre = nombreArchivo(activo.folio, nuevo.cargueseA);
      var anterior = activo.archivoAnterior;
      activo.archivoAnterior = nuevoNombre;
      if (!anterior || anterior === nuevoNombre) return;
      var salida = await salidasDirHandle.getDirectoryHandle('SALIDA_DIGITAL', { create: false });
      var viejo;
      try { viejo = await salida.getFileHandle(anterior, { create: false }); } catch (e) { return; }
      var contenido = await (await viejo.getFile()).text();
      var carpeta = await salida.getDirectoryHandle('_VERSIONES_ANTERIORES', { create: true });
      var sello = new Date().toISOString().replace(/[:.]/g, '-');
      var copia = await carpeta.getFileHandle(anterior.replace(/\.html$/i, '') + '_reemplazada_' + sello + '.html', { create: true });
      var w = await copia.createWritable(); await w.write(contenido); await w.close();
      await salida.removeEntry(anterior);
    } catch (error) {
      console.warn('No se pudo apartar el archivo anterior de la nota:', error);
    }
  }
})();
