/*
 * Sistema Almacén · v1.8 · Diseño de Nota de Salida compartido (tiempo real)
 * ------------------------------------------------------------------
 * - El editor de diseño sigue siendo exclusivo de ADMIN.
 * - Cuando el ADMIN guarda el diseño (o restaura el de fábrica), se publica en
 *   BASE_DATOS/diseno_nota_salida.json.
 * - Todos los equipos revisan ese archivo cada pocos segundos y aplican el diseño
 *   en cuanto cambia: pantalla, impresión y notas guardadas en SALIDA_DIGITAL.
 * No cambia el editor: solo envuelve saveNoteDesignEdit y emergencyResetNoteDesign.
 */
(function () {
  'use strict';

  var ARCHIVO = 'diseno_nota_salida.json';
  var CLAVE_APLICADO = 'SistemaAlmacen_DisenoNotaAplicado_v1';
  var INTERVALO = 4000;
  var revisando = false;
  var inicial = true; // la primera revisión al abrir el sistema se aplica sin aviso

  function disponible() {
    return typeof NOTE_DESIGN_STORAGE_KEY !== 'undefined' && typeof normalizeNoteDesignConfig === 'function'
      && typeof applyNoteDesignToDocument === 'function' && typeof NOTE_DESIGN_FACTORY !== 'undefined';
  }
  function rol() { try { return currentSessionAccount ? String(currentSessionAccount.role || '').trim().toUpperCase() : ''; } catch (e) { return ''; } }
  function usuario() { try { return currentSessionAccount ? String(currentSessionAccount.fullName || currentSessionAccount.username || '') : ''; } catch (e) { return ''; } }
  async function baseDatos(crear) {
    if (typeof salidasDirHandle === 'undefined' || !salidasDirHandle) return null;
    return salidasDirHandle.getDirectoryHandle('BASE_DATOS', { create: !!crear });
  }
  async function leer() {
    var dir = await baseDatos(false);
    if (!dir) return null;
    try {
      var h = await dir.getFileHandle(ARCHIVO, { create: false });
      return JSON.parse(await (await h.getFile()).text());
    } catch (e) { return null; }
  }
  async function publicar(config) {
    var dir = await baseDatos(true);
    if (!dir) throw new Error('No hay carpeta enlazada (abre el sistema con el lanzador).');
    var datos = { schemaVersion: 1, config: config ? normalizeNoteDesignConfig(config) : null, updatedAt: new Date().toISOString(), updatedBy: usuario() };
    var h = await dir.getFileHandle(ARCHIVO, { create: true });
    var w = await h.createWritable();
    await w.write(JSON.stringify(datos, null, 2));
    await w.close();
    try { localStorage.setItem(CLAVE_APLICADO, datos.updatedAt); } catch (e) { /* noop */ }
    return datos;
  }

  function aviso(texto) {
    var t = document.getElementById('disenoCompartidoAviso');
    if (!t) {
      t = document.createElement('div');
      t.id = 'disenoCompartidoAviso';
      t.className = 'no-print';
      t.setAttribute('role', 'status');
      t.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:9999;background:#0f172a;color:#fff;padding:10px 16px;border-radius:10px;font:600 13px Inter,Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);transition:opacity .3s';
      document.body.appendChild(t);
    }
    t.textContent = texto;
    t.style.opacity = '1';
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.style.opacity = '0'; }, 4500);
  }

  // Aplica en este equipo el diseño publicado (si es más nuevo que el último aplicado).
  async function revisar(forzarAviso) {
    if (revisando || !disponible()) return;
    revisando = true;
    try {
      var d = await leer();
      if (!d || !d.updatedAt) return;
      var aplicado = '';
      try { aplicado = localStorage.getItem(CLAVE_APLICADO) || ''; } catch (e) { /* noop */ }
      if (aplicado === d.updatedAt) return;
      var config = d.config ? normalizeNoteDesignConfig(d.config) : JSON.parse(JSON.stringify(NOTE_DESIGN_FACTORY));
      try {
        if (d.config) localStorage.setItem(NOTE_DESIGN_STORAGE_KEY, JSON.stringify(config));
        else localStorage.removeItem(NOTE_DESIGN_STORAGE_KEY);
        localStorage.setItem(CLAVE_APLICADO, d.updatedAt);
      } catch (e) { /* noop */ }
      noteDesignConfig = config;
      applyNoteDesignToDocument(noteDesignConfig);
      if (!inicial || forzarAviso) aviso('Se aplicó el diseño de la Nota de Salida actualizado por ADMIN' + (d.updatedBy ? ' (' + d.updatedBy + ')' : '') + '.');
    } catch (e) {
      console.warn('Diseño compartido: no se pudo revisar', e);
    } finally { revisando = false; inicial = false; }
  }

  /* ---------------- Guardar (ADMIN) → publicar para todos ---------------- */
  var guardarOriginal = window.saveNoteDesignEdit;
  if (typeof guardarOriginal === 'function') {
    window.saveNoteDesignEdit = function () {
      var antes = null; try { antes = localStorage.getItem(NOTE_DESIGN_STORAGE_KEY); } catch (e) { /* noop */ }
      var abierto = !!(typeof noteDesignDraft !== 'undefined' && noteDesignDraft);
      var r = guardarOriginal.apply(this, arguments);
      var despues = null; try { despues = localStorage.getItem(NOTE_DESIGN_STORAGE_KEY); } catch (e) { /* noop */ }
      if (rol() === 'ADMIN' && abierto && despues && (despues !== antes || !(typeof noteDesignDraft !== 'undefined' && noteDesignDraft))) {
        publicar(noteDesignConfig)
          .then(function () { aviso('Diseño publicado: se aplicará en todos los equipos en unos segundos.'); try { if (typeof window.auditRecord === 'function') window.auditRecord('basedatos', 'Publicó diseño de Nota de Salida para todos los usuarios', ''); } catch (e) { /* noop */ } })
          .catch(function (e) { alert('El diseño se guardó en este equipo, pero no se pudo publicar para todos los usuarios:\n' + (e.message || e)); });
      }
      return r;
    };
  }

  var restaurarOriginal = window.emergencyResetNoteDesign;
  if (typeof restaurarOriginal === 'function') {
    window.emergencyResetNoteDesign = function () {
      // Se detecta si el ADMIN confirmó la restauración en el cuadro de confirmación original.
      var confirmo = false, confirmOriginal = window.confirm;
      window.confirm = function () { var v = confirmOriginal.apply(window, arguments); confirmo = !!v; return v; };
      var r;
      try { r = restaurarOriginal.apply(this, arguments); } finally { window.confirm = confirmOriginal; }
      if (rol() === 'ADMIN' && confirmo) {
        publicar(null)
          .then(function () { aviso('Diseño de fábrica publicado para todos los equipos.'); })
          .catch(function (e) { alert('Se restauró en este equipo, pero no se pudo publicar para todos:\n' + (e.message || e)); });
      }
      return r;
    };
  }

  /* ---------------- Revisión periódica en todos los equipos ---------------- */
  function arrancar() {
    revisar(false);
    setInterval(function () { if (!document.hidden) revisar(false); }, INTERVALO);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) revisar(false); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(arrancar, 1500); });
  else setTimeout(arrancar, 1500);

  window.SistemaAlmacenDisenoCompartido = { revisar: revisar, publicar: publicar };
})();
