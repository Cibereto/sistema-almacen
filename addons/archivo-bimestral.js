/*
 * Sistema Almacén · v1.11 · Archivado bimestral con ZIP
 * ------------------------------------------------------------------
 * Bimestres: 1 Ene-Feb · 2 Mar-Abr · 3 May-Jun · 4 Jul-Ago · 5 Sep-Oct · 6 Nov-Dic.
 * Crea <raíz>\ARCHIVO_BIMESTRAL\<año>\ARCHIVO_BIMESTRE N (MES 1 - MES 2) con:
 *   BASE_DATOS (copia completa: inventarios, aguas, paradores, proveedores/catálogo,
 *   papelería Marly DAF, ENTRADAS…), LISTA_CATALOGO, EXTRACTOS_BIMESTRE (salidas y
 *   entradas del bimestre) y los documentos del bimestre de SALIDA_DIGITAL,
 *   SALIDA_MANUAL y ENTRADAS_ALMACEN; y lo comprime en un .ZIP al lado.
 * La copia y el ZIP los hace el lanzador (PowerShell) en un hilo aparte.
 * Automático: a partir del 1 de enero de 2027, al iniciar cada bimestre se archiva el
 * bimestre anterior (una sola PC lo hace; las demás lo ven como hecho).
 * Registro: BASE_DATOS/archivo_bimestral.json.
 */
