/*
 * Historial: eliminar también el archivo de la nota y herramienta "Corregir Folios".
 *
 *  - Al eliminar un registro del Historial (con su contraseña), el archivo de esa nota se
 *    quita de SALIDA_DIGITAL para que el folio se recalcule bien. No se destruye: se mueve a
 *    SALIDA_DIGITAL/_ELIMINADAS, de donde se puede recuperar si fue un error.
 *  - "Corregir Folios" analiza los archivos de SALIDA_DIGITAL (no el historial) y muestra las
 *    incongruencias: folios repetidos, folios faltantes, archivos sin registro, registros sin
 *    archivo, folio interno distinto al del nombre y nombres no válidos. Para cada una se
 *    decide: mantener, corregir, cancelar o eliminar. Nada se cambia sin confirmar.
 */
(function () {
  'use strict';
  if (window.__corregirFoliosCargado) return;
  window.__corregirFoliosCargado = true;

  // v1.12: contraseña maestra verificada con addons/seguridad.js (la misma que pide "Eliminar registro")
  function claveOk(t) { return typeof window.claveMaestraValida === 'function' && window.claveMaestraValida(t); }
  var PAPELERA = '_ELIMINADAS';
  var VERSIONES = '_VERSIONES_ANTERIORES';

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function norm(v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  function pad(n) { return String(n).padStart(4, '0'); }
  function sello() { return new Date().toISOString().replace(/[:.]/g, '-'); }
  function carpeta() { try { return (typeof salidasDirHandle !== 'undefined' && salidasDirHandle) ? salidasDirHandle : null; } catch (e) { return null; } }
  function rol() { try { return (typeof currentSessionAccount !== 'undefined' && currentSessionAccount) ? String(currentSessionAccount.role || '') : ''; } catch (e) { return ''; } }
  function usuario() { try { return currentSessionAccount ? (currentSessionAccount.fullName || currentSessionAccount.username) + ' (' + currentSessionAccount.role + ')' : ''; } catch (e) { return ''; } }
  function puedeUsar() { return ['ADMIN', 'ALMACEN'].indexOf(rol()) >= 0; }
  function auditar(accion, detalle) { try { if (typeof window.auditRecord === 'function') window.auditRecord('basedatos', accion, detalle); } catch (e) { /* noop */ } }
  function aviso(t, tipo) { try { if (window.SistemaAlmacenFolio && window.SistemaAlmacenFolio.aviso) { window.SistemaAlmacenFolio.aviso(t, tipo || 'info'); return; } } catch (e) { /* noop */ } console.info(t); }
  function nombreDe(folio, carguese) { return folio + '-' + String(carguese || 'GENERAL').replace(/[\/\\:*?"<>|\s]/g, '_') + '.html'; }

  /* ------------------------------------------------------------------ */
  /* Archivos de SALIDA_DIGITAL                                          */
  /* ------------------------------------------------------------------ */
  async function dirSalida(crear) {
    var dir = carpeta();
    if (!dir) throw new Error('La carpeta del sistema no está enlazada.');
    return dir.getDirectoryHandle('SALIDA_DIGITAL', { create: !!crear });
  }

  async function listarArchivos() {
    var salida = await dirSalida(true);
    var lista = [];
    for await (var e of salida.values()) {
      if (e.kind === 'file' && /\.html?$/i.test(e.name)) lista.push({ nombre: e.name, handle: e });
    }
    return lista.sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
  }

  async function leerTexto(nombre) {
    var salida = await dirSalida(false);
    var fh = await salida.getFileHandle(nombre, { create: false });
    return (await fh.getFile()).text();
  }

  async function escribirTexto(dirHandle, nombre, texto) {
    var fh = await dirHandle.getFileHandle(nombre, { create: true });
    var w = await fh.createWritable();
    await w.write(texto);
    await w.close();
  }

  /* Mueve un archivo de SALIDA_DIGITAL a una subcarpeta (no cuenta para el folio). */
  async function apartar(nombre, subcarpeta, sufijo) {
    var salida = await dirSalida(false);
    var texto = await leerTexto(nombre);
    var destino = await salida.getDirectoryHandle(subcarpeta, { create: true });
    var nuevo = nombre.replace(/\.html?$/i, '') + '_' + sufijo + '_' + sello() + '.html';
    await escribirTexto(destino, nuevo, texto);
    await salida.removeEntry(nombre);
    return subcarpeta + '/' + nuevo;
  }

  function parsearNota(texto) {
    var datos = { folioInterno: '', fecha: '', cargueseA: '', concepto: '', entregadoA: '', partidas: [] };
    try {
      var doc = new DOMParser().parseFromString(texto, 'text/html');
      var caja = doc.querySelector('.folio-box');
      var mf = (caja ? caja.textContent : texto).match(/FOLIO:\s*([A-Z0-9-]+)/i);
      if (mf) datos.folioInterno = mf[1].toUpperCase();
      Array.prototype.forEach.call(doc.querySelectorAll('.info-grid > div'), function (div) {
        var strong = div.querySelector('strong');
        if (!strong) return;
        var etiqueta = norm(strong.textContent).replace(/:$/, '');
        var valor = div.textContent.replace(strong.textContent, '').replace(/\s+/g, ' ').trim();
        if (/^carguese/.test(etiqueta)) datos.cargueseA = valor;
        else if (/^concepto/.test(etiqueta)) datos.concepto = valor;
        else if (/^fecha/.test(etiqueta)) datos.fecha = valor;
        else if (/^entregado/.test(etiqueta)) datos.entregadoA = valor;
      });
      Array.prototype.forEach.call(doc.querySelectorAll('table tbody tr'), function (tr) {
        var td = tr.querySelectorAll('td');
        if (td.length < 6) return;
        var t = function (i) { return td[i].textContent.replace(/\s+/g, ' ').trim(); };
        if (!t(4)) return;
        datos.partidas.push({ cant: t(2), unit: t(3), desc: t(4), code: t(5), cat: t(1) });
      });
    } catch (e) { /* archivo con otro formato */ }
    return datos;
  }

  function fechaISO(fecha) {
    try { if (window.SistemaAlmacenInventarios && window.SistemaAlmacenInventarios.parseDate) return window.SistemaAlmacenInventarios.parseDate({ fecha: fecha }) || ''; } catch (e) { /* noop */ }
    return '';
  }

  async function historialFresco() {
    var dir = carpeta();
    try {
      var db = await dir.getDirectoryHandle('BASE_DATOS', { create: false });
      var fh = await db.getFileHandle('historial.json', { create: false });
      var datos = JSON.parse(await (await fh.getFile()).text());
      if (Array.isArray(datos)) { localStorage.setItem('refacciones_historial_v7', JSON.stringify(datos)); return datos; }
    } catch (e) { /* se usa la copia local */ }
    return getHistorial();
  }

  function insertarEnHistorial(historial, entrada) {
    var n = parseInt(entrada.folio, 10);
    var i = historial.findIndex(function (h) { return /^\d+$/.test(String(h.folio)) && parseInt(h.folio, 10) < n; });
    if (i < 0) historial.push(entrada); else historial.splice(i, 0, entrada);
  }

  function entradaDeArchivo(folio, datos, extra) {
    return Object.assign({
      folio: folio, fecha: datos.fecha || new Date().toLocaleString('es-MX'), fechaISO: fechaISO(datos.fecha),
      cargueseA: datos.cargueseA || 'GENERAL', entregadoA: datos.entregadoA || '---', concepto: datos.concepto || 'SALIDA',
      partidas: datos.partidas, recuperadoDeArchivo: true
    }, extra || {});
  }

  /* Encuentra en el historial el registro que corresponde a un archivo concreto. */
  function registroDeArchivo(historial, archivo, archivosMismoFolio) {
    var mismos = historial.filter(function (h) { return String(h.folio) === archivo.folio; });
    if (!mismos.length) return null;
    var porFecha = mismos.filter(function (h) { return archivo.datos.fecha && String(h.fecha).trim() === archivo.datos.fecha; });
    if (porFecha.length) return porFecha[0];
    var porNombre = mismos.filter(function (h) { return nombreDe(archivo.folio, h.cargueseA) === archivo.nombre; });
    if (porNombre.length) return porNombre[0];
    return archivosMismoFolio <= 1 && mismos.length === 1 ? mismos[0] : null;
  }

  function mismaNota(archivo, reg) {
    if (archivo.datos.fecha && archivo.datos.fecha === String(reg.fecha).trim()) return true;
    if (norm(archivo.datos.cargueseA) && norm(archivo.datos.cargueseA) === norm(reg.cargueseA)) return true;
    var a = archivo.datos.partidas.map(function (p) { return norm(p.desc); });
    var b = (reg.partidas || []).map(function (p) { return norm(p.desc); });
    if (!a.length || !b.length) return false;
    var comunes = a.filter(function (d) { return b.indexOf(d) >= 0; }).length;
    return comunes / Math.min(a.length, b.length) >= 0.6;
  }

  /* ------------------------------------------------------------------ */
  /* 1. Eliminar registro del Historial → también su archivo             */
  /* ------------------------------------------------------------------ */
  async function apartarArchivosDeFolio(folio, entradas) {
    if (!/^\d{4}$/.test(String(folio))) return [];
    var movidos = [];
    var archivos = await listarArchivos();
    var delFolio = archivos.filter(function (a) { return a.nombre.indexOf(folio + '-') === 0 || a.nombre.indexOf(folio + '_') === 0; });
    for (var i = 0; i < delFolio.length; i++) {
      try { movidos.push(await apartar(delFolio[i].nombre, PAPELERA, 'eliminada')); }
      catch (e) { console.warn('No se pudo mover ' + delFolio[i].nombre, e); }
    }
    return movidos;
  }

  var origConfirmDelete = window.confirmDeleteDatabase;
  if (typeof origConfirmDelete === 'function') {
    window.confirmDeleteDatabase = function () {
      var tipo = typeof deleteTargetType !== 'undefined' ? deleteTargetType : null;
      var folio = typeof deleteTargetFolio !== 'undefined' ? deleteTargetFolio : null;
      var pass = $('deleteDbPassword') ? $('deleteDbPassword').value : '';
      var entradas = tipo === 'historial_single' ? getHistorial().filter(function (h) { return h.folio === folio; }) : [];
      var r = origConfirmDelete.apply(this, arguments);
      var borrado = tipo === 'historial_single' && claveOk(pass) && entradas.length && !getHistorial().some(function (h) { return h.folio === folio; });
      if (borrado && carpeta()) {
        (async function () {
          var movidos = await apartarArchivosDeFolio(String(folio), entradas);
          if (movidos.length) {
            aviso('También se quitó el archivo de la nota ' + folio + ' de SALIDA_DIGITAL (se guardó una copia en SALIDA_DIGITAL/' + PAPELERA + ').', 'info');
          }
          try { await sincronizarFolioDesdeCarpeta(); } catch (e) { /* noop */ }
          await new Promise(function (res) { setTimeout(res, 800); });
          try { if (window.SistemaAlmacenFolio) await window.SistemaAlmacenFolio.trasEliminar(); } catch (e) { /* noop */ }
        })();
      }
      return r;
    };
  }

  /* ------------------------------------------------------------------ */
  /* 2. Análisis de SALIDA_DIGITAL                                       */
  /* ------------------------------------------------------------------ */
  var ACCIONES = {
    mantener: 'Mantener como está',
    renumerar: 'Corregir: asignar el siguiente folio libre',
    versionAnterior: 'Apartar como versión anterior (a _VERSIONES_ANTERIORES)',
    recuperar: 'Corregir: registrarla en el Historial',
    recuperarCancelada: 'Registrarla en el Historial como CANCELADA',
    corregirContenido: 'Corregir: poner en el archivo el folio de su nombre',
    registrarCancelado: 'Registrar el folio como CANCELADO (no utilizado)',
    cancelar: 'Marcar como CANCELADA',
    eliminarArchivo: 'Eliminar archivo (va a ' + PAPELERA + ')',
    eliminarRegistro: 'Eliminar el registro del Historial'
  };

  async function analizar(progreso) {
    var archivos = await listarArchivos();
    var historial = await historialFresco();
    var porFolio = {};
    var invalidos = [];
    for (var i = 0; i < archivos.length; i++) {
      var a = archivos[i];
      progreso('Leyendo ' + (i + 1) + ' de ' + archivos.length + ': ' + a.nombre);
      var m = a.nombre.match(/^(\d{4})[-_]/);
      if (!m) { invalidos.push(a); continue; }
      a.folio = m[1];
      try { a.datos = parsearNota(await leerTexto(a.nombre)); } catch (e) { a.datos = parsearNota(''); a.error = String(e && e.message || e); }
      (porFolio[a.folio] = porFolio[a.folio] || []).push(a);
    }
    var folios = Object.keys(porFolio).map(Number).sort(function (x, y) { return x - y; });
    var max = folios.length ? folios[folios.length - 1] : 0;
    var items = [];
    var seq = 0;
    function item(o) { o.id = ++seq; o.accion = 'mantener'; items.push(o); return o; }

    // Folios repetidos (varios archivos con el mismo número).
    Object.keys(porFolio).sort().forEach(function (f) {
      var grupo = porFolio[f];
      if (grupo.length < 2) return;
      var registros = historial.filter(function (h) { return String(h.folio) === f; });
      // Cada registro del Historial se asigna a UN solo archivo: primero por nombre (el Historial
      // guarda el "Cárguese a" actual), luego por fecha.
      var asignado = new Map();
      registros.forEach(function (reg) {
        var libre = function (a) { return !asignado.has(a); };
        var porNombre = grupo.filter(function (a) { return libre(a) && a.nombre === nombreDe(f, reg.cargueseA); })[0];
        var porFecha = grupo.filter(function (a) { return libre(a) && a.datos.fecha && a.datos.fecha === String(reg.fecha).trim(); })[0];
        var elegido = porNombre || porFecha;
        if (elegido) asignado.set(elegido, reg);
      });
      grupo.forEach(function (a) {
        var reg = asignado.get(a) || null;
        if (reg) {
          item({ tipo: 'duplicado', grupo: f, folio: f, archivo: a, registro: reg, titulo: a.nombre,
            detalle: 'Versión registrada en el Historial' + (reg.cancelado ? ' (CANCELADA)' : '') + ' · Cárguese a: ' + (reg.cargueseA || '—') + ' · ' + (a.datos.fecha || 'sin fecha'),
            acciones: ['mantener', 'renumerar', 'eliminarArchivo'] });
          return;
        }
        // ¿Es otra versión de la misma nota (se editó y cambió el nombre del archivo)?
        var pariente = registros.filter(function (r) { return mismaNota(a, r); })[0];
        if (pariente) {
          item({ tipo: 'duplicado', grupo: f, folio: f, archivo: a, registro: null, version: true, titulo: a.nombre,
            detalle: 'Parece una versión anterior o copia de la misma nota (se editó y el archivo cambió de nombre) · Cárguese a: ' + (a.datos.cargueseA || '—') + ' · ' + (a.datos.fecha || 'sin fecha'),
            acciones: ['mantener', 'versionAnterior', 'eliminarArchivo'] });
        } else {
          item({ tipo: 'duplicado', grupo: f, folio: f, archivo: a, registro: null, titulo: a.nombre,
            detalle: 'Otra nota distinta con el mismo folio, sin registro en el Historial · Cárguese a: ' + (a.datos.cargueseA || '—') + ' · ' + (a.datos.fecha || 'sin fecha'),
            acciones: ['mantener', 'renumerar', 'eliminarArchivo'] });
        }
      });
    });

    // Archivos cuyo folio interno no coincide con el del nombre.
    archivos.forEach(function (a) {
      if (!a.folio || !a.datos || !a.datos.folioInterno || a.datos.folioInterno === a.folio) return;
      item({ tipo: 'folioInterno', folio: a.folio, archivo: a, titulo: a.nombre, detalle: 'El nombre dice ' + a.folio + ' pero dentro del documento dice FOLIO: ' + a.datos.folioInterno + '.', acciones: ['mantener', 'corregirContenido'] });
    });

    // Archivos sin registro en el Historial.
    Object.keys(porFolio).forEach(function (f) {
      if (porFolio[f].length > 1) return; // ya se revisan como repetidos
      var a = porFolio[f][0];
      if (historial.some(function (h) { return String(h.folio) === f; })) return;
      item({ tipo: 'sinRegistro', folio: f, archivo: a, titulo: a.nombre, detalle: (a.datos.cargueseA ? 'Cárguese a: ' + a.datos.cargueseA + ' · ' : '') + (a.datos.fecha ? 'Fecha: ' + a.datos.fecha + ' · ' : '') + a.datos.partidas.length + ' partida(s). La nota existe en la carpeta pero no aparece en el Historial.', acciones: ['mantener', 'recuperar', 'recuperarCancelada', 'eliminarArchivo'] });
    });

    // Registros del Historial sin archivo (solo notas digitales con folio numérico).
    historial.forEach(function (h) {
      var f = String(h.folio || '');
      if (!/^\d{4}$/.test(f) || porFolio[f] || h.cancelado || h.registroSinArchivo) return;
      if (typeof isManualHistorialEntry === 'function' && isManualHistorialEntry(h)) return;
      item({ tipo: 'sinArchivo', folio: f, registro: h, titulo: 'Folio ' + f + ' · ' + (h.cargueseA || '—'), detalle: 'Está en el Historial (' + (h.fecha || 'sin fecha') + ') pero su archivo no está en SALIDA_DIGITAL.', acciones: ['mantener', 'cancelar', 'eliminarRegistro'] });
    });

    // Folios faltantes entre el 0001 y el último.
    for (var n = 1; n < max; n++) {
      var f = pad(n);
      if (porFolio[f]) continue;
      var reg = historial.filter(function (h) { return String(h.folio) === f; })[0];
      if (reg && (reg.cancelado || reg.registroSinArchivo)) continue; // ya documentado
      if (reg) continue; // se reporta como "registro sin archivo"
      var antes = porFolio[pad(n - 1)] ? porFolio[pad(n - 1)][0] : null;
      var despues = null;
      for (var k = n + 1; k <= max && !despues; k++) if (porFolio[pad(k)]) despues = porFolio[pad(k)][0];
      item({ tipo: 'hueco', folio: f, vecinos: [antes, despues].filter(Boolean), titulo: 'Falta el folio ' + f, detalle: 'No existe ningún archivo con este folio entre ' + (antes ? antes.nombre : 'el inicio') + ' y ' + (despues ? despues.nombre : 'el final') + '.', acciones: ['mantener', 'registrarCancelado'] });
    }

    // Archivos con un nombre que no empieza con folio.
    invalidos.forEach(function (a) {
      item({ tipo: 'nombreInvalido', archivo: a, titulo: a.nombre, detalle: 'El nombre no empieza con un folio de 4 dígitos, así que no cuenta para la numeración.', acciones: ['mantener', 'eliminarArchivo'] });
    });

    return { archivos: archivos.length, max: max, items: items, historial: historial.length };
  }

  /* ------------------------------------------------------------------ */
  /* 3. Aplicar decisiones                                               */
  /* ------------------------------------------------------------------ */
  async function aplicar(items, log) {
    var historial = await historialFresco();
    var cambiosHistorial = false;
    var ok = function (t) { log.push({ ok: true, t: t }); };
    var mal = function (t) { log.push({ ok: false, t: t }); };
    var orden = ['versionAnterior', 'eliminarArchivo', 'eliminarRegistro', 'corregirContenido', 'recuperar', 'recuperarCancelada', 'cancelar', 'renumerar', 'registrarCancelado'];
    var porAccion = {};
    items.forEach(function (it) { if (it.accion !== 'mantener') (porAccion[it.accion] = porAccion[it.accion] || []).push(it); });

    for (var o = 0; o < orden.length; o++) {
      var lista = porAccion[orden[o]] || [];
      for (var i = 0; i < lista.length; i++) {
        var it = lista[i];
        try {
          switch (it.accion) {
            case 'eliminarArchivo': {
              var dest = await apartar(it.archivo.nombre, PAPELERA, 'eliminada');
              if (it.registro) {
                var idx = historial.findIndex(function (h) { return String(h.folio) === String(it.registro.folio) && h.fecha === it.registro.fecha && h.cargueseA === it.registro.cargueseA; });
                if (idx >= 0) { historial.splice(idx, 1); cambiosHistorial = true; }
              }
              ok('Archivo ' + it.archivo.nombre + ' movido a ' + dest + (it.registro ? ' (y su registro del Historial)' : '') + '.');
              break;
            }
            case 'versionAnterior': {
              var destino = await apartar(it.archivo.nombre, VERSIONES, 'version_anterior');
              ok(it.archivo.nombre + ' se apartó a ' + destino + ' (el Historial no cambia).');
              break;
            }
            case 'eliminarRegistro': {
              var j = historial.indexOf(historial.filter(function (h) { return String(h.folio) === it.folio && h.fecha === it.registro.fecha; })[0]);
              if (j >= 0) { historial.splice(j, 1); cambiosHistorial = true; ok('Registro del folio ' + it.folio + ' eliminado del Historial.'); }
              break;
            }
            case 'corregirContenido': {
              var texto = await leerTexto(it.archivo.nombre);
              var nuevo = texto.replace(/(<title>[^<]*?)\b[A-Z0-9-]{4,}\s*(<\/title>)/i, '$1' + it.folio + '$2')
                .replace(/(class="folio-box"[^>]*>\s*FOLIO:\s*)[A-Z0-9-]+/i, '$1' + it.folio);
              if (nuevo === texto) nuevo = texto.replace(/(FOLIO:\s*)[A-Z0-9-]+/i, '$1' + it.folio);
              await escribirTexto(await dirSalida(false), it.archivo.nombre, nuevo);
              ok('En ' + it.archivo.nombre + ' el folio interno ahora es ' + it.folio + '.');
              break;
            }
            case 'recuperar':
            case 'recuperarCancelada': {
              var extra = it.accion === 'recuperarCancelada' ? { cancelado: true, motivoCancelacion: 'Registrada como cancelada al corregir folios', autorizaCancelacion: usuario(), fechaCancelacion: new Date().toLocaleString('es-MX') } : {};
              insertarEnHistorial(historial, entradaDeArchivo(it.folio, it.archivo.datos, extra));
              cambiosHistorial = true;
              ok('Folio ' + it.folio + ' registrado en el Historial' + (extra.cancelado ? ' como CANCELADO' : '') + '.');
              break;
            }
            case 'cancelar': {
              var reg = historial.filter(function (h) { return String(h.folio) === it.folio && h.fecha === it.registro.fecha; })[0];
              if (reg) { reg.cancelado = true; reg.motivoCancelacion = reg.motivoCancelacion || 'Archivo no encontrado en SALIDA_DIGITAL'; reg.autorizaCancelacion = reg.autorizaCancelacion || usuario(); reg.fechaCancelacion = new Date().toLocaleString('es-MX'); cambiosHistorial = true; ok('Folio ' + it.folio + ' marcado como CANCELADO.'); }
              break;
            }
            case 'renumerar': {
              var nuevoFolio = await siguienteLibre(historial);
              var original = await leerTexto(it.archivo.nombre);
              var contenido = original.replace(/(<title>[^<]*?)\b\d{4}\b/i, '$1' + nuevoFolio)
                .replace(/(class="folio-box"[^>]*>\s*FOLIO:\s*)[A-Z0-9-]+/i, '$1' + nuevoFolio);
              var nombreNuevo = nuevoFolio + it.archivo.nombre.slice(4);
              var salida = await dirSalida(false);
              await escribirTexto(salida, nombreNuevo, contenido);
              await apartar(it.archivo.nombre, VERSIONES, 'renumerada_a_' + nuevoFolio);
              var r = it.registro && historial.filter(function (h) { return String(h.folio) === it.folio && h.fecha === it.registro.fecha; })[0];
              if (r) { r.folioAnterior = it.folio; r.folio = nuevoFolio; }
              else insertarEnHistorial(historial, entradaDeArchivo(nuevoFolio, it.archivo.datos, { folioAnterior: it.folio }));
              cambiosHistorial = true;
              ok(it.archivo.nombre + ' ahora es el folio ' + nuevoFolio + ' (' + nombreNuevo + '). La copia anterior quedó en ' + VERSIONES + '. Recuerda corregir el folio en la copia impresa.');
              break;
            }
            case 'registrarCancelado': {
              insertarEnHistorial(historial, {
                folio: it.folio, fecha: new Date().toLocaleString('es-MX'), fechaISO: new Date().toISOString(), cargueseA: 'FOLIO NO UTILIZADO', entregadoA: '---', concepto: 'Folio cancelado',
                partidas: [], cancelado: true, registroSinArchivo: true, motivoCancelacion: 'Folio sin nota en SALIDA_DIGITAL', autorizaCancelacion: usuario(), fechaCancelacion: new Date().toLocaleString('es-MX')
              });
              cambiosHistorial = true;
              ok('Folio ' + it.folio + ' registrado como CANCELADO (no utilizado).');
              break;
            }
          }
        } catch (e) {
          mal(it.titulo + ': ' + (e && e.message || e));
        }
      }
    }
    if (cambiosHistorial) saveHistorial(historial);
    var hechos = log.filter(function (l) { return l.ok; });
    if (hechos.length) auditar('Corrigió folios (' + hechos.length + ' cambio(s))', hechos.map(function (l) { return l.t; }).join(' · '));
    return log;
  }

  var reservados = [];
  async function siguienteLibre(historial) {
    var archivos = await listarArchivos();
    var max = 0;
    archivos.forEach(function (a) { var m = a.nombre.match(/^(\d{4})[-_]/); if (m) max = Math.max(max, parseInt(m[1], 10)); });
    historial.forEach(function (h) { if (/^\d+$/.test(String(h.folio))) max = Math.max(max, parseInt(h.folio, 10)); });
    reservados.forEach(function (r) { max = Math.max(max, r); });
    reservados.push(max + 1);
    return pad(max + 1);
  }

  /* ------------------------------------------------------------------ */
  /* 4. Ventana                                                          */
  /* ------------------------------------------------------------------ */
  var estado = { items: [], resumen: null };
  var TITULOS = {
    duplicado: ['Folios repetidos', 'fa-clone', 'Dos o más archivos usan el mismo folio. Si son versiones de la misma nota editada, conviene apartar las anteriores; si son notas distintas, renumerar la que no está en el Historial.'],
    sinRegistro: ['Notas sin registro en el Historial', 'fa-file-circle-question', 'El archivo existe, pero el Historial no lo muestra.'],
    sinArchivo: ['Registros sin archivo', 'fa-file-circle-xmark', 'El Historial tiene la nota, pero su archivo no está en la carpeta.'],
    folioInterno: ['Folio interno distinto', 'fa-hashtag', 'El folio impreso en el documento no coincide con el del nombre del archivo.'],
    hueco: ['Folios faltantes', 'fa-arrow-down-1-9', 'Números que se saltaron en la secuencia.'],
    nombreInvalido: ['Nombres no válidos', 'fa-file-circle-exclamation', 'Archivos que no empiezan con un folio.']
  };

  function modal() {
    var m = $('corregirFoliosModal');
    if (m) return m;
    m = document.createElement('div');
    m.id = 'corregirFoliosModal';
    m.className = 'no-print fixed inset-0 z-[135] hidden items-center justify-center bg-slate-950/75 p-2 sm:p-4 backdrop-blur-sm';
    m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-labelledby', 'corregirFoliosTitulo');
    m.innerHTML = '<div class="flex h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex items-center justify-between gap-3 bg-slate-900 px-5 py-4 text-white"><div><p class="text-[10px] font-black uppercase tracking-[.2em] text-amber-300">Historial · SALIDA_DIGITAL</p><h3 id="corregirFoliosTitulo" class="text-lg font-extrabold"><i class="fas fa-screwdriver-wrench mr-2 text-amber-300"></i>Corregir Folios</h3></div>' +
      '<button type="button" data-cf-cerrar class="rounded-lg bg-white/10 px-3 py-2 hover:bg-white/20" aria-label="Cerrar"><i class="fas fa-times"></i></button></div>' +
      '<div id="cfCuerpo" class="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-4"></div>' +
      '<div id="cfPie" class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-5 py-3"></div></div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) {
      if (e.target.closest('[data-cf-cerrar]')) cerrar();
      var ver = e.target.closest('[data-cf-ver]');
      if (ver) verArchivo(ver.dataset.cfVer);
    });
    m.addEventListener('change', function (e) {
      var sel = e.target.closest('[data-cf-accion]');
      if (!sel) return;
      var it = estado.items.filter(function (x) { return x.id === Number(sel.dataset.cfAccion); })[0];
      if (it) { it.accion = sel.value; sel.closest('[data-cf-item]').classList.toggle('ring-2', it.accion !== 'mantener'); pie(); }
    });
    return m;
  }

  function cerrar() {
    var pendientes = estado.items.filter(function (i) { return i.accion !== 'mantener'; }).length;
    if (pendientes && estado.fase === 'revision' && !confirm('Hay ' + pendientes + ' decisión(es) sin aplicar. ¿Cerrar de todos modos?')) return;
    var m = $('corregirFoliosModal'); m.classList.add('hidden'); m.classList.remove('flex');
  }

  async function verArchivo(nombre) {
    try {
      var texto = await leerTexto(nombre);
      var url = URL.createObjectURL(new Blob([texto], { type: 'text/html' }));
      var w = window.open(url, '_blank');
      if (!w) alert('Permite las ventanas emergentes para ver el archivo.');
      setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    } catch (e) { alert('No se pudo abrir ' + nombre + ': ' + (e.message || e)); }
  }

  async function abrir() {
    if (!puedeUsar()) { alert('Solo ADMIN y ALMACEN pueden corregir folios.'); return; }
    if (!carpeta()) { alert('La carpeta del sistema no está enlazada.'); return; }
    var m = modal(); m.classList.remove('hidden'); m.classList.add('flex');
    estado = { items: [], resumen: null, fase: 'analizando' };
    reservados = [];
    $('cfCuerpo').innerHTML = '<div class="flex h-full flex-col items-center justify-center gap-3 text-slate-600"><i class="fas fa-spinner fa-spin text-4xl text-amber-500"></i><p id="cfProgreso" class="text-sm font-bold">Analizando SALIDA_DIGITAL…</p></div>';
    $('cfPie').innerHTML = '';
    try {
      var r = await analizar(function (t) { var p = $('cfProgreso'); if (p) p.textContent = t; });
      estado.items = r.items; estado.resumen = r; estado.fase = 'revision';
      pintar();
    } catch (e) {
      $('cfCuerpo').innerHTML = '<div class="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">No se pudo analizar la carpeta: ' + esc(e.message || e) + '</div>';
      $('cfPie').innerHTML = '<span></span><button type="button" data-cf-cerrar class="rounded-lg bg-slate-200 px-4 py-2 text-sm font-bold text-slate-700">Cerrar</button>';
    }
  }

  function pintar() {
    var r = estado.resumen;
    var tipos = Object.keys(TITULOS).filter(function (t) { return estado.items.some(function (i) { return i.tipo === t; }); });
    var siguiente = parseInt(localStorage.getItem('refacciones_folio') || '1', 10);
    var html = '<div class="mb-4 grid gap-3 sm:grid-cols-3">' +
      '<div class="rounded-xl border border-slate-200 bg-white p-3"><p class="text-[10px] font-black uppercase text-slate-500">Archivos analizados</p><p class="text-2xl font-black">' + r.archivos + '</p></div>' +
      '<div class="rounded-xl border border-slate-200 bg-white p-3"><p class="text-[10px] font-black uppercase text-slate-500">Último folio en la carpeta</p><p class="text-2xl font-black font-mono">' + pad(r.max) + '</p><p class="text-[11px] text-slate-500">Siguiente folio: ' + pad(siguiente) + '</p></div>' +
      '<div class="rounded-xl border p-3 ' + (estado.items.length ? 'border-amber-300 bg-amber-50' : 'border-emerald-300 bg-emerald-50') + '"><p class="text-[10px] font-black uppercase text-slate-500">Incongruencias</p><p class="text-2xl font-black">' + estado.items.length + '</p></div></div>';
    if (!estado.items.length) {
      html += '<div class="rounded-xl border border-emerald-300 bg-emerald-50 p-6 text-center text-emerald-900"><i class="fas fa-circle-check text-4xl"></i><p class="mt-2 text-lg font-extrabold">Todo está en orden</p><p class="text-sm">Cada folio de SALIDA_DIGITAL es único, consecutivo y está en el Historial.</p></div>';
    }
    tipos.forEach(function (t) {
      var lista = estado.items.filter(function (i) { return i.tipo === t; });
      var meta = TITULOS[t];
      html += '<section class="mb-4 rounded-xl border border-slate-200 bg-white p-3 shadow-sm"><h4 class="text-sm font-extrabold text-slate-900"><i class="fas ' + meta[1] + ' mr-1 text-amber-600"></i>' + meta[0] + ' <span class="ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px]">' + lista.length + '</span></h4><p class="mb-2 text-[11px] text-slate-500">' + meta[2] + '</p>';
      var grupoActual = null;
      lista.forEach(function (it) {
        if (t === 'duplicado' && it.grupo !== grupoActual) { grupoActual = it.grupo; html += '<p class="mt-3 text-xs font-black text-rose-700">Folio ' + esc(it.grupo) + '</p>'; }
        var archivosVer = it.archivo ? [it.archivo] : (it.vecinos || []);
        html += '<div data-cf-item="' + it.id + '" class="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 ring-amber-400">' +
          '<div class="min-w-0 flex-1"><p class="truncate text-xs font-bold text-slate-800">' + esc(it.titulo) + '</p><p class="text-[11px] text-slate-500">' + esc(it.detalle) + '</p></div>' +
          '<div class="flex flex-wrap items-center gap-2">' +
          archivosVer.map(function (a) { return '<button type="button" data-cf-ver="' + esc(a.nombre) + '" class="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50" title="Verificar: abrir ' + esc(a.nombre) + '"><i class="fas fa-eye mr-1"></i>' + (it.archivo ? 'Verificar' : esc(a.folio)) + '</button>'; }).join('') +
          '<select data-cf-accion="' + it.id + '" class="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs" aria-label="Decisión">' +
          it.acciones.map(function (a) { return '<option value="' + a + '"' + (it.accion === a ? ' selected' : '') + '>' + esc(ACCIONES[a]) + '</option>'; }).join('') +
          '</select></div></div>';
      });
      html += '</section>';
    });
    $('cfCuerpo').innerHTML = html;
    pie();
  }

  function pie() {
    var n = estado.items.filter(function (i) { return i.accion !== 'mantener'; }).length;
    $('cfPie').innerHTML = '<div class="text-xs text-slate-600">' + (n ? '<strong>' + n + '</strong> cambio(s) por aplicar. Contraseña de eliminación:' : 'Elige una decisión en cada incongruencia o cierra para dejar todo como está.') +
      (n ? ' <input id="cfClave" type="password" autocomplete="off" class="ml-1 w-28 rounded-lg border border-slate-300 px-2 py-1 text-xs" aria-label="Contraseña">' : '') + '</div>' +
      '<div class="flex gap-2"><button type="button" id="cfReanalizar" class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700"><i class="fas fa-rotate mr-1"></i>Volver a analizar</button>' +
      '<button type="button" data-cf-cerrar class="rounded-lg bg-slate-200 px-4 py-2 text-sm font-bold text-slate-700">Cerrar</button>' +
      '<button type="button" id="cfAplicar" ' + (n ? '' : 'disabled') + ' class="rounded-lg px-4 py-2 text-sm font-extrabold text-white ' + (n ? 'bg-amber-600 hover:bg-amber-500' : 'bg-slate-300 cursor-not-allowed') + '"><i class="fas fa-check mr-1"></i>Aplicar ' + n + '</button></div>';
    $('cfReanalizar').onclick = abrir;
    var b = $('cfAplicar'); if (b) b.onclick = confirmarAplicar;
  }

  async function confirmarAplicar() {
    var elegidos = estado.items.filter(function (i) { return i.accion !== 'mantener'; });
    if (!elegidos.length) return;
    if (!claveOk(($('cfClave') || {}).value)) { alert('Contraseña incorrecta.'); return; }
    var resumen = elegidos.map(function (i) { return '• ' + i.titulo + ' → ' + ACCIONES[i.accion]; }).join('\n');
    if (!confirm('Se aplicarán estos cambios:\n\n' + resumen + '\n\nLos archivos eliminados o renumerados se guardan en SALIDA_DIGITAL/' + PAPELERA + ' o ' + VERSIONES + '. ¿Continuar?')) return;
    estado.fase = 'aplicando';
    $('cfCuerpo').innerHTML = '<div class="flex h-full flex-col items-center justify-center gap-3 text-slate-600"><i class="fas fa-spinner fa-spin text-4xl text-amber-500"></i><p class="text-sm font-bold">Aplicando cambios…</p></div>';
    $('cfPie').innerHTML = '';
    reservados = [];
    var log = await aplicar(elegidos, []);
    try { await sincronizarFolioDesdeCarpeta(); } catch (e) { /* noop */ }
    try { if (window.SistemaAlmacenFolio) await window.SistemaAlmacenFolio.trasEliminar(); } catch (e) { /* noop */ }
    try { if (typeof renderHistorialTable === 'function') renderHistorialTable(); } catch (e) { /* noop */ }
    estado.fase = 'fin';
    $('cfCuerpo').innerHTML = '<div class="rounded-xl border border-slate-200 bg-white p-4"><p class="mb-2 text-sm font-extrabold">Resultado</p><ul class="space-y-1 text-xs">' +
      log.map(function (l) { return '<li class="' + (l.ok ? 'text-emerald-800' : 'text-rose-700') + '"><i class="fas ' + (l.ok ? 'fa-check' : 'fa-xmark') + ' mr-1"></i>' + esc(l.t) + '</li>'; }).join('') + '</ul></div>';
    $('cfPie').innerHTML = '<span class="text-xs text-slate-600">Siguiente folio: <strong class="font-mono">' + esc(getNextFolio()) + '</strong></span><div class="flex gap-2"><button type="button" id="cfReanalizar" class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700"><i class="fas fa-rotate mr-1"></i>Volver a analizar</button><button type="button" data-cf-cerrar class="rounded-lg bg-slate-200 px-4 py-2 text-sm font-bold text-slate-700">Cerrar</button></div>';
    $('cfReanalizar').onclick = abrir;
  }

  /* ------------------------------------------------------------------ */
  /* 5. Botón en Base de Datos → Historial                               */
  /* ------------------------------------------------------------------ */
  function asegurarBoton() {
    if (!puedeUsar()) return;
    var acciones = $('dbActionButtonsContainer');
    if (!acciones || $('corregirFoliosBoton')) return;
    var b = document.createElement('button');
    b.id = 'corregirFoliosBoton';
    b.type = 'button';
    b.className = 'bg-amber-600 hover:bg-amber-500 text-white px-3.5 py-2 rounded-lg text-sm font-medium transition flex items-center gap-1.5 shadow';
    b.title = 'Analiza SALIDA_DIGITAL y muestra folios repetidos, faltantes o sin registro';
    b.innerHTML = '<i class="fas fa-screwdriver-wrench"></i> Corregir Folios';
    b.onclick = abrir;
    acciones.insertBefore(b, acciones.firstChild);
  }
  var origSwitch = window.switchDbSection;
  if (typeof origSwitch === 'function') {
    window.switchDbSection = function (section) {
      var r = origSwitch.apply(this, arguments);
      if (section === 'historial') setTimeout(asegurarBoton, 0);
      return r;
    };
  }

  window.SistemaAlmacenCorregirFolios = { abrir: abrir, _analizar: analizar };
})();
