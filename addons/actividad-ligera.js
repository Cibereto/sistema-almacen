/*
 * Registro de actividad (ADMIN) más ligero y rápido.
 *
 * QUÉ SE REGISTRA desde ahora (lo demás ya no se guarda):
 *   - salida      : Nota de Salida registrada o actualizada (con su folio) y salidas manuales.
 *   - basedatos   : información añadida o cambiada en la Base de Datos, directa (Catálogo,
 *                   Relación, Historial, Paradores…) o indirecta por una salida.
 *   - inventario  : movimientos de Inventarios (ya existían).
 *   - impresion   : lo que se mandó a imprimir (nota, reimpresión, PDF manual, inventario…).
 *   - minijuego   : qué minijuego se jugó.
 *
 * VENTANA "Actividad": ya no lee los miles de archivos de todos los días cada vez. Muestra hoy
 * (todo el día, no solo de 08:00 a 19:00) y carga otros días solo cuando se piden. Los días
 * anteriores se resumen en un solo archivo (RESUMEN_DIA.json) la primera vez que se consultan,
 * así la segunda vez abren al instante.
 */
(function () {
  'use strict';
  if (window.__actividadLigeraCargada) return;
  window.__actividadLigeraCargada = true;

  var DIR = 'REGISTRO_ACTIVIDAD';
  var PENDIENTES = 'SistemaAlmacen_AuditPending_v1';
  var RESUMEN = 'RESUMEN_DIA.json';
  var TIPOS_REGISTRO = { salida: 1, basedatos: 1, inventario: 1, impresion: 1, minijuego: 1 };
  var TIPOS_VISTA = { salida: 'Salidas', basedatos: 'Base de datos', inventario: 'Inventarios', impresion: 'Impresiones', minijuego: 'Minijuegos', catalogo: 'Catálogo (registros anteriores)' };
  var ultimaImpresion = 0;

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function haySesion() { try { return typeof currentSessionAccount !== 'undefined' && !!currentSessionAccount; } catch (e) { return false; } }
  function hoy() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function registrar(tipo, etiqueta, detalle) { try { if (haySesion() && typeof window.auditRecord === 'function') window.auditRecord(tipo, etiqueta, detalle); } catch (e) { /* noop */ } }

  /* ================================================================== */
  /* 1. Filtro: qué se guarda                                            */
  /* ================================================================== */
  window.auditDebeRegistrar = function (tipo, etiqueta) {
    if (tipo === 'impresion') {
      if (etiqueta === 'Abrió diálogo de impresión') return false; // se reemplaza por uno con contexto
      ultimaImpresion = Date.now();
      return true;
    }
    return !!TIPOS_REGISTRO[tipo];
  };

  // Eventos que ya estaban en la cola local de este navegador y que ya no se registran.
  function depurarCola() {
    try {
      var cola = JSON.parse(localStorage.getItem(PENDIENTES) || '[]');
      if (!Array.isArray(cola)) return;
      var limpia = cola.filter(function (e) { return e && window.auditDebeRegistrar(e.type, e.label); });
      if (limpia.length !== cola.length) localStorage.setItem(PENDIENTES, JSON.stringify(limpia));
    } catch (e) { /* noop */ }
  }
  depurarCola();
  // El cierre de página escribe directo en la cola: se limpia justo después.
  window.addEventListener('pagehide', depurarCola);

  /* ================================================================== */
  /* 2. Qué cambió en la Base de Datos (un evento claro por acción)      */
  /* ================================================================== */
  function lista(fn) { try { var v = typeof window[fn] === 'function' ? window[fn]() : []; return Array.isArray(v) ? v : []; } catch (e) { return []; } }
  function corto(arr, n) { return arr.slice(0, n).join(', ') + (arr.length > n ? ' y ' + (arr.length - n) + ' más' : ''); }

  function envolver(nombre, fabrica) {
    var original = window[nombre];
    if (typeof original === 'function') window[nombre] = fabrica(original);
  }

  function despues(resultado, fn) {
    if (resultado && typeof resultado.then === 'function') return resultado.then(function (v) { try { fn(); } catch (e) { /* noop */ } return v; });
    try { fn(); } catch (e) { /* noop */ }
    return resultado;
  }

  // Historial: salidas nuevas, actualizadas, canceladas, eliminadas y transcripción de manuales.
  envolver('saveHistorial', function (orig) {
    return function (nuevo) {
      var antes = lista('getHistorial');
      var r = orig.apply(this, arguments);
      return despues(r, function () { diffHistorial(antes, Array.isArray(nuevo) ? nuevo : lista('getHistorial')); });
    };
  });

  function esManual(h) { try { return typeof isManualHistorialEntry === 'function' ? isManualHistorialEntry(h) : /^FM-/i.test(String(h.folio)); } catch (e) { return false; } }

  function diffHistorial(antes, ahora) {
    if (!haySesion()) return;
    var mapa = function (arr) { var m = {}; arr.forEach(function (h) { if (h && h.folio != null) (m[String(h.folio)] = m[String(h.folio)] || []).push(h); }); return m; };
    var A = mapa(antes), B = mapa(ahora);
    var nuevos = [], borrados = [], cambios = [];
    Object.keys(B).forEach(function (f) {
      if (!A[f]) { B[f].forEach(function (h) { nuevos.push(h); }); return; }
      if (JSON.stringify(A[f]) !== JSON.stringify(B[f])) cambios.push({ antes: A[f][0], ahora: B[f][0] });
    });
    Object.keys(A).forEach(function (f) { if (!B[f]) borrados.push(A[f][0]); });
    if (nuevos.length + borrados.length + cambios.length > 25) {
      registrar('basedatos', 'Cambio masivo del Historial', nuevos.length + ' agregada(s), ' + cambios.length + ' modificada(s), ' + borrados.length + ' eliminada(s).');
      return;
    }
    nuevos.forEach(function (h) {
      var partidas = Array.isArray(h.partidas) ? h.partidas : [];
      if (esManual(h)) registrar('salida', 'Registró salida manual ' + h.folio, 'Cárguese a: ' + (h.cargueseA || '—') + ' · PDF: ' + (h.archivoPdf || '—'));
      else registrar('salida', 'Registró Nota de Salida ' + h.folio, 'Cárguese a: ' + (h.cargueseA || '—') + ' · Entregado a: ' + (h.entregadoA || '—') + ' · ' + partidas.length + ' partida(s): ' + corto(partidas.map(function (p) { return (p.cant || '') + ' ' + (p.desc || ''); }), 4) + (h.cancelado ? ' · CANCELADA' : ''));
    });
    cambios.forEach(function (c) {
      var a = c.antes || {}, b = c.ahora || {};
      if (!a.cancelado && b.cancelado) registrar('basedatos', 'Canceló la salida ' + b.folio, 'Motivo: ' + (b.motivoCancelacion || '—') + ' · Autoriza: ' + (b.autorizaCancelacion || '—'));
      else if (esManual(b) && JSON.stringify(a.partidas || []) !== JSON.stringify(b.partidas || [])) registrar('basedatos', 'Transcribió productos de la salida manual ' + b.folio, (b.partidas || []).length + ' partida(s): ' + corto((b.partidas || []).map(function (p) { return (p.cant || '') + ' ' + (p.desc || ''); }), 4));
      else registrar('salida', 'Actualizó Nota de Salida ' + b.folio, 'Cárguese a: ' + (b.cargueseA || '—') + ' · ' + ((b.partidas || []).length) + ' partida(s).');
    });
    borrados.forEach(function (h) { registrar('basedatos', 'Eliminó del Historial la salida ' + h.folio, 'Cárguese a: ' + (h.cargueseA || '—') + ' · ' + (h.fecha || '')); });
  }

  // Catálogo: productos añadidos, editados y eliminados (directo, Excel, factura PDF…).
  envolver('saveCatalog', function (orig) {
    return function (nuevo) {
      var antes = lista('getCatalog');
      var r = orig.apply(this, arguments);
      return despues(r, function () {
        if (!haySesion()) return;
        var ahora = Array.isArray(nuevo) ? nuevo : lista('getCatalog');
        var clave = function (x) { return String(x && (x.code || x.desc) || '').toUpperCase(); };
        var A = {}, B = {};
        antes.forEach(function (x) { A[clave(x)] = x; });
        ahora.forEach(function (x) { B[clave(x)] = x; });
        var add = Object.keys(B).filter(function (k) { return !A[k]; });
        var del = Object.keys(A).filter(function (k) { return !B[k]; });
        var mod = Object.keys(B).filter(function (k) { return A[k] && JSON.stringify(A[k]) !== JSON.stringify(B[k]); });
        if (!add.length && !del.length && !mod.length) return;
        var partes = [];
        if (add.length) partes.push('Añadidos (' + add.length + '): ' + corto(add.map(function (k) { return k + ' ' + (B[k].desc || ''); }), 6));
        if (mod.length) partes.push('Editados (' + mod.length + '): ' + corto(mod.map(function (k) { return k + ' ' + (B[k].desc || ''); }), 6));
        if (del.length) partes.push('Eliminados (' + del.length + '): ' + corto(del.map(function (k) { return k + ' ' + (A[k].desc || ''); }), 6));
        var etiqueta = add.length && !mod.length && !del.length ? 'Añadió ' + add.length + ' producto(s) al Catálogo'
          : !add.length && !mod.length ? 'Eliminó ' + del.length + ' producto(s) del Catálogo'
            : !add.length && !del.length ? 'Editó ' + mod.length + ' producto(s) del Catálogo' : 'Actualizó el Catálogo';
        registrar('basedatos', etiqueta, partes.join(' · '));
      });
    };
  });

  // Relación (entregado a / cárguese a): solo altas o cambios reales, no la fecha de la última salida.
  envolver('saveRelaciones', function (orig) {
    return function (nuevo) {
      var antes = lista('getRelaciones');
      var r = orig.apply(this, arguments);
      return despues(r, function () {
        if (!haySesion()) return;
        var ahora = Array.isArray(nuevo) ? nuevo : lista('getRelaciones');
        var sinFecha = function (x) { var c = Object.assign({}, x); delete c.ultimaFecha; return JSON.stringify(c); };
        var A = {}; antes.forEach(function (x) { A[String(x.entregadoA || '').toUpperCase()] = x; });
        var add = [], mod = [];
        ahora.forEach(function (x) {
          var k = String(x.entregadoA || '').toUpperCase();
          if (!A[k]) add.push(x.entregadoA); else if (sinFecha(A[k]) !== sinFecha(x)) mod.push(x.entregadoA);
        });
        var del = antes.length + add.length - ahora.length;
        if (!add.length && !mod.length && del <= 0) return;
        registrar('basedatos', add.length ? 'Añadió ' + add.length + ' registro(s) a Relación' : 'Actualizó Relación', [add.length ? 'Nuevos: ' + corto(add, 6) : '', mod.length ? 'Modificados: ' + corto(mod, 6) : '', del > 0 ? 'Eliminados: ' + del : ''].filter(Boolean).join(' · '));
      });
    };
  });

  // Paradores: se registra solo si los datos realmente cambiaron.
  [['saveRelacionParadoresData', 'Actualizó la Relación de Paradores'], ['saveHistorialParadoresData', 'Actualizó el Historial de Paradores']].forEach(function (par) {
    envolver(par[0], function (orig) {
      var ultimo = null;
      return function (datos) {
        var antesTxt = ultimo;
        var r = orig.apply(this, arguments);
        return despues(r, function () {
          var txt = ''; try { txt = JSON.stringify(datos); } catch (e) { txt = String(Date.now()); }
          if (antesTxt !== null && antesTxt !== txt) registrar('basedatos', par[1], 'Se guardaron cambios en la sección de Paradores.');
          ultimo = txt;
        });
      };
    });
  });

  /* ================================================================== */
  /* 3. Impresiones con contexto y minijuegos                            */
  /* ================================================================== */
  function folioEnPantalla() {
    try { return (typeof isEditingFolio !== 'undefined' && isEditingFolio) || ($('displayFolio') ? $('displayFolio').innerText.trim() : ''); } catch (e) { return ''; }
  }
  envolver('executeSavedPrint', function (orig) {
    return function () {
      if (typeof isDocumentSaved === 'undefined' || isDocumentSaved) registrar('impresion', 'Imprimió Nota de Salida ' + folioEnPantalla(), 'Cárguese a: ' + (($('cargueseA') || {}).value || '—'));
      return orig.apply(this, arguments);
    };
  });
  envolver('reprintHistorialDetalle', function (orig) {
    return function () {
      var f = typeof currentDetailFolio !== 'undefined' ? currentDetailFolio : '';
      registrar('impresion', 'Reimprimió Nota de Salida ' + f, 'Desde el detalle del Historial.');
      return orig.apply(this, arguments);
    };
  });
  envolver('printForManual', function (orig) {
    return function () { registrar('impresion', 'Abrió la plantilla de salida manual para imprimir', 'Formato en blanco (Excel).'); return orig.apply(this, arguments); };
  });
  // Cualquier otra impresión de la ventana principal (si no se registró ya con más detalle).
  envolver('print', function (orig) {
    return function () {
      if (haySesion() && Date.now() - ultimaImpresion > 4000) {
        var db = $('db-view');
        var seccion = db && !db.classList.contains('hidden') ? 'Base de Datos · ' + (typeof currentDbSection !== 'undefined' ? currentDbSection : '') : 'Nota de Salida ' + folioEnPantalla();
        registrar('impresion', 'Imprimió ' + seccion, 'Se abrió el diálogo de impresión.');
      }
      return orig.apply(this, arguments);
    };
  });

  document.addEventListener('click', function (e) {
    var card = e.target && e.target.closest && e.target.closest('.aag-card[data-game]');
    if (!card) return;
    var nombre = (card.getAttribute('aria-label') || card.dataset.game || '').replace(/^Jugar\s+/i, '');
    registrar('minijuego', 'Jugó ' + nombre, 'Minijuego: ' + nombre + '.');
  }, true);

  /* ================================================================== */
  /* 4. Ventana "Actividad": lectura rápida                              */
  /* ================================================================== */
  var cache = {};       // día -> eventos
  var diasDisponibles = [];
  var viendo = null;    // null = hoy; 'AAAA-MM-DD' = un día; {desde,hasta} = rango

  function raiz() { try { return (typeof salidasDirHandle !== 'undefined' && salidasDirHandle) ? salidasDirHandle : null; } catch (e) { return null; } }
  async function dirActividad(crear) {
    var r = raiz(); if (!r) throw new Error('La carpeta del sistema no está enlazada en este equipo.');
    var db = await r.getDirectoryHandle('BASE_DATOS', { create: false });
    return db.getDirectoryHandle(DIR, { create: !!crear });
  }

  async function listarDias() {
    var dir;
    try { dir = await dirActividad(false); } catch (e) { if (e && e.name === 'NotFoundError') return []; throw e; }
    var dias = [];
    for await (var entrada of dir.values()) if (entrada.kind === 'directory' && /^\d{4}-\d{2}-\d{2}$/.test(entrada.name)) dias.push(entrada.name);
    return dias.sort(function (a, b) { return b.localeCompare(a); });
  }

  async function enParalelo(items, n, fn) {
    var i = 0, out = new Array(items.length);
    async function trabajador() { while (i < items.length) { var k = i++; try { out[k] = await fn(items[k]); } catch (e) { out[k] = null; } } }
    var hilos = []; for (var t = 0; t < Math.min(n, items.length); t++) hilos.push(trabajador());
    await Promise.all(hilos);
    return out;
  }

  function visible(e) { return !!(e && TIPOS_VISTA[e.type]); }

  async function leerDia(dia, progreso) {
    if (cache[dia] && dia !== hoy()) return cache[dia];
    var dir = await dirActividad(false);
    var carpeta;
    try { carpeta = await dir.getDirectoryHandle(dia, { create: false }); } catch (e) { cache[dia] = []; return []; }
    var archivos = [], resumenHandle = null;
    for await (var e of carpeta.values()) {
      if (e.kind !== 'file' || !/\.json$/i.test(e.name)) continue;
      if (e.name === RESUMEN) resumenHandle = e;
      else if (e.name !== 'ARCHIVO_DEL_DIA.json') archivos.push(e);
    }
    // Archivos antiguos sueltos en la raíz de REGISTRO_ACTIVIDAD (formato anterior) de ese día.
    var prefijo = dia.replace(/-/g, '');
    for await (var r of dir.values()) {
      if (r.kind === 'file' && /\.json$/i.test(r.name) && r.name.indexOf(prefijo) === 0) archivos.push({ name: 'raiz:' + r.name, getFile: r.getFile.bind(r) });
    }
    var resumen = null;
    if (resumenHandle) { try { resumen = JSON.parse(await (await resumenHandle.getFile()).text()); } catch (err) { resumen = null; } }
    var yaResumidos = {};
    (resumen && resumen.archivos || []).forEach(function (n) { yaResumidos[n] = 1; });
    var porLeer = archivos.filter(function (a) { return !yaResumidos[a.name]; });
    var hechos = 0;
    var leidos = await enParalelo(porLeer, 12, async function (a) {
      var ev = JSON.parse(await (await a.getFile()).text());
      hechos++; if (progreso && hechos % 20 === 0) progreso('Leyendo ' + dia + ': ' + hechos + ' de ' + porLeer.length);
      return ev;
    });
    var eventos = (resumen && resumen.eventos || []).concat(leidos.filter(function (ev) { return ev && ev.id && ev.timestamp; }));
    var utiles = eventos.filter(visible);
    // Días cerrados: se guarda un resumen para que la próxima vez abran al instante.
    if (dia < hoy() && porLeer.length) {
      try {
        var nombres = Object.keys(yaResumidos).concat(porLeer.map(function (a) { return a.name; }));
        var fh = await carpeta.getFileHandle(RESUMEN, { create: true });
        var w = await fh.createWritable();
        await w.write(JSON.stringify({ fecha: dia, generado: new Date().toISOString(), archivos: nombres, eventos: utiles }));
        await w.close();
      } catch (err) { console.warn('No se pudo guardar el resumen del día ' + dia, err); }
    }
    utiles.sort(function (a, b) { return Date.parse(b.timestamp) - Date.parse(a.timestamp); });
    cache[dia] = utiles;
    return utiles;
  }

  function diasDelRango(desde, hasta) {
    return diasDisponibles.filter(function (d) { return (!desde || d >= desde) && (!hasta || d <= hasta); }).slice(0, 62);
  }

  function estado(t) { if ($('auditStatus')) $('auditStatus').textContent = t; }

  async function cargarVista() {
    var tbody = $('auditTableBody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="p-6 text-center text-slate-400"><i class="fas fa-spinner fa-spin mr-1"></i>Leyendo actividad…</td></tr>';
    var dias;
    if (viendo && typeof viendo === 'object') dias = diasDelRango(viendo.desde, viendo.hasta);
    else dias = [viendo || hoy()];
    var todos = [];
    for (var i = 0; i < dias.length; i++) {
      estado('Leyendo ' + dias[i] + '…');
      todos = todos.concat(await leerDia(dias[i], estado));
    }
    return todos.sort(function (a, b) { return Date.parse(b.timestamp) - Date.parse(a.timestamp); });
  }

  var eventosVista = [];

  function prepararControles() {
    var tipo = $('auditTypeFilter');
    if (tipo && !tipo.dataset.ligero) {
      tipo.dataset.ligero = '1';
      tipo.innerHTML = '<option value="">Todas</option>' + Object.keys(TIPOS_VISTA).map(function (k) { return '<option value="' + k + '">' + esc(TIPOS_VISTA[k]) + '</option>'; }).join('');
    }
    var ventana = $('auditDayWindowStatus');
    if (ventana) { ventana.classList.add('hidden'); }
    if (!$('actividadLigeraInfo') && ventana && ventana.parentNode) {
      var p = document.createElement('p');
      p.id = 'actividadLigeraInfo';
      p.className = 'mt-1 text-[10px] text-slate-500';
      p.textContent = 'Se registran: salidas (con folio), información añadida o cambiada en la Base de Datos, impresiones y minijuegos.';
      ventana.parentNode.appendChild(p);
      var compactar = document.createElement('button');
      compactar.type = 'button';
      compactar.id = 'actividadCompactarBtn';
      compactar.className = 'ml-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50';
      compactar.innerHTML = '<i class="fas fa-compress mr-1"></i>Compactar días anteriores';
      compactar.title = 'Junta cada día anterior en un solo archivo y borra los archivos sueltos (aligera Google Drive)';
      compactar.onclick = compactarDias;
      var botonArchivo = document.querySelector('#authAuditModal button[onclick="auditToggleArchivePanel()"]');
      if (botonArchivo) botonArchivo.insertAdjacentElement('afterend', compactar);
    }
    var pie = document.querySelector('#authAuditModal .border-t.bg-amber-50');
    if (pie && !pie.dataset.ligero) { pie.dataset.ligero = '1'; pie.innerHTML = '<i class="fas fa-circle-info mr-1"></i>Los eventos se guardan en <strong>BASE_DATOS/REGISTRO_ACTIVIDAD/AAAA-MM-DD</strong>. Al abrir se muestra el día de hoy completo; para otros días usa “Ver Registros pasados” o el rango Desde/Hasta. Los días anteriores se resumen en un solo archivo la primera vez que se consultan.'; }
  }

  window.auditRefresh = async function () {
    if (typeof authIsAdmin !== 'function' || !authIsAdmin()) { alert('La bitácora está reservada para ADMIN.'); return; }
    prepararControles();
    try {
      delete cache[hoy()];
      diasDisponibles = await listarDias();
      llenarDiasArchivados();
      eventosVista = await cargarVista();
      llenarUsuarios();
      window.auditRenderFiltered();
    } catch (error) {
      $('auditTableBody').innerHTML = '<tr><td colspan="6" class="p-6 text-center text-rose-700">' + esc(error.message || 'No se pudo leer la actividad.') + '</td></tr>';
      estado('La bitácora no está disponible.');
      $('auditCount').textContent = '0 eventos';
    }
  };

  function llenarDiasArchivados() {
    var sel = $('auditArchiveDaySelect'); if (!sel) return;
    var previo = sel.value;
    sel.innerHTML = diasDisponibles.length ? diasDisponibles.map(function (d) { return '<option value="' + d + '">' + esc(new Date(d + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })) + (d === hoy() ? ' (hoy)' : '') + '</option>'; }).join('') : '<option value="">No hay días registrados</option>';
    if (diasDisponibles.indexOf(previo) >= 0) sel.value = previo;
    if ($('auditArchiveStatus')) $('auditArchiveStatus').textContent = diasDisponibles.length + ' día(s) con actividad. Elige uno y pulsa Ver.';
  }

  function llenarUsuarios() {
    var sel = $('auditUserFilter'); if (!sel) return;
    var previo = sel.value;
    var vistos = {};
    eventosVista.forEach(function (e) { if (e.usernameKey && !vistos[e.usernameKey]) vistos[e.usernameKey] = e; });
    sel.innerHTML = '<option value="">Todos los usuarios</option>' + Object.keys(vistos).sort().map(function (k) { return '<option value="' + esc(k) + '">' + esc(vistos[k].username || k) + ' · ' + esc(vistos[k].role || '') + '</option>'; }).join('');
    if (vistos[previo]) sel.value = previo;
  }

  window.auditRenderFiltered = function () {
    if (typeof authIsAdmin !== 'function' || !authIsAdmin()) return;
    var usuario = ($('auditUserFilter') || {}).value || '', tipo = ($('auditTypeFilter') || {}).value || '';
    var filtrados = eventosVista.filter(function (e) { return (!usuario || e.usernameKey === usuario) && (!tipo || e.type === tipo); });
    var titulo = !viendo ? 'Actividad de hoy' : typeof viendo === 'string' ? 'Actividad del ' + new Date(viendo + 'T12:00:00').toLocaleDateString('es-MX', { dateStyle: 'full' }) : 'Actividad del ' + (viendo.desde || 'inicio') + (viendo.hasta ? ' al ' + viendo.hasta : ' a hoy');
    $('auditCount').textContent = filtrados.length + ' evento(s)';
    estado(titulo + ' · ' + filtrados.length + ' evento(s).');
    var tbody = $('auditTableBody');
    if (!filtrados.length) { tbody.innerHTML = '<tr><td colspan="6" class="p-8 text-center text-slate-400">No hay actividad registrada' + (viendo ? ' para este periodo.' : ' hoy todavía.') + '</td></tr>'; return; }
    var colores = { salida: 'bg-emerald-100 text-emerald-800', basedatos: 'bg-indigo-100 text-indigo-800', inventario: 'bg-teal-100 text-teal-800', impresion: 'bg-sky-100 text-sky-800', minijuego: 'bg-fuchsia-100 text-fuchsia-800', catalogo: 'bg-slate-100 text-slate-700' };
    tbody.innerHTML = filtrados.slice(0, 1500).map(function (e) {
      return '<tr class="hover:bg-slate-50"><td class="whitespace-nowrap p-3 font-mono text-[10px] text-slate-600">' + esc(new Date(e.timestamp).toLocaleString('es-MX')) + '</td>' +
        '<td class="p-3"><strong class="block text-slate-900">' + esc(e.username) + '</strong><span class="text-[10px] text-slate-500">' + esc(e.fullName) + '</span></td>' +
        '<td class="p-3"><span class="rounded-full bg-slate-100 px-2 py-1 text-[9px] font-black text-slate-700">' + esc(e.role) + '</span></td>' +
        '<td class="p-3"><span class="font-bold text-slate-800">' + esc(e.label) + '</span><span class="mt-1 inline-block rounded px-1.5 py-0.5 text-[9px] font-black uppercase ' + (colores[e.type] || 'bg-slate-100 text-slate-700') + '">' + esc(TIPOS_VISTA[e.type] || e.type) + '</span></td>' +
        '<td class="max-w-[420px] whitespace-pre-wrap break-words p-3 text-slate-600">' + esc(e.details) + '</td>' +
        '<td class="p-3 font-mono text-[9px] text-slate-500">' + esc((e.sessionId || '').slice(0, 12)) + '</td></tr>';
    }).join('');
    if (filtrados.length > 1500) estado(titulo + ' · se muestran los 1,500 más recientes.');
  };

  window.auditViewArchiveDay = async function () {
    var dia = ($('auditArchiveDaySelect') || {}).value;
    if (!dia) return;
    viendo = dia === hoy() ? null : dia;
    eventosVista = await cargarVista(); llenarUsuarios(); window.auditRenderFiltered();
  };
  window.auditBackToToday = async function () { viendo = null; delete cache[hoy()]; eventosVista = await cargarVista(); llenarUsuarios(); window.auditRenderFiltered(); };
  window.auditToggleArchivePanel = function () { var p = $('auditArchivePanel'); if (p) p.classList.toggle('hidden'); };
  window.auditClearFilters = function () { ['auditUserFilter', 'auditTypeFilter', 'auditDateFrom', 'auditDateTo'].forEach(function (id) { if ($(id)) $(id).value = ''; }); window.auditBackToToday(); };
  window.auditExport = function () {
    var blob = new Blob([JSON.stringify(eventosVista, null, 2)], { type: 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'REGISTRO_ACTIVIDAD_' + (typeof viendo === 'string' ? viendo : hoy()) + '.json';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
  };

  // Desde/Hasta: carga solo esos días (máximo 62).
  document.addEventListener('change', async function (e) {
    if (!e.target || (e.target.id !== 'auditDateFrom' && e.target.id !== 'auditDateTo')) return;
    e.stopImmediatePropagation();
    var desde = $('auditDateFrom').value, hasta = $('auditDateTo').value;
    viendo = (desde || hasta) ? { desde: desde, hasta: hasta } : null;
    eventosVista = await cargarVista(); llenarUsuarios(); window.auditRenderFiltered();
  }, true);

  async function compactarDias() {
    if (!confirm('Se juntará cada día anterior a hoy en un solo archivo (RESUMEN_DIA.json) y se borrarán sus archivos sueltos.\n\nLos tipos de actividad que ya no se registran (consultas, filtros, inicios de sesión, mensajes) no se conservan en el resumen.\n\n¿Continuar?')) return;
    var btn = $('actividadCompactarBtn'); if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i>Compactando…'; }
    var borrados = 0, dias = 0;
    try {
      diasDisponibles = await listarDias();
      var dir = await dirActividad(false);
      for (var i = 0; i < diasDisponibles.length; i++) {
        var dia = diasDisponibles[i];
        if (dia >= hoy()) continue;
        estado('Compactando ' + dia + '…');
        await leerDia(dia, estado); // asegura que el resumen exista y esté completo
        var carpeta = await dir.getDirectoryHandle(dia, { create: false });
        var fh = await carpeta.getFileHandle(RESUMEN, { create: false });
        var resumen = JSON.parse(await (await fh.getFile()).text());
        var incluidos = {}; (resumen.archivos || []).forEach(function (n) { incluidos[n] = 1; });
        var aBorrar = [];
        for await (var e of carpeta.values()) if (e.kind === 'file' && incluidos[e.name]) aBorrar.push(e.name);
        await enParalelo(aBorrar, 8, function (n) { return carpeta.removeEntry(n).then(function () { borrados++; }); });
        resumen.archivos = []; resumen.compactado = new Date().toISOString();
        var w = await fh.createWritable(); await w.write(JSON.stringify(resumen)); await w.close();
        dias++;
      }
      alert('Listo: ' + dias + ' día(s) compactado(s), ' + borrados + ' archivo(s) sueltos eliminados.');
    } catch (err) {
      alert('No se pudo terminar de compactar: ' + (err.message || err));
    } finally {
      if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-compress mr-1"></i>Compactar días anteriores'; }
      window.auditRefresh();
    }
  }

  window.SistemaAlmacenActividad = { leerDia: leerDia, listarDias: listarDias };
})();