(function () {
  'use strict';

  var MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
  var REGISTRO = 'archivo_bimestral.json';
  var AUTO_DESDE = '2027-01-01';
  var BLOQUEO_HORAS = 3;
  var H = { 'X-Almacen': '1' };
  var corriendo = false;

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function rol() { try { return currentSessionAccount ? String(currentSessionAccount.role || '').trim().toUpperCase() : ''; } catch (e) { return ''; } }
  function usuario() { try { return currentSessionAccount ? String(currentSessionAccount.fullName || currentSessionAccount.username || '') : ''; } catch (e) { return ''; } }
  function puede() { return ['ADMIN', 'ALMACEN'].indexOf(rol()) >= 0; }
  function raiz() { return (typeof salidasDirHandle !== 'undefined' && salidasDirHandle) ? salidasDirHandle : null; }
  function hayLanzador() { return location.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(location.hostname); }
  function nombreCarpeta(b) { var i = (b - 1) * 2; return 'ARCHIVO_BIMESTRE ' + b + ' (' + MESES[i] + ' - ' + MESES[i + 1] + ')'; }
  function bimestreDe(fecha) { return Math.floor(fecha.getMonth() / 2) + 1; }
  function anterior(fecha) { var b = bimestreDe(fecha); return b === 1 ? { anio: fecha.getFullYear() - 1, bimestre: 6 } : { anio: fecha.getFullYear(), bimestre: b - 1 }; }
  function rango(anio, b) { var ini = new Date(anio, (b - 1) * 2, 1, 0, 0, 0); var fin = new Date(anio, (b - 1) * 2 + 2, 1, 0, 0, 0); return { ini: ini, fin: fin }; }
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function dentro(d, r) { return d instanceof Date && !isNaN(d.getTime()) && d >= r.ini && d < r.fin; }
  function fechaHistorial(h) {
    var d = h && h.fechaISO ? new Date(h.fechaISO) : null;
    if (d && !isNaN(d.getTime())) return d;
    var m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(h && h.fecha || ''));
    return m ? new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1])) : null;
  }

  /* ---------------- Registro compartido ---------------- */
  async function dirBase(crear) { var r = raiz(); if (!r) return null; return r.getDirectoryHandle('BASE_DATOS', { create: !!crear }); }
  async function leerRegistro() {
    try { var d = await dirBase(false); var h = await d.getFileHandle(REGISTRO); var j = JSON.parse(await (await h.getFile()).text()); if (!j.archivados) j.archivados = []; if (!j.automatico) j.automatico = { activo: true, desde: AUTO_DESDE }; return j; }
    catch (e) { return { schemaVersion: 1, archivados: [], automatico: { activo: true, desde: AUTO_DESDE } }; }
  }
  async function guardarRegistro(j) {
    var d = await dirBase(true); var h = await d.getFileHandle(REGISTRO, { create: true });
    var w = await h.createWritable(); await w.write(JSON.stringify(j, null, 2)); await w.close();
  }
  function hecho(reg, anio, b) { return reg.archivados.some(function (a) { return a.anio === anio && a.bimestre === b && a.ok; }); }

  /* ---------------- Extractos y lista de documentos del bimestre ---------------- */
  async function carpetaDestino(anio, b) {
    var r = raiz();
    var a = await r.getDirectoryHandle('ARCHIVO_BIMESTRAL', { create: true });
    var y = await a.getDirectoryHandle(String(anio), { create: true });
    var c = await y.getDirectoryHandle(nombreCarpeta(b), { create: true });
    return c.getDirectoryHandle('EXTRACTOS_BIMESTRE', { create: true });
  }
  async function escribir(dir, nombre, texto) { var h = await dir.getFileHandle(nombre, { create: true }); var w = await h.createWritable(); await w.write(texto); await w.close(); }
  async function nombresEn(carpeta) {
    var out = [];
    try {
      var d = await raiz().getDirectoryHandle(carpeta, { create: false });
      for await (var entry of d.values()) { if (entry.kind === 'file') out.push(entry.name); }
    } catch (e) { /* carpeta inexistente: sin archivos */ }
    return out;
  }
  async function prepararExtractos(anio, b) {
    var r = rango(anio, b);
    var historial = [];
    try { historial = typeof getHistorial === 'function' ? getHistorial() : []; } catch (e) { historial = []; }
    var salidas = historial.filter(function (h) { return dentro(fechaHistorial(h), r); });
    var entradas = [];
    try { if (window.SistemaAlmacenEntradas && window.SistemaAlmacenEntradas._cargar) { var s = await window.SistemaAlmacenEntradas._cargar(); entradas = (s.entradas || []).filter(function (e) { return dentro(new Date(e.creadaEn), r); }); } } catch (e) { entradas = []; }
    var lista = [];
    var digitales = await nombresEn('SALIDA_DIGITAL');
    var manuales = await nombresEn('SALIDA_MANUAL');
    salidas.forEach(function (h) {
      var f = String(h.folio || '');
      if (!f) return;
      digitales.forEach(function (n) { if (n.indexOf(f + '-') === 0) lista.push('SALIDA_DIGITAL/' + n); });
      manuales.forEach(function (n) { if (n === f + '.pdf' || n.indexOf(f + '-') === 0 || n.indexOf(f + '.') === 0 || (h.archivoPdf && n === h.archivoPdf)) lista.push('SALIDA_MANUAL/' + n); });
    });
    entradas.forEach(function (e) {
      if (e.pdf && e.pdf.archivo) lista.push('ENTRADAS_ALMACEN/' + e.pdf.archivo);
      lista.push('ENTRADAS_ALMACEN/' + (e.nota || e.folio + '.html'));
    });
    lista = lista.filter(function (x, i) { return lista.indexOf(x) === i; });
    var dir = await carpetaDestino(anio, b);
    var meta = { anio: anio, bimestre: b, carpeta: nombreCarpeta(b), desde: ymd(r.ini), hasta: ymd(new Date(r.fin.getTime() - 1)), generado: new Date().toISOString(), por: usuario() };
    await escribir(dir, 'salidas_bimestre.json', JSON.stringify(Object.assign({}, meta, { total: salidas.length, salidas: salidas }), null, 2));
    await escribir(dir, 'entradas_bimestre.json', JSON.stringify(Object.assign({}, meta, { total: entradas.length, entradas: entradas }), null, 2));
    await escribir(dir, 'lista_archivos.json', JSON.stringify(Object.assign({}, meta, { archivos: lista }), null, 2));
    return { salidas: salidas.length, entradas: entradas.length, documentos: lista.length };
  }

  /* ---------------- Ejecución ---------------- */
  async function api(accion, params) {
    var q = Object.keys(params || {}).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    var r = await fetch('/__api/' + accion + (q ? '?' + q : ''), { headers: H, cache: 'no-store' });
    var j = await r.json().catch(function () { return {}; });
    if (r.status === 404 && /acci[oó]n desconocida/i.test(j.mensaje || '')) throw new Error('El lanzador de esta computadora es de una versión anterior. Cierra el sistema y ejecuta una vez INSTALAR_ACCESO_DIRECTO.bat.');
    if (!r.ok) throw new Error(j.mensaje || ('El lanzador respondió ' + r.status));
    return j;
  }
  function esperar(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function archivar(anio, b, progreso, automatico) {
    if (corriendo) throw new Error('Ya hay un archivado en curso en esta computadora.');
    if (!hayLanzador() || !raiz()) throw new Error('El archivado necesita el sistema abierto con el acceso directo "Sistema Almacén" (lanzador).');
    corriendo = true;
    progreso = progreso || function () {};
    var reg = await leerRegistro();
    try {
      // Bloqueo compartido para que dos PCs no archiven lo mismo a la vez.
      var b0 = reg.enCurso;
      if (b0 && b0.anio === anio && b0.bimestre === b && (Date.now() - new Date(b0.en).getTime()) < BLOQUEO_HORAS * 3600e3 && b0.pc !== equipo()) throw new Error('Otra computadora (' + b0.pc + ') está archivando este bimestre.');
      reg.enCurso = { anio: anio, bimestre: b, en: new Date().toISOString(), pc: equipo(), por: usuario() };
      await guardarRegistro(reg);
      progreso('Preparando extractos de salidas y entradas del bimestre…');
      var ext = await prepararExtractos(anio, b);
      progreso('Copiando información y comprimiendo (' + ext.salidas + ' salida(s), ' + ext.entradas + ' entrada(s), ' + ext.documentos + ' documento(s))…');
      var ini = await api('archivar-bimestre', { anio: anio, bimestre: b });
      if (!ini.ok && !ini.enCurso) throw new Error(ini.mensaje || 'No se pudo iniciar el archivado.');
      var est;
      for (;;) {
        await esperar(1500);
        est = await api('archivar-estado');
        if (est.estado === 'Running' || est.estado === 'NotStarted') { progreso('Copiando y comprimiendo… ' + est.segundos + ' s'); continue; }
        break;
      }
      var res = est.resultado || {};
      reg = await leerRegistro();
      delete reg.enCurso;
      var ok = est.estado === 'Completed' && res.ok !== false;
      reg.archivados = reg.archivados.filter(function (a) { return !(a.anio === anio && a.bimestre === b); });
      reg.archivados.push({ anio: anio, bimestre: b, carpeta: 'ARCHIVO_BIMESTRAL/' + anio + '/' + nombreCarpeta(b), zip: 'ARCHIVO_BIMESTRAL/' + anio + '/' + nombreCarpeta(b) + '.zip', ok: ok, en: new Date().toISOString(), por: usuario(), pc: equipo(), automatico: !!automatico, salidas: ext.salidas, entradas: ext.entradas, documentos: ext.documentos, copiados: res.copiados || 0, faltantes: res.faltantes || 0, errores: (res.errores || []).slice(0, 10), zipBytes: res.zipBytes || 0, mensaje: res.mensaje || '' });
      reg.archivados.sort(function (x, y) { return (x.anio - y.anio) || (x.bimestre - y.bimestre); });
      await guardarRegistro(reg);
      try { if (typeof window.auditRecord === 'function') window.auditRecord('basedatos', 'Archivado bimestral ' + nombreCarpeta(b) + ' ' + anio + (automatico ? ' (automático)' : ''), (ok ? 'ZIP creado' : 'Con errores') + '; ' + (res.copiados || 0) + ' archivo(s)'); } catch (e) { /* noop */ }
      if (!ok) throw new Error(res.mensaje || ((res.errores || [])[0]) || 'El archivado terminó con errores.');
      return reg.archivados.filter(function (a) { return a.anio === anio && a.bimestre === b; })[0];
    } catch (e) {
      try { var r2 = await leerRegistro(); if (r2.enCurso && r2.enCurso.pc === equipo()) { delete r2.enCurso; await guardarRegistro(r2); } } catch (x) { /* noop */ }
      throw e;
    } finally { corriendo = false; }
  }
  function equipo() { var k = 'SistemaAlmacen_IdEquipo_v1', v = ''; try { v = localStorage.getItem(k); if (!v) { v = 'PC-' + Math.random().toString(36).slice(2, 8).toUpperCase(); localStorage.setItem(k, v); } } catch (e) { v = 'PC'; } return v; }

  /* ---------------- Automático ---------------- */
  async function revisarAutomatico() {
    if (corriendo || !puede() || !hayLanzador() || !raiz()) return;
    var hoy = new Date();
    var reg = await leerRegistro();
    if (!reg.automatico.activo) return;
    var desde = new Date((reg.automatico.desde || AUTO_DESDE) + 'T00:00:00');
    if (hoy < desde) return;
    var p = anterior(hoy);
    if (hecho(reg, p.anio, p.bimestre)) return;
    if (reg.enCurso && (Date.now() - new Date(reg.enCurso.en).getTime()) < BLOQUEO_HORAS * 3600e3) return;
    aviso('Archivando automáticamente ' + nombreCarpeta(p.bimestre) + ' ' + p.anio + '…');
    try { var a = await archivar(p.anio, p.bimestre, null, true); aviso('Archivo bimestral listo: ' + a.carpeta + '.zip'); }
    catch (e) { console.warn('Archivado automático:', e); aviso('No se pudo archivar automáticamente: ' + (e.message || e)); }
  }
  function aviso(t) {
    var a = $('abAviso');
    if (!a) { a = document.createElement('div'); a.id = 'abAviso'; a.className = 'no-print'; a.setAttribute('role', 'status'); a.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:9999;background:#1e1b4b;color:#fff;padding:10px 14px;border-radius:10px;font:600 12px Inter,Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);max-width:380px'; document.body.appendChild(a); }
    a.textContent = t; a.style.display = 'block'; clearTimeout(a._t); a._t = setTimeout(function () { a.style.display = 'none'; }, 8000);
  }

  /* ---------------- Ventana ---------------- */
  async function abrir() {
    if (!puede()) { alert('El archivo bimestral lo manejan ADMIN y ALMACEN.'); return; }
    var hoy = new Date(), p = anterior(hoy);
    var reg = await leerRegistro();
    var m = $('abModal');
    if (!m) { m = document.createElement('div'); m.id = 'abModal'; m.className = 'no-print fixed inset-0 z-[135] hidden items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); document.body.appendChild(m); }
    var anios = []; for (var y = hoy.getFullYear() + (bimestreDe(hoy) === 6 ? 0 : 0); y >= 2025; y--) anios.push(y);
    m.innerHTML = '<div class="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex items-center justify-between bg-indigo-950 px-5 py-3 text-white"><div><p class="text-[10px] font-black uppercase tracking-[.2em] text-indigo-200">Base de Datos</p><h3 class="text-base font-extrabold"><i class="fas fa-box-archive mr-2"></i>Archivo bimestral</h3></div><button type="button" id="abCerrar" class="rounded-lg bg-white/10 px-3 py-1 text-sm font-bold">✕</button></div>' +
      '<div class="flex-1 space-y-4 overflow-auto p-5">' +
      '<p class="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950">Crea la carpeta <strong>ARCHIVO_BIMESTRAL/&lt;año&gt;/ARCHIVO_BIMESTRE # (MES 1 - MES 2)</strong> con la base de datos completa (inventarios, paradores, proveedores, papelería, entradas), los extractos de salidas y entradas del bimestre y sus documentos, y la comprime en un <strong>.ZIP</strong> en la misma ubicación. No borra nada del sistema.</p>' +
      '<div class="flex flex-wrap items-end gap-3"><label class="text-xs font-bold text-slate-600">Año<select id="abAnio" class="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm">' + anios.map(function (a) { return '<option ' + (a === p.anio ? 'selected' : '') + '>' + a + '</option>'; }).join('') + '</select></label>' +
      '<label class="text-xs font-bold text-slate-600">Bimestre<select id="abBim" class="mt-1 block rounded-lg border border-slate-300 px-3 py-2 text-sm">' + [1, 2, 3, 4, 5, 6].map(function (b) { var i = (b - 1) * 2; return '<option value="' + b + '" ' + (b === p.bimestre ? 'selected' : '') + '>' + b + ' · ' + MESES[i] + ' - ' + MESES[i + 1] + '</option>'; }).join('') + '</select></label>' +
      '<button type="button" id="abEjecutar" class="rounded-lg bg-indigo-700 px-5 py-2 text-sm font-bold text-white"><i class="fas fa-file-zipper mr-1"></i>Archivar ahora</button></div>' +
      '<p id="abProgreso" class="hidden rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs font-bold text-slate-700" aria-live="polite"></p>' +
      '<label class="flex items-start gap-2 rounded-lg border border-slate-200 p-3 text-xs text-slate-700"><input id="abAuto" type="checkbox" class="mt-0.5" ' + (reg.automatico.activo ? 'checked' : '') + '><span><strong>Archivado automático</strong>: al iniciar cada bimestre se archiva el bimestre anterior (desde el ' + esc(new Date((reg.automatico.desde || AUTO_DESDE) + 'T00:00:00').toLocaleDateString('es-MX')) + '; el 1 de enero se archiva Noviembre - Diciembre). Lo hace la primera PC de ADMIN o ALMACEN que esté abierta.</span></label>' +
      '<div><h4 class="mb-2 text-xs font-black uppercase text-slate-500">Bimestres archivados</h4>' + (reg.archivados.length ? '<div class="overflow-auto rounded-xl border border-slate-200"><table class="w-full text-left text-xs"><thead class="bg-slate-100 text-[10px] uppercase text-slate-600"><tr><th class="p-2">Año</th><th class="p-2">Carpeta</th><th class="p-2 text-right">Salidas</th><th class="p-2 text-right">Entradas</th><th class="p-2 text-right">Archivos</th><th class="p-2">Fecha</th><th class="p-2">Estado</th></tr></thead><tbody>' +
        reg.archivados.slice().reverse().map(function (a) { return '<tr class="border-t border-slate-100"><td class="p-2 font-bold">' + a.anio + '</td><td class="p-2">' + esc(nombreCarpeta(a.bimestre)) + '</td><td class="p-2 text-right">' + (a.salidas || 0) + '</td><td class="p-2 text-right">' + (a.entradas || 0) + '</td><td class="p-2 text-right">' + (a.copiados || 0) + '</td><td class="p-2">' + esc(new Date(a.en).toLocaleString('es-MX')) + (a.automatico ? ' · auto' : '') + '</td><td class="p-2 ' + (a.ok ? 'font-bold text-emerald-700' : 'font-bold text-rose-700') + '" title="' + esc((a.errores || []).join('\n') || a.mensaje || '') + '">' + (a.ok ? 'ZIP creado' + ((a.errores || []).length ? ' (' + a.errores.length + ' aviso)' : '') : 'Con errores') + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p class="text-xs text-slate-500">Todavía no hay bimestres archivados.</p>') + '</div>' +
      '</div></div>';
    m.classList.remove('hidden'); m.classList.add('flex');
    $('abCerrar').onclick = function () { if (corriendo && !confirm('El archivado sigue trabajando en segundo plano. ¿Cerrar la ventana?')) return; m.classList.add('hidden'); m.classList.remove('flex'); };
    $('abAuto').onchange = async function (e) { var r = await leerRegistro(); r.automatico.activo = e.target.checked; r.automatico.desde = r.automatico.desde || AUTO_DESDE; await guardarRegistro(r); };
    $('abEjecutar').onclick = async function () {
      var anio = Number($('abAnio').value), b = Number($('abBim').value);
      var rr = await leerRegistro();
      if (hecho(rr, anio, b) && !confirm(nombreCarpeta(b) + ' ' + anio + ' ya está archivado. ¿Volver a archivarlo (reemplaza el ZIP)?')) return;
      var btn = this; btn.disabled = true;
      var pg = $('abProgreso'); pg.classList.remove('hidden');
      try { var a = await archivar(anio, b, function (t) { pg.textContent = t; }); pg.textContent = '✓ Listo: ' + a.zip + ' (' + (a.copiados || 0) + ' archivo(s)' + (a.faltantes ? ', ' + a.faltantes + ' no encontrado(s)' : '') + ').'; setTimeout(abrir, 1800); }
      catch (e) { pg.textContent = '⚠ ' + (e.message || e); }
      finally { btn.disabled = false; }
    };
  }

  /* ---------------- Botón e inicio ---------------- */
  function asegurarBoton() {
    var barra = $('histSegmentos');
    if (!barra || $('abBoton')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.id = 'abBoton';
    b.className = 'flex items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs font-bold text-indigo-900 hover:bg-indigo-50';
    b.innerHTML = '<i class="fas fa-box-archive"></i> Archivo bimestral';
    b.onclick = abrir;
    barra.appendChild(b);
    b.classList.toggle('hidden', !puede());
  }
  var anteriorSwitch = window.switchDbSection;
  if (typeof anteriorSwitch === 'function') window.switchDbSection = function (s) { var r = anteriorSwitch.apply(this, arguments); asegurarBoton(); var b = $('abBoton'); if (b) b.classList.toggle('hidden', !puede()); return r; };
  asegurarBoton();
  document.addEventListener('DOMContentLoaded', asegurarBoton);
  // Revisión automática: al minuto de abrir y cada hora.
  setTimeout(function () { revisarAutomatico().catch(function () { /* noop */ }); }, 60 * 1000);
  setInterval(function () { revisarAutomatico().catch(function () { /* noop */ }); }, 60 * 60 * 1000);

  window.SistemaAlmacenArchivoBimestral = { abrir: abrir, archivar: archivar, revisar: revisarAutomatico, _nombre: nombreCarpeta, _anterior: anterior };
})();
