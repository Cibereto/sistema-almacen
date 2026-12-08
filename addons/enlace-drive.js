/*
 * Sistema Almacén · v1.13 · Puente a Google Drive (modo app)
 * ------------------------------------------------------------------
 * En las PC el sistema lee y escribe la carpeta a través del lanzador PowerShell
 * (peticiones /__api/estado, info, listar, leer, escribir, crear-carpeta, borrar).
 * En la app (APK o https://cibereto.github.io/sistema-almacen/) no hay lanzador: este
 * archivo responde ESAS MISMAS peticiones usando la API de Google Drive sobre la carpeta
 * del sistema. Así todo el sistema funciona igual sin cambiar nada más.
 *  - Solo actúa en modo app (https o APK). En las PC no hace nada.
 *  - Primero se conecta la cuenta de Google ("Conectar con Google Drive").
 *  - Borrar = mandar a la papelera de Drive (se puede recuperar).
 *  - Funciones solo de PC (OCR de Windows, explorador de PDF propio, archivo bimestral)
 *    responden "no disponible en la app".
 */
(function () {
  'use strict';

  var CONFIG = {
    clientId: '84598715686-ch2c7k9n5r7a596d0o3lrqbq7ne1d0jn.apps.googleusercontent.com',
    carpetaRaizId: '1Lljwuv91_24EP2ave6XTnHLl5OGOCfBM',
    alcance: 'https://www.googleapis.com/auth/drive',
    api: window.__almacenDriveApi || 'https://www.googleapis.com'
  };
  var FOLDER = 'application/vnd.google-apps.folder';
  var CLAVE_TOKEN = 'SistemaAlmacen_DriveToken_v1';
  var TTL_LISTA = 10000;

  function esModoApp() {
    try { if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) return true; } catch (e) { /* noop */ }
    var p = location.protocol;
    return p === 'https:' || p === 'capacitor:' || p === 'ionic:';
  }
  if (!esModoApp()) return;
  window.__almacenDriveActivo = true;   // enlace-carpeta.js lo usa como si fuera el lanzador

  /* ================================================================ */
  /* Sesión con Google                                                 */
  /* ================================================================ */
  var token = null, tokenVence = 0, cuenta = null, clienteToken = null;
  try { var t0 = JSON.parse(sessionStorage.getItem(CLAVE_TOKEN) || 'null'); if (t0 && t0.vence > Date.now() + 60000) { token = t0.token; tokenVence = t0.vence; cuenta = t0.cuenta || null; } } catch (e) { /* noop */ }
  if (window.__almacenDriveTokenFake) { token = window.__almacenDriveTokenFake; tokenVence = Date.now() + 3600e3; }

  function tokenValido() { return !!token && Date.now() < tokenVence - 30000; }
  function guardarToken() { try { sessionStorage.setItem(CLAVE_TOKEN, JSON.stringify({ token: token, vence: tokenVence, cuenta: cuenta })); } catch (e) { /* noop */ } }

  function cargarGis() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('No se pudo cargar el inicio de sesión de Google. Revisa la conexión a internet.')); };
      document.head.appendChild(s);
    });
  }
  // Debe llamarse desde un clic (Google abre una ventana para elegir la cuenta).
  function conectar(cambiarCuenta) {
    // En el APK, si existe el complemento nativo de Google, se usa ese (los visores embebidos no permiten la ventana web de Google).
    var nativo = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SistemaAlmacenGoogle;
    if (nativo && typeof nativo.obtenerToken === 'function') {
      return nativo.obtenerToken({ alcance: CONFIG.alcance, cambiarCuenta: !!cambiarCuenta }).then(function (r) { return aceptarToken(r.token, r.expiraEn || 3500); });
    }
    return cargarGis().then(function () {
      return new Promise(function (resolve, reject) {
        if (!clienteToken) {
          clienteToken = window.google.accounts.oauth2.initTokenClient({ client_id: CONFIG.clientId, scope: CONFIG.alcance, callback: function () {} });
        }
        clienteToken.callback = function (resp) {
          if (resp && resp.access_token) aceptarToken(resp.access_token, Number(resp.expires_in) || 3500).then(resolve, reject);
          else reject(new Error((resp && (resp.error_description || resp.error)) || 'Google no entregó el permiso.'));
        };
        clienteToken.error_callback = function (err) { reject(new Error(err && err.type === 'popup_closed' ? 'Se cerró la ventana de Google antes de terminar.' : ((err && err.message) || 'No se pudo abrir la ventana de Google (revisa que no esté bloqueada).'))); };
        clienteToken.requestAccessToken({ prompt: cambiarCuenta ? 'select_account consent' : (cuenta ? '' : 'consent') });
      });
    });
  }
  function aceptarToken(t, segundos) {
    token = t; tokenVence = Date.now() + segundos * 1000;
    return driveJson('GET', '/drive/v3/about?fields=user(emailAddress,displayName)').then(function (a) {
      cuenta = a && a.user ? { correo: a.user.emailAddress, nombre: a.user.displayName } : null;
    }, function () { cuenta = null; }).then(function () {
      guardarToken(); pintarTarjeta(); limpiarCache();
      if (window.SistemaAlmacenEnlace && window.SistemaAlmacenEnlace.revisar) window.SistemaAlmacenEnlace.revisar();
    });
  }
  function desconectar() {
    try { if (token && window.google && window.google.accounts && window.google.accounts.oauth2) window.google.accounts.oauth2.revoke(token, function () {}); } catch (e) { /* noop */ }
    token = null; tokenVence = 0; cuenta = null;
    try { sessionStorage.removeItem(CLAVE_TOKEN); } catch (e) { /* noop */ }
    limpiarCache(); pintarTarjeta();
    if (window.SistemaAlmacenEnlace && window.SistemaAlmacenEnlace.revisar) window.SistemaAlmacenEnlace.revisar();
  }

  /* ================================================================ */
  /* Llamadas a Google Drive                                           */
  /* ================================================================ */
  var fetchNativo = window.fetch.bind(window);
  function errorDom(nombre, mensaje) { var e = new Error(mensaje); e.name = nombre; return e; }

  // v1.15: máximo 4 peticiones a la vez y reintentos cuando Google responde "ocupado"
  // (al abrir el sistema se leen muchos archivos seguidos y Google puede frenar las peticiones).
  var activas = 0, enEspera = [];
  function turno() { return new Promise(function (res) { if (activas < 4) { activas++; res(); } else enEspera.push(res); }); }
  function liberar() { var sig = enEspera.shift(); if (sig) sig(); else activas--; }
  function drive(metodo, ruta, cuerpo, cabeceras) {
    if (!tokenValido()) { pintarTarjeta(); registrar('sin-permiso', ruta, 'La conexión con Google se venció o no está activa.'); return Promise.reject(errorDom('NotAllowedError', 'La conexión con Google Drive no está activa o se venció. Pulsa "Conectar con Google Drive".')); }
    var intento = 0;
    function uno() {
      var h = Object.assign({ Authorization: 'Bearer ' + token }, cabeceras || {});
      return turno().then(function () {
        return fetchNativo(CONFIG.api + ruta, { method: metodo, headers: h, body: cuerpo, cache: 'no-store' }).then(function (r) { liberar(); return r; }, function (e) { liberar(); throw e; });
      }).then(function (r) {
        if (r.status === 401) { token = null; tokenVence = 0; try { sessionStorage.removeItem(CLAVE_TOKEN); } catch (e) { /* noop */ } pintarTarjeta(); registrar('401', ruta, 'Google pidió volver a conectar.'); throw errorDom('NotAllowedError', 'Se venció la conexión con Google Drive. Pulsa "Conectar con Google Drive" de nuevo.'); }
        if (r.status === 404) throw errorDom('NotFoundError', 'No existe en Google Drive.');
        if (r.status === 403 || r.status === 429 || r.status >= 500) {
          return r.text().then(function (t) {
            var limite = r.status !== 403 || /rateLimit|userRateLimit|quotaExceeded|backendError/i.test(t || '');
            if (limite && intento < 5) { intento++; return reintentar(); }
            registrar(String(r.status), ruta, (t || '').replace(/\s+/g, ' ').slice(0, 220));
            if (r.status === 403) throw errorDom('NotAllowedError', 'Google Drive negó el acceso (' + (t || '').slice(0, 160) + ').');
            throw errorDom('NotReadableError', 'Google Drive está ocupado (' + r.status + '). Intenta de nuevo.');
          });
        }
        if (!r.ok) return r.text().then(function (t) { registrar(String(r.status), ruta, (t || '').slice(0, 220)); throw errorDom('NotReadableError', 'Error ' + r.status + ' de Google Drive: ' + (t || '').slice(0, 160)); });
        return r;
      }, function (e) {
        if (e && e.name === 'TypeError' && intento < 4) { intento++; return reintentar(); }   // sin señal / red inestable
        if (e && e.name === 'TypeError') registrar('red', ruta, 'Sin conexión a internet o la red se cortó.');
        throw e;
      });
    }
    function reintentar() { return new Promise(function (res) { setTimeout(res, 500 * Math.pow(2, intento - 1) + Math.random() * 300); }).then(uno); }
    return uno();
  }

  /* ---------------- Registro de fallas (para diagnóstico en la app) ---------------- */
  var fallas = [];
  function registrar(tipo, ruta, detalle) {
    var r = String(ruta || '');
    try { r = decodeURIComponent(r); } catch (e) { /* noop */ }
    fallas.unshift({ hora: new Date().toLocaleTimeString(), tipo: tipo, ruta: r.slice(0, 200), detalle: String(detalle || '').slice(0, 300) });
    if (fallas.length > 60) fallas.length = 60;
    pintarFallas();
  }
  function pintarFallas() {
    if (!document.body) return;
    var b = document.getElementById('driveFallas');
    if (!fallas.length) { if (b) b.remove(); return; }
    if (!b) {
      b = document.createElement('button'); b.id = 'driveFallas'; b.type = 'button'; b.className = 'no-print';
      b.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483000;background:#b45309;color:#fff;border:0;border-radius:999px;padding:7px 12px;font:800 12px Inter,Arial,sans-serif;box-shadow:0 6px 18px rgba(0,0,0,.35)';
      b.onclick = verFallas;
      document.body.appendChild(b);
    }
    b.textContent = '⚠ Drive (' + fallas.length + ')';
  }
  function verFallas() {
    var v = document.getElementById('driveFallasVista'); if (v) v.remove();
    v = document.createElement('div'); v.id = 'driveFallasVista'; v.className = 'no-print';
    v.style.cssText = 'position:fixed;inset:0;z-index:2147483001;background:rgba(15,23,42,.75);display:flex;align-items:flex-end;justify-content:center';
    var texto = fallas.map(function (f) { return f.hora + ' · ' + f.tipo + ' · ' + f.ruta + '\n   ' + f.detalle; }).join('\n');
    v.innerHTML = '<div style="background:#fff;color:#0f172a;width:100%;max-width:720px;max-height:80vh;border-radius:16px 16px 0 0;padding:14px;display:flex;flex-direction:column;gap:8px;font:13px Inter,Arial,sans-serif">' +
      '<b style="font-size:15px">Fallas al leer o guardar en Google Drive</b>' +
      '<span style="font-size:12px;color:#475569">Si algo no carga, toma captura de esta lista y mándala para revisarla.</span>' +
      '<textarea readonly style="flex:1;min-height:40vh;font:11px/1.4 ui-monospace,monospace;border:1px solid #cbd5e1;border-radius:8px;padding:8px"></textarea>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" data-a="copiar" style="padding:8px 12px;border-radius:8px;background:#1d4ed8;color:#fff;font-weight:800">Copiar</button>' +
      '<button type="button" data-a="limpiar" style="padding:8px 12px;border-radius:8px;background:#e2e8f0;font-weight:800">Borrar lista</button>' +
      '<button type="button" data-a="cerrar" style="padding:8px 12px;border-radius:8px;background:#0f172a;color:#fff;font-weight:800">Cerrar</button></div></div>';
    v.querySelector('textarea').value = texto;
    v.onclick = function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-a');
      if (e.target === v || a === 'cerrar') v.remove();
      else if (a === 'limpiar') { fallas = []; pintarFallas(); v.remove(); }
      else if (a === 'copiar') { var t = v.querySelector('textarea'); t.select(); try { navigator.clipboard.writeText(t.value); } catch (x) { document.execCommand('copy'); } e.target.textContent = 'Copiado'; }
    };
    document.body.appendChild(v);
  }
  function driveJson(metodo, ruta, cuerpo, cabeceras) { return drive(metodo, ruta, cuerpo, cabeceras).then(function (r) { return r.json(); }); }

  /* ---------------- Rutas ↔ archivos de Drive ---------------- */
  var CAMPOS = 'id,name,mimeType,modifiedTime,size';
  var hijos = {};   // idCarpeta → { en, lista:[{id,name,mimeType,modifiedTime,size}] }
  var cola = {};    // ruta → promesa (escrituras en orden)
  function limpiarCache() { hijos = {}; }
  function q(s) { return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'"); }

  var listando = {};   // listados en curso (si varias lecturas piden la misma carpeta, se hace una sola petición)
  function listarHijos(id, forzar) {
    var c = hijos[id];
    if (c && !forzar && Date.now() - c.en < TTL_LISTA) return Promise.resolve(c.lista);
    if (listando[id]) return listando[id];
    var pr = listarHijosAhora(id).then(function (l) { delete listando[id]; return l; }, function (e) { delete listando[id]; throw e; });
    listando[id] = pr;
    return pr;
  }
  function listarHijosAhora(id) {
    var lista = [];
    function pagina(tk) {
      var url = '/drive/v3/files?pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=' + encodeURIComponent('nextPageToken,files(' + CAMPOS + ')') +
        '&q=' + encodeURIComponent("'" + q(id) + "' in parents and trashed = false") + (tk ? '&pageToken=' + encodeURIComponent(tk) : '');
      return driveJson('GET', url).then(function (r) { lista = lista.concat(r.files || []); return r.nextPageToken ? pagina(r.nextPageToken) : lista; });
    }
    return pagina(null).then(function (l) { hijos[id] = { en: Date.now(), lista: l }; return l; });
  }
  function hijoPorNombre(lista, nombre) {
    var n = String(nombre).toLowerCase();
    var c = lista.filter(function (f) { return String(f.name).toLowerCase() === n; });
    if (c.length > 1) c.sort(function (a, b) { return String(b.modifiedTime).localeCompare(String(a.modifiedTime)); });
    return c[0] || null;
  }
  // ruta "BASE_DATOS/historial.json" → archivo de Drive (o null)
  function resolver(ruta) {
    var partes = String(ruta || '').split('/').filter(Boolean);
    var actual = { id: CONFIG.carpetaRaizId, name: '', mimeType: FOLDER };
    var i = 0;
    function paso(forzado) {
      if (i >= partes.length) return Promise.resolve(actual);
      if (actual.mimeType !== FOLDER) return Promise.resolve(null);
      return listarHijos(actual.id, forzado).then(function (lista) {
        var h = hijoPorNombre(lista, partes[i]);
        if (!h && !forzado && hijos[actual.id] && Date.now() - hijos[actual.id].en > 1500) return paso(true); // puede ser nuevo (otra PC)
        if (!h) return null;
        actual = h; i++;
        return paso(false);
      });
    }
    return paso(false);
  }
  function padreYNombre(ruta) {
    var partes = String(ruta || '').split('/').filter(Boolean);
    var nombre = partes.pop();
    return { padre: partes.join('/'), nombre: nombre };
  }
  function tipoMime(nombre) {
    var ext = (String(nombre).split('.').pop() || '').toLowerCase();
    return { json: 'application/json', html: 'text/html', htm: 'text/html', txt: 'text/plain', csv: 'text/csv', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', zip: 'application/zip', dat: 'application/octet-stream' }[ext] || 'application/octet-stream';
  }
  function anotar(idPadre, f) {
    var c = hijos[idPadre]; if (!c) return;
    c.lista = c.lista.filter(function (x) { return x.id !== f.id; });
    if (f && !f.trashed) c.lista.push(f);
  }

  /* ---------------- Las acciones del "lanzador" ---------------- */
  function respJson(estado, obj) { return new Response(JSON.stringify(obj), { status: estado, headers: { 'Content-Type': 'application/json; charset=utf-8' } }); }
  function respError(e) {
    var n = (e && e.name) || 'NotReadableError';
    var st = n === 'NotFoundError' ? 404 : n === 'NotAllowedError' ? 403 : n === 'TypeMismatchError' ? 409 : 500;
    return respJson(st, { ok: false, error: n, mensaje: (e && e.message) || String(e) });
  }
  function ms(t) { var d = Date.parse(t || ''); return isNaN(d) ? Date.now() : d; }

  var acciones = {
    estado: function () {
      if (!tokenValido()) return Promise.resolve(respJson(200, { lanzador: 'SistemaAlmacen', ok: false, modo: 'google-drive', drive: false, mensaje: 'Conecta tu cuenta de Google con el botón "Conectar con Google Drive".' }));
      return driveJson('GET', '/drive/v3/files/' + encodeURIComponent(CONFIG.carpetaRaizId) + '?supportsAllDrives=true&fields=id,name,mimeType,capabilities(canAddChildren,canEdit)').then(function (raiz) {
        return listarHijos(CONFIG.carpetaRaizId, true).then(function (lista) {
          var llave = !!hijoPorNombre(lista, 'llave_sistema.dat');
          var bd = hijoPorNombre(lista, 'BASE_DATOS');
          var p = bd ? listarHijos(bd.id, true).then(function (l2) { return !!hijoPorNombre(l2, 'usuarios.json'); }) : Promise.resolve(false);
          return p.then(function (usuarios) {
            var escritura = !!(raiz.capabilities && raiz.capabilities.canAddChildren);
            var ok = llave && !!bd && escritura;
            return respJson(200, {
              lanzador: 'SistemaAlmacen', ok: ok, modo: 'google-drive', nombre: raiz.name, raiz: 'Google Drive › ' + raiz.name + (cuenta ? ' (' + cuenta.correo + ')' : ''),
              llave: llave, baseDatos: !!bd, usuarios: usuarios, escritura: escritura, drive: true, conflictos: [],
              mensaje: ok ? '' : (!llave ? 'La carpeta de Drive no tiene llave_sistema.dat: ¿es la carpeta correcta del sistema?' : !bd ? 'La carpeta de Drive no tiene BASE_DATOS.' : 'Tu cuenta no tiene permiso de escritura en la carpeta.')
            });
          });
        });
      }).catch(function (e) { return respJson(200, { lanzador: 'SistemaAlmacen', ok: false, modo: 'google-drive', drive: false, mensaje: e.name === 'NotFoundError' ? 'No se encontró la carpeta del sistema en Google Drive (o la cuenta conectada no tiene acceso).' : e.message }); });
    },
    info: function (p) {
      return resolver(p.ruta).then(function (f) {
        if (!f) return respJson(200, { ok: true, existe: false });
        return respJson(200, { ok: true, existe: true, tipo: f.mimeType === FOLDER ? 'directory' : 'file', nombre: f.name, tam: Number(f.size || 0), mod: ms(f.modifiedTime) });
      });
    },
    listar: function (p) {
      return resolver(p.ruta).then(function (f) {
        if (!f) throw errorDom('NotFoundError', 'No existe la carpeta ' + p.ruta);
        if (f.mimeType !== FOLDER) throw errorDom('TypeMismatchError', p.ruta + ' no es una carpeta.');
        return listarHijos(f.id, true).then(function (lista) {
          var vistos = {};
          var entradas = lista.filter(function (x) { return x.mimeType === FOLDER || x.mimeType.indexOf('application/vnd.google-apps.') !== 0; })
            .sort(function (a, b) { return String(b.modifiedTime).localeCompare(String(a.modifiedTime)); })
            .filter(function (x) { var k = x.name.toLowerCase(); if (vistos[k]) return false; vistos[k] = 1; return true; })
            .map(function (x) { return { nombre: x.name, tipo: x.mimeType === FOLDER ? 'directory' : 'file', tam: Number(x.size || 0), mod: ms(x.modifiedTime) }; });
          return respJson(200, { ok: true, entradas: entradas });
        });
      });
    },
    leer: function (p) {
      return resolver(p.ruta).then(function (f) {
        if (!f || f.mimeType === FOLDER) return new Response('No existe: ' + p.ruta, { status: 404 });
        return drive('GET', '/drive/v3/files/' + encodeURIComponent(f.id) + '?alt=media&supportsAllDrives=true').then(function (r) { return r.arrayBuffer(); }).then(function (buf) {
          return new Response(buf, { status: 200, headers: { 'Content-Type': f.mimeType || 'application/octet-stream', 'X-Almacen-Mod': String(ms(f.modifiedTime)) } });
        });
      });
    },
    escribir: function (p, cuerpo) {
      var ruta = p.ruta;
      var anterior = cola[ruta] || Promise.resolve();
      var tarea = anterior.catch(function () {}).then(function () {
        return resolver(ruta).then(function (f) {
          if (f && p.soloSiNoExiste === '1') return respJson(200, { ok: true, existia: true });
          if (f && f.mimeType === FOLDER) throw errorDom('TypeMismatchError', ruta + ' es una carpeta.');
          var pn = padreYNombre(ruta);
          return resolver(pn.padre).then(function (padre) {
            if (!padre || padre.mimeType !== FOLDER) throw errorDom('NotFoundError', 'No existe la carpeta ' + (pn.padre || '(raíz)'));
            var datos = cuerpo || new Uint8Array(0);
            if (f) {
              return driveJson('PATCH', '/upload/drive/v3/files/' + encodeURIComponent(f.id) + '?uploadType=media&supportsAllDrives=true&fields=' + CAMPOS, datos, { 'Content-Type': f.mimeType || tipoMime(pn.nombre) })
                .then(function (nf) { anotar(padre.id, nf); return respJson(200, { ok: true }); });
            }
            var limite = 'almacen' + Math.random().toString(36).slice(2);
            var meta = JSON.stringify({ name: pn.nombre, parents: [padre.id], mimeType: tipoMime(pn.nombre) });
            var multi = new Blob(['--' + limite + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + meta + '\r\n--' + limite + '\r\nContent-Type: ' + tipoMime(pn.nombre) + '\r\n\r\n', datos, '\r\n--' + limite + '--'], { type: 'multipart/related; boundary=' + limite });
            return driveJson('POST', '/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=' + CAMPOS, multi, { 'Content-Type': 'multipart/related; boundary=' + limite })
              .then(function (nf) { anotar(padre.id, nf); return respJson(200, { ok: true, creado: true }); });
          });
        });
      });
      cola[ruta] = tarea;
      return tarea;
    },
    'crear-carpeta': function (p) {
      return resolver(p.ruta).then(function (f) {
        if (f) { if (f.mimeType !== FOLDER) throw errorDom('TypeMismatchError', p.ruta + ' es un archivo.'); return respJson(200, { ok: true, existia: true }); }
        var pn = padreYNombre(p.ruta);
        return resolver(pn.padre).then(function (padre) {
          if (!padre || padre.mimeType !== FOLDER) throw errorDom('NotFoundError', 'No existe la carpeta ' + (pn.padre || '(raíz)'));
          return driveJson('POST', '/drive/v3/files?supportsAllDrives=true&fields=' + CAMPOS, JSON.stringify({ name: pn.nombre, mimeType: FOLDER, parents: [padre.id] }), { 'Content-Type': 'application/json' })
            .then(function (nf) { anotar(padre.id, nf); return respJson(200, { ok: true }); });
        });
      });
    },
    borrar: function (p) {
      return resolver(p.ruta).then(function (f) {
        if (!f) return respJson(200, { ok: true, noExistia: true });
        var verificar = (f.mimeType === FOLDER && p.recursivo !== '1') ? listarHijos(f.id, true).then(function (l) { if (l.length) throw errorDom('InvalidModificationError', 'La carpeta no está vacía.'); }) : Promise.resolve();
        return verificar.then(function () {
          return driveJson('PATCH', '/drive/v3/files/' + encodeURIComponent(f.id) + '?supportsAllDrives=true&fields=id,trashed', JSON.stringify({ trashed: true }), { 'Content-Type': 'application/json' });
        }).then(function () {
          var pn = padreYNombre(p.ruta);
          return resolver(pn.padre).then(function (padre) { if (padre && hijos[padre.id]) hijos[padre.id].lista = hijos[padre.id].lista.filter(function (x) { return x.id !== f.id; }); return respJson(200, { ok: true }); });
        });
      });
    }
  };
  acciones.redetectar = acciones.estado;
  // v1.14: OCR en la APK con ML Kit de Google (en el propio celular, sin internet).
  acciones.ocr = function (p, cuerpo) {
    var n = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SistemaAlmacenOcr;
    if (!n || typeof n.reconocer !== 'function') return Promise.resolve(respJson(404, { ok: false, error: 'NotSupportedError', mensaje: 'El OCR está disponible en las computadoras con el lanzador y en la APK (actualízala si ya la tienes).' }));
    var u8 = cuerpo instanceof Uint8Array ? cuerpo : new Uint8Array(cuerpo || 0);
    var bin = '', paso = 0x8000;
    for (var i = 0; i < u8.length; i += paso) bin += String.fromCharCode.apply(null, u8.subarray(i, i + paso));
    return n.reconocer({ imagen: btoa(bin) }).then(function (r) {
      return respJson(200, { ok: true, idioma: 'es', motor: 'mlkit', palabras: (r && r.palabras) || [] });
    });
  };

  // Las peticiones /__api/… del sistema se responden aquí (con Google Drive).
  window.fetch = function (entrada, init) {
    var url;
    try { url = new URL(typeof entrada === 'string' ? entrada : entrada.url, location.href); } catch (e) { return fetchNativo(entrada, init); }
    var i = url.pathname.indexOf('/__api/');
    if (url.origin !== location.origin || i < 0) return fetchNativo(entrada, init);
    var accion = url.pathname.slice(i + 7);
    var p = {}; url.searchParams.forEach(function (v, k) { p[k] = v; });
    var h = acciones[accion];
    if (!h) return Promise.resolve(respJson(404, { ok: false, error: 'NotFoundError', mensaje: 'Acción desconocida: ' + accion + ' (no disponible en la app; solo en las computadoras con el lanzador).' }));
    var cuerpo = init && init.body;
    var lectura = cuerpo instanceof Blob ? cuerpo.arrayBuffer().then(function (b) { return new Uint8Array(b); }) : Promise.resolve(cuerpo);
    return lectura.then(function (b) { return h(p, b); }).catch(function (e) {
      if (e && e.name !== 'NotFoundError' && accion !== 'estado') registrar(accion, p.ruta || '', (e && e.message) || String(e));
      return respError(e);
    });
  };

  /* ================================================================ */
  /* Tarjeta "Conectar con Google Drive" (pantalla de inicio)          */
  /* ================================================================ */
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pintarTarjeta() {
    var login = document.getElementById('authLoginPanel');
    if (!login) return;
    var t = document.getElementById('driveConexion');
    if (!t) {
      t = document.createElement('div'); t.id = 'driveConexion';
      login.insertBefore(t, login.firstChild);
    }
    var ok = tokenValido();
    t.className = 'mb-3 rounded-xl border px-3 py-3 text-xs ' + (ok ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-blue-200 bg-blue-50 text-blue-950');
    t.innerHTML = ok
      ? '<div class="flex flex-wrap items-center justify-between gap-2"><p><i class="fab fa-google-drive mr-1"></i><strong>Google Drive conectado</strong>' + (cuenta ? '<br><span class="text-[11px]">' + esc(cuenta.correo) + '</span>' : '') + '</p><button type="button" id="driveCambiar" class="rounded-lg border border-emerald-300 bg-white px-2 py-1 text-[11px] font-bold">Cambiar cuenta</button></div>'
      : '<p class="mb-2"><i class="fab fa-google-drive mr-1"></i><strong>Versión app:</strong> primero conecta la cuenta de Google donde está la carpeta del sistema.</p><button type="button" id="driveConectar" class="w-full rounded-lg bg-blue-700 px-3 py-2 text-sm font-bold text-white"><i class="fab fa-google mr-1"></i>Conectar con Google Drive</button><p id="driveError" class="mt-2 hidden font-semibold text-rose-700"></p>';
    var b = document.getElementById('driveConectar') || document.getElementById('driveCambiar');
    if (b) b.onclick = function () {
      nativoCancelado = false;
      b.disabled = true;
      conectar(b.id === 'driveCambiar').catch(function (e) {
        var er = document.getElementById('driveError'); if (er) { er.textContent = e.message || String(e); er.classList.remove('hidden'); } else alert(e.message || e);
      }).then(function () { b.disabled = false; });
    };
    pintarAvisoSesion();
  }
  // APK: el inicio de Google es nativo, así que se conecta y se renueva solo (sin pulsar nada).
  function nativoDisponible() {
    var n = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SistemaAlmacenGoogle;
    return !!(n && typeof n.obtenerToken === 'function');
  }
  var renovandoNativo = false, nativoCancelado = false;
  function renovarNativo() {
    if (renovandoNativo || nativoCancelado || !nativoDisponible()) return;
    if (tokenValido() && tokenVence - Date.now() > 5 * 60 * 1000) return;
    renovandoNativo = true;
    conectar(false).then(function () { nativoCancelado = false; }, function (e) {
      nativoCancelado = true;   // no insistir: queda el botón para reintentar a mano
      var er = document.getElementById('driveError'); if (er) { er.textContent = e.message || String(e); er.classList.remove('hidden'); }
    }).then(function () { renovandoNativo = false; pintarAvisoSesion(); });
  }

  // Dentro del sistema: aviso para renovar la conexión cuando está por vencer o se venció.
  function pintarAvisoSesion() {
    var sesion = false; try { sesion = !!currentSessionAccount; } catch (e) { /* noop */ }
    var falta = tokenVence - Date.now();
    var mostrar = sesion && (!tokenValido() || (!nativoDisponible() && falta < 5 * 60 * 1000));
    var a = document.getElementById('driveRenovar');
    if (!mostrar) { if (a) a.remove(); return; }
    if (!a) {
      a = document.createElement('div'); a.id = 'driveRenovar'; a.className = 'no-print';
      a.style.cssText = 'position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:9999;background:#1e3a8a;color:#fff;padding:8px 12px;border-radius:10px;font:600 12px Inter,Arial,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.35);display:flex;gap:10px;align-items:center';
      document.body.appendChild(a);
    }
    a.innerHTML = '<span>' + (tokenValido() ? 'La conexión con Google Drive vence pronto.' : 'Se venció la conexión con Google Drive: no se guardará nada hasta renovarla.') + '</span><button type="button" style="background:#fff;color:#1e3a8a;border-radius:8px;padding:4px 10px;font-weight:800">Renovar</button>';
    a.querySelector('button').onclick = function () { conectar(false).then(pintarAvisoSesion, function (e) { alert(e.message || e); }); };
  }
  setInterval(function () { renovarNativo(); pintarAvisoSesion(); }, 30000);
  setTimeout(renovarNativo, 600); setTimeout(renovarNativo, 2500);
  document.addEventListener('DOMContentLoaded', pintarTarjeta);
  if (document.readyState !== 'loading') setTimeout(pintarTarjeta, 0);

  window.SistemaAlmacenDrive = { fallas: function () { return fallas.slice(); }, verFallas: verFallas, conectar: conectar, desconectar: desconectar, conectado: tokenValido, cuenta: function () { return cuenta; }, config: CONFIG, _resolver: resolver, _limpiar: limpiarCache };
})();
