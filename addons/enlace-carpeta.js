/*
 * Enlace automático con la carpeta raíz (lanzador local "Sistema Almacén").
 *
 * Cuando el sistema se abre con el acceso directo del lanzador (PowerShell), la página
 * se sirve desde http://127.0.0.1:<puerto>/ y este archivo sustituye el selector de
 * carpetas del navegador por una carpeta "virtual" que lee y escribe directamente en
 * el disco a través del lanzador. Esa carpeta tiene la misma interfaz que ya usa el
 * sistema (getDirectoryHandle, getFileHandle, getFile, createWritable, entries…), así
 * que las funciones existentes siguen funcionando sin reescribirse.
 *
 * Si el HTML se abre con doble clic (file://), este archivo no hace nada: el sistema
 * funciona igual que antes, con el selector de carpetas.
 */
(function () {
  'use strict';
  if (window.__enlaceCarpetaCargado) return;
  window.__enlaceCarpetaCargado = true;

  var API = '/__api/';
  var HEADER = { 'X-Almacen': '1' };

  function baseOrigin() {
    try { if (/^https?:$/.test(location.protocol)) return location.origin; } catch (e) { /* noop */ }
    try { if (window.parent && window.parent !== window && /^https?:$/.test(window.parent.location.protocol)) return window.parent.location.origin; } catch (e) { /* noop */ }
    return '';
  }
  var ORIGIN = baseOrigin();
  var puedeUsarLanzador = (!!ORIGIN && /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(new URL(ORIGIN).hostname)) || window.__almacenDriveActivo === true;

  function domError(name, message) {
    try { return new DOMException(message, name); }
    catch (e) { var err = new Error(message); err.name = name; return err; }
  }

  function joinRuta(dir, name) { return dir ? dir + '/' + name : name; }

  function validarNombre(name) {
    name = String(name == null ? '' : name);
    if (!name || name === '.' || name === '..' || /[\\\/]/.test(name)) throw new TypeError('Nombre no válido: ' + name);
    return name;
  }

  function apiUrl(accion, params) {
    var q = Object.keys(params || {}).map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(params[k]); }).join('&');
    return ORIGIN + API + accion + (q ? '?' + q : '');
  }

  /* fetch se toma en cada llamada (no se guarda una referencia) para respetar el visor
     de rangos, que bloquea las escrituras dentro de su copia de solo lectura. */
  function apiFetch(accion, params, init) {
    init = init || {};
    var headers = Object.assign({}, HEADER, init.headers || {});
    return window.fetch(apiUrl(accion, params), Object.assign({ cache: 'no-store' }, init, { headers: headers }))
      .catch(function (error) {
        notificarCaida();
        throw domError('NotReadableError', 'No hay comunicación con el lanzador del Sistema Almacén. Ábrelo con el acceso directo del escritorio. (' + (error && error.message || error) + ')');
      });
  }

  function apiJson(accion, params, init) {
    return apiFetch(accion, params, init).then(function (res) {
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { ok: false, mensaje: text }; }
        if (!res.ok || (data && data.ok === false)) {
          var tipo = (data && data.error) || (res.status === 404 ? 'NotFoundError' : 'NotReadableError');
          throw domError(tipo, (data && data.mensaje) || ('Error ' + res.status + ' del lanzador'));
        }
        return data;
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Carpeta y archivo virtuales                                         */
  /* ------------------------------------------------------------------ */
  function EnlaceArchivo(ruta, name) { this.kind = 'file'; this.name = name; this._ruta = ruta; }
  function EnlaceCarpeta(ruta, name) { this.kind = 'directory'; this.name = name; this._ruta = ruta; }

  [EnlaceArchivo, EnlaceCarpeta].forEach(function (C) {
    C.prototype.queryPermission = function () { return Promise.resolve('granted'); };
    C.prototype.requestPermission = function () { return Promise.resolve('granted'); };
    C.prototype.isSameEntry = function (other) {
      return Promise.resolve(!!other && other.kind === this.kind && String(other._ruta).toLowerCase() === String(this._ruta).toLowerCase());
    };
  });

  EnlaceArchivo.prototype.getFile = function () {
    var self = this;
    return apiFetch('leer', { ruta: self._ruta }).then(function (res) {
      if (res.status === 404) throw domError('NotFoundError', 'El archivo ya no existe: ' + self._ruta);
      if (!res.ok) return res.text().then(function (t) { throw domError('NotReadableError', t || ('No se pudo leer ' + self._ruta)); });
      var mod = Number(res.headers.get('X-Almacen-Mod')) || Date.now();
      var type = res.headers.get('Content-Type') || '';
      return res.arrayBuffer().then(function (buf) {
        return new File([buf], self.name, { lastModified: mod, type: type.split(';')[0] === 'application/octet-stream' ? '' : type.split(';')[0] });
      });
    });
  };

  EnlaceArchivo.prototype.createWritable = function (opts) {
    var self = this;
    var keep = !!(opts && opts.keepExistingData);
    var inicio = keep ? self.getFile().then(function (f) { return f.arrayBuffer(); }).then(function (b) { return new Uint8Array(b); }).catch(function () { return new Uint8Array(0); })
      : Promise.resolve(new Uint8Array(0));
    return inicio.then(function (inicial) { return new EnlaceEscritura(self, inicial); });
  };

  function aBytes(data) {
    if (data == null) return Promise.resolve(new Uint8Array(0));
    if (typeof data === 'string') return Promise.resolve(new TextEncoder().encode(data));
    if (data instanceof ArrayBuffer) return Promise.resolve(new Uint8Array(data));
    if (ArrayBuffer.isView(data)) return Promise.resolve(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    if (typeof Blob !== 'undefined' && data instanceof Blob) return data.arrayBuffer().then(function (b) { return new Uint8Array(b); });
    return Promise.resolve(new TextEncoder().encode(String(data)));
  }

  function EnlaceEscritura(handle, inicial) {
    this._handle = handle;
    this._buf = inicial;
    this._pos = 0;
    this._cerrado = false;
    this.locked = false;
  }
  EnlaceEscritura.prototype._colocar = function (bytes, pos) {
    var fin = pos + bytes.length;
    if (fin > this._buf.length) { var n = new Uint8Array(fin); n.set(this._buf); this._buf = n; }
    this._buf.set(bytes, pos);
    this._pos = fin;
  };
  EnlaceEscritura.prototype.write = function (data) {
    var self = this;
    if (self._cerrado) return Promise.reject(new TypeError('La escritura ya se cerró.'));
    if (data && typeof data === 'object' && !(data instanceof Blob) && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data) && data.type) {
      if (data.type === 'seek') { self._pos = Number(data.position) || 0; return Promise.resolve(); }
      if (data.type === 'truncate') { return self.truncate(data.size); }
      if (data.type === 'write') {
        var pos = data.position != null ? Number(data.position) : self._pos;
        return aBytes(data.data).then(function (b) { self._colocar(b, pos); });
      }
    }
    return aBytes(data).then(function (b) { self._colocar(b, self._pos); });
  };
  EnlaceEscritura.prototype.seek = function (position) { this._pos = Number(position) || 0; return Promise.resolve(); };
  EnlaceEscritura.prototype.truncate = function (size) {
    size = Math.max(0, Number(size) || 0);
    var n = new Uint8Array(size); n.set(this._buf.subarray(0, Math.min(size, this._buf.length))); this._buf = n;
    if (this._pos > size) this._pos = size;
    return Promise.resolve();
  };
  EnlaceEscritura.prototype.abort = function () { this._cerrado = true; this._buf = new Uint8Array(0); return Promise.resolve(); };
  EnlaceEscritura.prototype.close = function () {
    var self = this;
    if (self._cerrado) return Promise.resolve();
    self._cerrado = true;
    return apiJson('escribir', { ruta: self._handle._ruta }, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: self._buf
    }).then(function (r) {
      if (r && r.conflictos && r.conflictos.length) registrarConflictos(r.conflictos);
    });
  };
  EnlaceEscritura.prototype.getWriter = function () {
    var self = this;
    return { write: function (d) { return self.write(d); }, close: function () { return self.close(); }, abort: function () { return self.abort(); }, releaseLock: function () {}, ready: Promise.resolve(), closed: Promise.resolve() };
  };

  function infoDe(ruta) {
    return apiJson('info', { ruta: ruta });
  }

  EnlaceCarpeta.prototype.getDirectoryHandle = function (name, opts) {
    var self = this;
    try { name = validarNombre(name); } catch (e) { return Promise.reject(e); }
    var ruta = joinRuta(self._ruta, name);
    var crear = !!(opts && opts.create);
    return infoDe(ruta).then(function (info) {
      if (info.existe) {
        if (info.tipo !== 'directory') throw domError('TypeMismatchError', '"' + name + '" es un archivo, no una carpeta.');
        return new EnlaceCarpeta(ruta, info.nombre || name);
      }
      if (!crear) throw domError('NotFoundError', 'No existe la carpeta ' + ruta);
      return apiJson('crear-carpeta', { ruta: ruta }, { method: 'POST' }).then(function () { return new EnlaceCarpeta(ruta, name); });
    });
  };

  EnlaceCarpeta.prototype.getFileHandle = function (name, opts) {
    var self = this;
    try { name = validarNombre(name); } catch (e) { return Promise.reject(e); }
    var ruta = joinRuta(self._ruta, name);
    var crear = !!(opts && opts.create);
    return infoDe(ruta).then(function (info) {
      if (info.existe) {
        if (info.tipo !== 'file') throw domError('TypeMismatchError', '"' + name + '" es una carpeta, no un archivo.');
        return new EnlaceArchivo(ruta, info.nombre || name);
      }
      if (!crear) throw domError('NotFoundError', 'No existe el archivo ' + ruta);
      return apiJson('escribir', { ruta: ruta, soloSiNoExiste: '1' }, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Uint8Array(0) })
        .then(function () { return new EnlaceArchivo(ruta, name); });
    });
  };

  EnlaceCarpeta.prototype.removeEntry = function (name, opts) {
    var self = this;
    try { name = validarNombre(name); } catch (e) { return Promise.reject(e); }
    return apiJson('borrar', { ruta: joinRuta(self._ruta, name), recursivo: opts && opts.recursive ? '1' : '0' }, { method: 'POST' }).then(function () { return undefined; });
  };

  EnlaceCarpeta.prototype.resolve = function (possible) {
    if (!possible || !possible._ruta) return Promise.resolve(null);
    var base = this._ruta ? this._ruta + '/' : '';
    if (possible._ruta.toLowerCase().indexOf(base.toLowerCase()) !== 0) return Promise.resolve(null);
    var resto = possible._ruta.slice(base.length);
    return Promise.resolve(resto ? resto.split('/') : []);
  };

  function iterador(dir, modo) {
    var lista = null, i = 0;
    return {
      next: function () {
        var carga = lista ? Promise.resolve(lista) : apiJson('listar', { ruta: dir._ruta }).then(function (r) { lista = r.entradas || []; return lista; });
        return carga.then(function (entries) {
          if (i >= entries.length) return { done: true, value: undefined };
          var e = entries[i++];
          var ruta = joinRuta(dir._ruta, e.nombre);
          var h = e.tipo === 'directory' ? new EnlaceCarpeta(ruta, e.nombre) : new EnlaceArchivo(ruta, e.nombre);
          var value = modo === 'keys' ? e.nombre : modo === 'values' ? h : [e.nombre, h];
          return { done: false, value: value };
        });
      },
      return: function () { return Promise.resolve({ done: true, value: undefined }); },
      [Symbol.asyncIterator]: function () { return this; }
    };
  }
  EnlaceCarpeta.prototype.entries = function () { return iterador(this, 'entries'); };
  EnlaceCarpeta.prototype.values = function () { return iterador(this, 'values'); };
  EnlaceCarpeta.prototype.keys = function () { return iterador(this, 'keys'); };
  EnlaceCarpeta.prototype[Symbol.asyncIterator] = function () { return iterador(this, 'entries'); };

  /* ------------------------------------------------------------------ */
  /* Estado del enlace                                                   */
  /* ------------------------------------------------------------------ */
  var estado = { activo: false, revisado: false, datos: null, raiz: null, error: '' };
  var conflictosVistos = [];

  function registrarConflictos(lista) {
    (lista || []).forEach(function (n) { if (conflictosVistos.indexOf(n) < 0) conflictosVistos.push(n); });
    pintarBanner();
  }

  function consultarEstado(redetectar) {
    if (!puedeUsarLanzador) { estado.revisado = true; pintarPanel(); return Promise.resolve(null); }
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 8000) : null;
    return window.fetch(apiUrl(redetectar ? 'redetectar' : 'estado', {}), { cache: 'no-store', headers: HEADER, method: 'GET', signal: ctrl ? ctrl.signal : undefined })
      .then(function (res) { return res.ok ? res.json() : null; })
      .catch(function () { return null; })
      .then(function (data) {
        if (timer) clearTimeout(timer);
        estado.revisado = true;
        if (data && data.lanzador === 'SistemaAlmacen') {
          estado.activo = true;
          estado.datos = data;
          estado.error = data.ok ? '' : (data.mensaje || 'La carpeta raíz no está disponible.');
          if (data.ok) {
            if (!estado.raiz) estado.raiz = new EnlaceCarpeta('', data.nombre || 'Sistema_Almacen');
            else estado.raiz.name = data.nombre || estado.raiz.name;
          }
          if (data.conflictos && data.conflictos.length) registrarConflictos(data.conflictos);
        } else if (estado.activo) {
          estado.datos = null;
          estado.error = 'No hay comunicación con el lanzador. Vuelve a abrir el acceso directo "Sistema Almacén".';
        }
        pintarPanel();
        pintarBanner();
        return data;
      });
  }

  function enlaceListo() { return estado.activo && !!estado.datos && !!estado.datos.ok && !!estado.raiz; }

  var avisoCaidaPendiente = false;
  function notificarCaida() {
    if (avisoCaidaPendiente) return;
    avisoCaidaPendiente = true;
    setTimeout(function () { avisoCaidaPendiente = false; consultarEstado(false); }, 1500);
  }

  var listo = consultarEstado(false);

  /* API pública mínima, útil para diagnóstico desde la consola. */
  window.SistemaAlmacenEnlace = {
    listo: function () { return listo; },
    activo: function () { return estado.activo; },
    estado: function () { return estado.datos ? JSON.parse(JSON.stringify(estado.datos)) : null; },
    raiz: function () { return enlaceListo() ? estado.raiz : null; },
    revisar: function () { return consultarEstado(true); }
  };

  /* ------------------------------------------------------------------ */
  /* Integración con el inicio de sesión existente                       */
  /* ------------------------------------------------------------------ */
  function envolver(nombre, fabrica) {
    var original = window[nombre];
    if (typeof original !== 'function') return;
    var nuevo = fabrica(original);
    try { window[nombre] = nuevo; } catch (e) { /* noop */ }
  }

  function conCarpeta(user) {
    if (user && estado.activo && estado.raiz) {
      user.folderHandle = estado.raiz;
      user.folderName = estado.raiz.name;
      user.folderLocationLabel = (estado.datos && estado.datos.raiz) || estado.raiz.name;
    }
    return user;
  }

  envolver('authGetMeta', function (orig) {
    return function (key) {
      if (key === 'centralUsersFolderHandle' && estado.activo) {
        return Promise.resolve(enlaceListo() ? estado.raiz : null);
      }
      return orig.apply(this, arguments);
    };
  });
  envolver('authSaveMeta', function (orig) {
    return function (key) {
      if (key === 'centralUsersFolderHandle' && estado.activo) return Promise.resolve(true);
      return orig.apply(this, arguments);
    };
  });
  envolver('authGetUser', function (orig) {
    return function () { return Promise.resolve(orig.apply(this, arguments)).then(conCarpeta); };
  });
  envolver('authGetAllUsers', function (orig) {
    return function () { return Promise.resolve(orig.apply(this, arguments)).then(function (list) { (list || []).forEach(conCarpeta); return list; }); };
  });

  /* Las cuentas guardan una copia "plana" de la carpeta en IndexedDB; al leerlas se
     reemplaza por la carpeta viva del lanzador, así que esa copia nunca se usa. */
  function copiaPlana(handle) {
    return handle && handle instanceof EnlaceCarpeta ? { kind: 'directory', name: handle.name, _ruta: '', enlaceLanzador: true } : handle;
  }
  try {
    var OS = IDBObjectStore.prototype;
    ['put', 'add'].forEach(function (m) {
      var orig = OS[m];
      OS[m] = function (value) {
        if (value && typeof value === 'object' && value.folderHandle instanceof EnlaceCarpeta) {
          var copia = Object.assign({}, value, { folderHandle: copiaPlana(value.folderHandle) });
          var args = Array.prototype.slice.call(arguments); args[0] = copia;
          return orig.apply(this, args);
        }
        if (value && typeof value === 'object' && value.key === 'centralUsersFolderHandle' && value.value instanceof EnlaceCarpeta) {
          var args2 = Array.prototype.slice.call(arguments); args2[0] = { key: value.key, value: copiaPlana(value.value) };
          return orig.apply(this, args2);
        }
        return orig.apply(this, arguments);
      };
    });
  } catch (e) { /* noop */ }

  function esperarEnlace() {
    /* Si Google Drive todavía no monta la unidad, se espera aquí (mostrando el estado)
       en lugar de abrir el registro como si no hubiera cuentas. */
    if (enlaceListo()) return Promise.resolve();
    try { if (typeof authShowLogin === 'function') authShowLogin(); } catch (e) { /* noop */ }
    return new Promise(function (resolve) {
      var intentos = 0;
      (function ciclo() {
        intentos++;
        consultarEstado(intentos % 3 === 0).then(function () {
          if (enlaceListo()) resolve();
          else setTimeout(ciclo, 4000);
        });
      })();
    });
  }

  envolver('authInitialize', function (orig) {
    return function () {
      var self = this, args = arguments;
      return listo.then(function () {
        if (!estado.activo) return orig.apply(self, args);
        prepararModoEnlace();
        return esperarEnlace().then(function () { return orig.apply(self, args); });
      });
    };
  });

  envolver('loginRegisteredUser', function (orig) {
    return function () {
      var self = this, args = arguments;
      if (!estado.activo) return orig.apply(self, args);
      return consultarEstado(false).then(function () {
        if (!enlaceListo()) {
          if (typeof authSetMessage === 'function') authSetMessage('authLoginError', 'No se pudo iniciar sesión: ' + (estado.error || 'la carpeta raíz no está disponible.') + ' Revisa el estado del enlace y pulsa Reintentar.');
          return;
        }
        /* Antes de validar, se leen las cuentas más recientes de BASE_DATOS/usuarios.json
           (así una cuenta creada en otra PC funciona aquí sin registrarla de nuevo). */
        var carga = typeof authLoadUsersDatabaseFromFolder === 'function'
          ? Promise.resolve(authLoadUsersDatabaseFromFolder(estado.raiz)).catch(function (e) { console.warn('No se pudo leer usuarios.json antes de iniciar sesión:', e); })
          : Promise.resolve();
        return carga.then(function () { return orig.apply(self, args); });
      });
    };
  });

  envolver('authActivateAccount', function (orig) {
    return function (account) {
      if (estado.activo && account) {
        if (!enlaceListo()) {
          var msg = 'No se pudo abrir la carpeta raíz: ' + (estado.error || 'el enlace no está listo.');
          if (typeof authSetMessage === 'function') authSetMessage(document.getElementById('authRegisterPanel') && !document.getElementById('authRegisterPanel').classList.contains('hidden') ? 'authRegisterError' : 'authLoginError', msg);
          return Promise.resolve();
        }
        conCarpeta(account);
      }
      return orig.apply(this, arguments);
    };
  });

  /* El selector de carpetas deja de abrir el diálogo: devuelve la carpeta detectada. */
  var pickerOriginal = window.showDirectoryPicker;
  window.showDirectoryPicker = function () {
    if (estado.activo) {
      if (enlaceListo()) return Promise.resolve(estado.raiz);
      return consultarEstado(true).then(function () {
        if (enlaceListo()) return estado.raiz;
        throw domError('NotReadableError', 'La carpeta raíz todavía no está disponible: ' + (estado.error || 'revisa Google Drive.'));
      });
    }
    if (typeof pickerOriginal === 'function') return pickerOriginal.apply(window, arguments);
    return Promise.reject(domError('NotSupportedError', 'Este navegador no permite seleccionar carpetas.'));
  };

  function textoRuta() { return (estado.datos && estado.datos.raiz) || (estado.raiz && estado.raiz.name) || 'carpeta raíz'; }

  function marcarCarpetaAuto(labelId, onclickName) {
    var label = document.getElementById(labelId);
    if (!label) return;
    label.textContent = enlaceListo() ? 'Detectada automáticamente: ' + textoRuta() : 'Esperando la carpeta raíz… (' + (estado.error || 'revisando') + ')';
    label.classList.toggle('text-emerald-700', enlaceListo());
    var cont = label.closest('.rounded-xl, .rounded-lg') || label.parentElement;
    var btn = cont && cont.querySelector('button[onclick^="' + onclickName + '"]');
    if (btn) {
      /* Con el enlace listo no hace falta el botón; si no, queda como "Detectar". */
      btn.classList.toggle('hidden', enlaceListo());
      if (!enlaceListo()) btn.textContent = 'Detectar';
    }
  }

  function asignarPendiente(nombreVar) {
    if (!enlaceListo()) return;
    try {
      switch (nombreVar) {
        case 'registro': pendingRegistrationFolderHandle = estado.raiz; break;
        case 'recuperacion': authPendingRecoveryFolderHandle = estado.raiz; break;
        case 'emergencia': authPendingEmergencyAdminFolderHandle = estado.raiz; break;
        case 'reinicioAdmin': authPendingAdminResetFolderHandle = estado.raiz; break;
      }
    } catch (e) { console.warn('No se pudo asignar la carpeta detectada:', e); }
  }

  function prepararModoEnlace() {
    document.documentElement.classList.add('enlace-lanzador');
    var info = document.getElementById('authLocalInfo');
    if (info) info.textContent = 'Las cuentas se leen de BASE_DATOS/usuarios.json en la carpeta sincronizada con Google Drive, así que las mismas cuentas sirven en las 3 computadoras. No necesitas elegir carpeta.';
    var recup = document.querySelector('#authLoginPanel button[onclick="authOpenRecoveryModal()"]');
    if (recup) recup.textContent = '¿Olvidaste tu contraseña?';
    var nota = document.querySelector('#authRegisterPanel p.text-xs.text-slate-500');
    if (nota && /vincula la carpeta/i.test(nota.textContent)) nota.textContent = 'Completa los datos. La carpeta del sistema se detecta automáticamente.';
    pintarPanel();
  }

  envolver('authOpenRegister', function (orig) {
    return function () {
      return Promise.resolve(orig.apply(this, arguments)).then(function (r) {
        if (estado.activo) { asignarPendiente('registro'); marcarCarpetaAuto('authRegisterFolderLabel', 'authSelectRegistrationFolder'); }
        return r;
      });
    };
  });
  envolver('authOpenRecoveryModal', function (orig) {
    return function () {
      var r = orig.apply(this, arguments);
      if (estado.activo) {
        asignarPendiente('recuperacion'); asignarPendiente('emergencia');
        marcarCarpetaAuto('authRecoveryFolderLabel', 'authSelectRecoveryFolder');
        marcarCarpetaAuto('authEmergencyAdminFolderLabel', 'authSelectEmergencyAdminFolder');
      }
      return r;
    };
  });
  envolver('authOpenAdminReregistration', function (orig) {
    return function () {
      var r = orig.apply(this, arguments);
      if (estado.activo) { asignarPendiente('reinicioAdmin'); marcarCarpetaAuto('authAdminResetFolderLabel', 'authSelectAdminResetFolder'); }
      return r;
    };
  });

  /* ------------------------------------------------------------------ */
  /* Panel "Estado del enlace" en el inicio de sesión                    */
  /* ------------------------------------------------------------------ */
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  function fila(ok, texto, detalle) {
    var icon = ok === true ? 'fa-circle-check text-emerald-600' : ok === false ? 'fa-circle-xmark text-rose-600' : 'fa-circle-minus text-amber-500';
    return '<li class="flex items-start gap-2"><i class="fas ' + icon + ' mt-0.5"></i><span><strong>' + esc(texto) + '</strong>' + (detalle ? ' <span class="text-slate-500">' + esc(detalle) + '</span>' : '') + '</span></li>';
  }

  function pintarPanel() {
    var panel = document.getElementById('enlaceEstadoPanel');
    if (!panel) {
      var login = document.getElementById('authLoginPanel');
      var form = document.getElementById('authLoginForm');
      if (!login || !form) return;
      panel = document.createElement('div');
      panel.id = 'enlaceEstadoPanel';
      panel.className = 'rounded-xl border px-3 py-2 text-[11px] leading-relaxed';
      login.insertBefore(panel, form);
    }
    if (!estado.revisado) { panel.className = 'rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600'; panel.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i>Comprobando el enlace con la carpeta raíz…'; return; }
    if (!estado.activo) {
      panel.className = 'rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-900';
      panel.innerHTML = '<p class="font-extrabold"><i class="fas fa-link-slash mr-1"></i>Abierto sin el lanzador</p><p class="mt-1">Para que la carpeta se detecte sola (sin elegirla ni autorizarla), abre el sistema con el acceso directo <strong>Sistema Almacén</strong> del escritorio. Mientras tanto funciona como antes.</p>';
      return;
    }
    var d = estado.datos || {};
    var ok = enlaceListo();
    panel.className = 'rounded-xl border px-3 py-2 text-[11px] leading-relaxed ' + (ok ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-rose-200 bg-rose-50 text-rose-900');
    var conflictos = (d.conflictos || []).concat(conflictosVistos.filter(function (n) { return (d.conflictos || []).indexOf(n) < 0; }));
    var drive = d.drive === true ? true : d.drive === false ? false : null;
    panel.innerHTML =
      '<div class="flex items-center justify-between gap-2"><p class="font-extrabold"><i class="fas ' + (ok ? 'fa-link' : 'fa-link-slash') + ' mr-1"></i>Estado del enlace: ' + (ok ? 'conectado' : 'sin conexión') + '</p>' +
      '<button type="button" id="enlaceReintentarBtn" class="rounded-lg bg-white/80 px-2 py-1 text-[10px] font-bold text-slate-700 border border-slate-300 hover:bg-white"><i class="fas fa-rotate mr-1"></i>Reintentar</button></div>' +
      '<ul class="mt-1 space-y-0.5">' +
      fila(!!d.raiz, 'Carpeta raíz', d.raiz || (d.esperando ? 'buscando G:\\Mi unidad…' : 'no encontrada')) +
      fila(d.llave === true ? true : d.raiz ? false : null, 'llave_sistema.dat', d.llave ? 'válida' : '') +
      fila(d.baseDatos === true ? true : d.raiz ? false : null, 'BASE_DATOS', d.usuarios ? 'usuarios.json encontrado' : (d.baseDatos ? 'sin usuarios.json todavía' : '')) +
      fila(d.escritura === true ? true : d.raiz ? false : null, 'Permiso de escritura', d.escritura ? 'correcto' : (d.raiz ? 'no se pudo escribir' : '')) +
      fila(drive, 'Google Drive', drive === true ? 'en ejecución' : drive === false ? 'no se detectó el programa' : 'sin dato') +
      (conflictos.length ? fila(false, 'Copias en conflicto', conflictos.slice(0, 4).join(', ') + (conflictos.length > 4 ? '…' : '')) : '') +
      '</ul>' +
      (!ok && estado.error ? '<p class="mt-1 font-semibold">' + esc(estado.error) + '</p>' : '');
    var btn = document.getElementById('enlaceReintentarBtn');
    if (btn) btn.onclick = function () { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i>Revisando'; consultarEstado(true).then(function () { /* repintado */ }); };
  }

  /* Aviso discreto dentro de la sesión si el enlace se pierde o hay conflictos. */
  function pintarBanner() {
    if (!estado.activo || !document.body) return;
    var banner = document.getElementById('enlaceAvisoBanner');
    var sesion = typeof currentSessionAccount !== 'undefined' && !!currentSessionAccount;
    var problema = !enlaceListo() ? (estado.error || 'Se perdió el enlace con la carpeta raíz.') : '';
    var conflictos = conflictosVistos.slice();
    if (!sesion || (!problema && !conflictos.length)) { if (banner) banner.remove(); return; }
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'enlaceAvisoBanner';
      banner.className = 'no-print';
      banner.style.cssText = 'position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:200;max-width:92vw;font:600 12px/1.4 Inter,system-ui,sans-serif;padding:8px 14px;border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.25);display:flex;gap:10px;align-items:center';
      document.body.appendChild(banner);
    }
    banner.style.background = problema ? '#9f1239' : '#92400e';
    banner.style.color = '#fff';
    banner.innerHTML = problema
      ? '<span><i class="fas fa-link-slash"></i> ' + esc(problema) + ' Los cambios no se guardarán en la carpeta hasta que vuelva el enlace.</span><button type="button" style="background:#fff;color:#9f1239;border-radius:6px;padding:2px 8px;font-weight:800">Reintentar</button>'
      : '<span><i class="fas fa-triangle-exclamation"></i> Google Drive creó copias en conflicto: ' + esc(conflictos.slice(0, 3).join(', ')) + (conflictos.length > 3 ? '…' : '') + '. Revisa BASE_DATOS y conserva la versión correcta.</span><button type="button" style="background:#fff;color:#92400e;border-radius:6px;padding:2px 8px;font-weight:800">Entendido</button>';
    banner.querySelector('button').onclick = function () {
      if (problema) consultarEstado(true);
      else { conflictosVistos = []; banner.remove(); }
    };
  }

  /* Revisión periódica: más frecuente en la pantalla de acceso. */
  setInterval(function () {
    if (!puedeUsarLanzador || document.hidden) return;
    var enLogin = (function () { var m = document.getElementById('startup-modal'); return m && !m.classList.contains('hidden'); })();
    if (enLogin || !enlaceListo()) consultarEstado(false);
  }, 15000);
  setInterval(function () { if (puedeUsarLanzador && !document.hidden) consultarEstado(false); }, 60000);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pintarPanel);
  else pintarPanel();

  /* Exponer las clases para pruebas y diagnóstico. */
  window.SistemaAlmacenEnlace.Carpeta = EnlaceCarpeta;
  window.SistemaAlmacenEnlace.Archivo = EnlaceArchivo;
})();
