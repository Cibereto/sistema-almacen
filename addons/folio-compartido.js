/*
 * Folio compartido entre las computadoras.
 *
 *  - Cada pocos segundos revisa SALIDA_DIGITAL y BASE_DATOS/historial.json. Si otra
 *    computadora guardó una Nota de Salida, el folio de esta se actualiza solo y se avisa.
 *  - Justo antes de guardar, vuelve a leer historial.json y relaciones.json de la carpeta
 *    y recalcula el folio. Así una computadora no borra la nota que otra acaba de guardar
 *    (antes cada equipo reescribía el historial con su propia copia).
 *  - Después de guardar, comprueba que ningún otro equipo haya usado el mismo folio en el
 *    mismo momento (posible si Google Drive todavía no sincronizaba) y avisa si ocurre.
 */
(function () {
  'use strict';
  if (window.__folioCompartidoCargado) return;
  window.__folioCompartidoCargado = true;

  var INTERVALO_MS = 4000;
  var revisando = false;
  var guardando = false; // mientras este equipo guarda, la revisión periódica no toca el folio
  var escriturasPendientes = 0;
  var ultimaEscritura = 0;
  var ultimoModHistorial = null;
  var bajadaPendiente = null; // un folio menor se confirma en dos revisiones seguidas
  var verificaciones = [];

  function $(id) { return document.getElementById(id); }
  function pad(n) { return String(n).padStart(4, '0'); }
  function haySesion() { try { return typeof currentSessionAccount !== 'undefined' && !!currentSessionAccount; } catch (e) { return false; } }
  function carpeta() { try { return (typeof salidasDirHandle !== 'undefined' && salidasDirHandle) ? salidasDirHandle : null; } catch (e) { return null; } }

  /* ------------------------------------------------------------------ */
  /* Aviso flotante                                                      */
  /* ------------------------------------------------------------------ */
  function aviso(texto, tipo, fijo) {
    var box = $('folioCompartidoAviso');
    if (!box) {
      box = document.createElement('div');
      box.id = 'folioCompartidoAviso';
      box.className = 'no-print';
      box.setAttribute('role', 'status');
      box.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:210;max-width:min(620px,94vw);font:600 13px/1.45 Inter,system-ui,sans-serif;padding:10px 14px;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.28);display:flex;gap:10px;align-items:flex-start';
      document.body.appendChild(box);
    }
    var colores = { info: ['#1e3a8a', '#fff'], alerta: ['#9f1239', '#fff'] };
    var c = colores[tipo] || colores.info;
    box.style.background = c[0]; box.style.color = c[1];
    box.innerHTML = '<i class="fas ' + (tipo === 'alerta' ? 'fa-triangle-exclamation' : 'fa-arrows-rotate') + '" style="margin-top:3px"></i><span style="flex:1"></span><button type="button" aria-label="Cerrar aviso" style="background:rgba(255,255,255,.18);border-radius:6px;padding:0 8px;font-weight:800">×</button>';
    box.querySelector('span').textContent = texto;
    box.querySelector('button').onclick = function () { box.remove(); };
    clearTimeout(box._t);
    if (!fijo) box._t = setTimeout(function () { if (box.parentNode) box.remove(); }, 9000);
  }

  /* ------------------------------------------------------------------ */
  /* Lectura de la carpeta                                               */
  /* ------------------------------------------------------------------ */
  async function maxFolioArchivos(dir) {
    var max = 0;
    var porFolio = {};
    try {
      var salida = await dir.getDirectoryHandle('SALIDA_DIGITAL', { create: false });
      for await (var entry of salida.values()) {
        if (entry.kind !== 'file' || !/\.html$/i.test(entry.name)) continue;
        var m = entry.name.match(/^(\d{4})[-_]/);
        if (!m) continue;
        var n = parseInt(m[1], 10);
        if (n > max) max = n;
        (porFolio[m[1]] = porFolio[m[1]] || []).push(entry.name);
      }
    } catch (e) { /* sin carpeta SALIDA_DIGITAL todavía */ }
    return { max: max, porFolio: porFolio };
  }

  async function leerJsonDisco(dir, nombre) {
    var db = await dir.getDirectoryHandle('BASE_DATOS', { create: false });
    var fh = await db.getFileHandle(nombre, { create: false });
    var file = await fh.getFile();
    var texto = await file.text();
    return { datos: JSON.parse(texto), texto: texto, mod: file.lastModified };
  }

  function maxFolioHistorial(lista) {
    var max = 0;
    (Array.isArray(lista) ? lista : []).forEach(function (h) {
      var f = String(h && h.folio || '');
      if (/^\d+$/.test(f)) { var n = parseInt(f, 10); if (n > max) max = n; }
    });
    return max;
  }

  function formularioConDatos() {
    var algo = ['cargueseA', 'conceptoS', 'entregadoA'].some(function (id) { return $(id) && $(id).value.trim(); });
    if (algo) return true;
    var total = (typeof rowCount === 'number') ? rowCount : 0;
    for (var i = 1; i <= total; i++) { var d = $('desc-' + i); if (d && d.value.trim()) return true; }
    return false;
  }

  function puedeReemplazarLocal() {
    return escriturasPendientes === 0 && (Date.now() - ultimaEscritura) > 3000;
  }

  /* Copia en este equipo lo que otra computadora guardó en historial/relaciones. */
  function actualizarCopiaLocal(clave, datos) {
    if (!Array.isArray(datos) || !puedeReemplazarLocal()) return false;
    var nuevo = JSON.stringify(datos);
    if (localStorage.getItem(clave) === nuevo) return false;
    localStorage.setItem(clave, nuevo);
    return true;
  }

  async function revisar(origen) {
    var dir = carpeta();
    if (revisando || !dir || !haySesion()) return null;
    if (guardando && origen !== 'guardar') return null;
    revisando = true;
    try {
      var archivos = await maxFolioArchivos(dir);
      var maxHist = 0;
      var historialLeido = false;
      try {
        var hist = await leerJsonDisco(dir, 'historial.json');
        maxHist = maxFolioHistorial(hist.datos);
        historialLeido = Array.isArray(hist.datos);
        if (ultimoModHistorial !== hist.mod || origen === 'guardar') {
          ultimoModHistorial = hist.mod;
          var cambio = actualizarCopiaLocal('refacciones_historial_v7', hist.datos);
          if (cambio) refrescarVistaHistorial();
        }
      } catch (e) { /* historial aún no existe */ }

      var siguiente = Math.max(archivos.max, maxHist) + 1;
      var local = parseInt(localStorage.getItem('refacciones_folio') || '1', 10) || 1;
      var editando = (typeof isEditingFolio !== 'undefined' && isEditingFolio);
      var congelado = (typeof pendingFolioUpdate !== 'undefined' && pendingFolioUpdate);
      if (siguiente > local) {
        var mostrado = $('displayFolio') ? $('displayFolio').innerText.trim() : '';
        localStorage.setItem('refacciones_folio', String(siguiente));
        if (!editando && !congelado) {
          if (typeof updateFolioDisplay === 'function') updateFolioDisplay();
          if (origen !== 'guardar' && mostrado && mostrado !== pad(siguiente)) {
            aviso(formularioConDatos()
              ? 'Otra computadora guardó la nota con folio ' + pad(siguiente - 1) + '. El folio de esta nota cambió a ' + pad(siguiente) + ' para no duplicarlo.'
              : 'Folio actualizado: otra computadora guardó la nota ' + pad(siguiente - 1) + '. La siguiente nota será la ' + pad(siguiente) + '.', 'info');
          }
        }
        bajadaPendiente = null;
      } else if (siguiente < local && historialLeido && !editando && !congelado) {
        // A la inversa: se eliminó la última nota guardada (en la carpeta y en el historial).
        // Se confirma en dos revisiones seguidas para no reaccionar a un momento de
        // sincronización de Drive; si la eliminación se hizo en este equipo, es inmediato.
        if (origen === 'eliminar' || bajadaPendiente === siguiente) {
          bajadaPendiente = null;
          var antes = $('displayFolio') ? $('displayFolio').innerText.trim() : pad(local);
          localStorage.setItem('refacciones_folio', String(siguiente));
          if (typeof updateFolioDisplay === 'function') updateFolioDisplay();
          if (antes !== pad(siguiente)) {
            aviso('Se eliminó la nota con folio ' + pad(siguiente) + (siguiente < local - 1 ? ' (y posteriores)' : '') + '. El folio ' + (formularioConDatos() ? 'de esta nota' : 'siguiente') + ' regresó a ' + pad(siguiente) + '.', 'info');
          }
        } else {
          bajadaPendiente = siguiente;
        }
      } else {
        bajadaPendiente = null;
      }
      revisarDuplicados(archivos.porFolio);
      return siguiente;
    } catch (error) {
      console.warn('No se pudo revisar el folio compartido:', error);
      return null;
    } finally {
      revisando = false;
    }
  }

  function refrescarVistaHistorial() {
    try {
      var db = $('db-view');
      if (db && !db.classList.contains('hidden') && typeof currentDbSection !== 'undefined' && currentDbSection === 'historial' && typeof renderHistorialTable === 'function') renderHistorialTable();
    } catch (e) { /* noop */ }
  }

  /* Verifica, después de guardar, que el folio propio no aparezca en otro archivo. */
  function revisarDuplicados(porFolio) {
    var ahora = Date.now();
    verificaciones = verificaciones.filter(function (v) {
      var archivos = (porFolio[v.folio] || []).filter(function (n) { return n !== v.archivo && !/duplicado|reemplazada/i.test(n); });
      if (archivos.length) {
        aviso('Atención: el folio ' + v.folio + ' también se guardó desde otra computadora (' + archivos.join(', ') + '). Revisa el Historial para corregirlo.', 'alerta', true);
        if (typeof window.auditRecord === 'function') { try { window.auditRecord('cambio', 'Folio duplicado detectado', 'Folio ' + v.folio + ': ' + archivos.join(', ')); } catch (e) { /* noop */ } }
        return false;
      }
      return ahora - v.desde < 180000; // se vigila durante 3 minutos
    });
  }

  /* ------------------------------------------------------------------ */
  /* Envolturas                                                          */
  /* ------------------------------------------------------------------ */
  function envolver(nombre, fabrica) {
    var original = window[nombre];
    if (typeof original === 'function') window[nombre] = fabrica(original);
  }

  // Se cuentan las escrituras en curso para no reemplazar la copia local a mitad de un guardado.
  envolver('syncJsonToFolder', function (orig) {
    return async function () {
      escriturasPendientes++;
      try { return await orig.apply(this, arguments); }
      finally { escriturasPendientes--; ultimaEscritura = Date.now(); }
    };
  });

  // El folio se calcula también con historial.json (no solo con los archivos de SALIDA_DIGITAL).
  envolver('sincronizarFolioDesdeCarpeta', function (orig) {
    return async function () {
      var r = await orig.apply(this, arguments);
      var dir = carpeta();
      if (dir) {
        try {
          var hist = await leerJsonDisco(dir, 'historial.json');
          var siguiente = maxFolioHistorial(hist.datos) + 1;
          var local = parseInt(localStorage.getItem('refacciones_folio') || '1', 10) || 1;
          if (siguiente > local) {
            localStorage.setItem('refacciones_folio', String(siguiente));
            var editando = (typeof isEditingFolio !== 'undefined' && isEditingFolio);
            var congelado = (typeof pendingFolioUpdate !== 'undefined' && pendingFolioUpdate);
            if (!editando && !congelado && typeof updateFolioDisplay === 'function') updateFolioDisplay();
          }
        } catch (e) { /* noop */ }
      }
      return r;
    };
  });

  // Antes de guardar: datos frescos de la carpeta y folio recalculado.
  envolver('saveStyledDocument', function (orig) {
    return async function () {
      var dir = carpeta();
      var esNueva = !(typeof isEditingFolio !== 'undefined' && isEditingFolio) && !(typeof pendingFolioUpdate !== 'undefined' && pendingFolioUpdate);
      if (dir) {
        try {
          var hist = await leerJsonDisco(dir, 'historial.json');
          if (Array.isArray(hist.datos)) { localStorage.setItem('refacciones_historial_v7', JSON.stringify(hist.datos)); ultimoModHistorial = hist.mod; }
        } catch (e) { /* se usa la copia local */ }
        try {
          var rel = await leerJsonDisco(dir, 'relaciones.json');
          if (Array.isArray(rel.datos)) localStorage.setItem('refacciones_relaciones_v7', JSON.stringify(rel.datos));
        } catch (e) { /* noop */ }
        if (esNueva) await revisar('guardar');
      }
      var folio = esNueva && typeof getNextFolio === 'function' ? getNextFolio() : null;
      var resultado;
      guardando = true;
      try { resultado = await orig.apply(this, arguments); }
      finally { guardando = false; }
      if (esNueva && folio && typeof isDocumentSaved !== 'undefined' && isDocumentSaved) {
        // El siguiente folio es exactamente el guardado + 1 (nunca +2). Si otra computadora ya
        // guardó uno mayor, la revisión periódica lo subirá en cuanto lo detecte.
        var siguienteLocal = parseInt(folio, 10) + 1;
        var actualLocal = parseInt(localStorage.getItem('refacciones_folio') || '0', 10) || 0;
        if (actualLocal !== siguienteLocal) localStorage.setItem('refacciones_folio', String(siguienteLocal));
        var carguese = ($('cargueseA') && $('cargueseA').value.trim()) || 'GENERAL';
        verificaciones.push({ folio: folio, archivo: folio + '-' + carguese.replace(/[\/\\:*?"<>|\s]/g, '_') + '.html', desde: Date.now() });
      }
      return resultado;
    };
  });

  /* ------------------------------------------------------------------ */
  /* Revisión periódica                                                  */
  /* ------------------------------------------------------------------ */
  setInterval(function () {
    if (document.hidden) return;
    revisar('periodico');
  }, INTERVALO_MS);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) revisar('visible'); });
  window.addEventListener('focus', function () { revisar('foco'); });

  window.SistemaAlmacenFolio = {
    revisar: function () { return revisar('manual'); },
    trasEliminar: function () { return revisar('eliminar'); },
    aviso: aviso
  };
})();
