/*!
 * Visor de Rangos de Usuario (exclusivo ADMIN)
 * ---------------------------------------------------------------------------
 * Abre, sobre la sesión de ADMIN y sin cerrarla, una copia aislada (iframe) de
 * la aplicación y la inicia "como si fuera" un usuario del rango elegido. Se
 * puede interactuar con todo, pero NADA se guarda: dentro de la copia se
 * interceptan y descartan todas las escrituras (localStorage, IndexedDB,
 * archivos de la carpeta vinculada y peticiones de red que modifican datos).
 * Lo que se "escribe" vive en memoria mientras la vista está abierta y
 * desaparece al reiniciar o cerrar.
 *
 * La sesión de ADMIN y sus datos no se tocan en ningún momento: la copia solo
 * LEE la carpeta real para mostrar los mismos datos que vería ese rango.
 */
(function () {
  'use strict';
  var AA = window.AdminAddons;
  if (!AA || window.AdminAddonsViewer) return;
  var el = AA.el;

  var ROLES = [
    { id: 'ALMACEN', label: 'ALMACEN', hint: 'Opera salidas, catálogo e inventarios · Minijuegos habilitado', color: '#059669', extras: ['Minijuegos'] },
    { id: 'COMPRAS', label: 'COMPRAS', hint: 'Consulta, impresión y envío de información', color: '#2563eb' },
    { id: 'JEF COMPRAS', label: 'JEF COMPRAS', hint: 'Consulta general sin edición', color: '#7c3aed' }
  ];
  var DEVICES = [
    { id: 'desktop', label: 'Escritorio', icon: 'fa-desktop', width: '100%' },
    { id: 'tablet', label: 'Tableta', icon: 'fa-tablet-screen-button', width: '820px', w: 820, h: 1180 },
    { id: 'phone', label: 'Móvil', icon: 'fa-mobile-screen', width: '390px', w: 390, h: 844 }
  ];

  /* ==================================================================== */
  /* Código que corre DENTRO de la copia (antes que los scripts de la app) */
  /* Se serializa con toString(): debe ser autocontenido.                  */
  /* ==================================================================== */
  function childShim(cfg) {
    'use strict';
    window.__ADDON_VIEWER_CHILD__ = true;

    function report(kind, detail) {
      try {
        var b = window.parent && window.parent.__aaViewerBridge;
        if (b) b.blocked(cfg.token, kind, String(detail || ''));
      } catch (e) { /* noop */ }
    }
    function notFound() {
      return new DOMException('A requested file or directory could not be found at the time an operation was processed.', 'NotFoundError');
    }

    /* ---- localStorage / sessionStorage: capa en memoria sobre la real ---- */
    function makeOverlay(real, label) {
      var written = new Map();
      var removed = new Set();
      function keysList() {
        var ks = [];
        try {
          for (var i = 0; i < real.length; i++) {
            var k = real.key(i);
            if (!removed.has(k) && !written.has(k)) ks.push(k);
          }
        } catch (e) { /* noop */ }
        written.forEach(function (v, k) { ks.push(k); });
        return ks;
      }
      var api = {
        getItem: function (k) {
          k = String(k);
          if (written.has(k)) return written.get(k);
          if (removed.has(k)) return null;
          try { return real.getItem(k); } catch (e) { return null; }
        },
        setItem: function (k, v) { k = String(k); written.set(k, String(v)); removed.delete(k); report(label, 'guardar ' + k); },
        removeItem: function (k) { k = String(k); written.delete(k); removed.add(k); report(label, 'borrar ' + k); },
        clear: function () {
          written.clear();
          try { for (var i = 0; i < real.length; i++) removed.add(real.key(i)); } catch (e) { /* noop */ }
          report(label, 'vaciar todo');
        },
        key: function (i) { var ks = keysList(); return (i >= 0 && i < ks.length) ? ks[i] : null; }
      };
      return new Proxy(api, {
        get: function (t, p) {
          if (p === 'length') return keysList().length;
          if (typeof p === 'symbol') return undefined;
          if (Object.prototype.hasOwnProperty.call(t, p)) return t[p];
          return t.getItem(p);
        },
        set: function (t, p, v) { t.setItem(p, v); return true; },
        deleteProperty: function (t, p) { t.removeItem(p); return true; },
        has: function (t, p) { return Object.prototype.hasOwnProperty.call(t, p) || t.getItem(p) !== null; },
        ownKeys: function () { return keysList(); },
        getOwnPropertyDescriptor: function (t, p) {
          if (typeof p === 'string' && t.getItem(p) !== null) return { value: t.getItem(p), enumerable: true, configurable: true, writable: true };
          return undefined;
        }
      });
    }
    ['localStorage', 'sessionStorage'].forEach(function (name) {
      try {
        var real = window[name];
        var overlay = makeOverlay(real, name);
        Object.defineProperty(window, name, { configurable: true, enumerable: true, get: function () { return overlay; } });
      } catch (e) { /* si el navegador no lo permite, el bloqueo de abajo sigue protegiendo */ }
    });
    try {
      var SP = Storage.prototype;
      SP.setItem = function (k) { report('almacenamiento', 'guardar ' + k); };
      SP.removeItem = function (k) { report('almacenamiento', 'borrar ' + k); };
      SP.clear = function () { report('almacenamiento', 'vaciar todo'); };
    } catch (e) { /* noop */ }

    /* ---- IndexedDB: toda escritura se convierte en una lectura inocua ---- */
    try {
      var OS = IDBObjectStore.prototype;
      var oCount = OS.count;
      ['put', 'add', 'delete', 'clear'].forEach(function (m) {
        OS[m] = function () { report('indexedDB', this.name + '.' + m); return oCount.call(this); };
      });
      ['update', 'delete'].forEach(function (m) {
        IDBCursor.prototype[m] = function () { report('indexedDB', 'cursor.' + m); return this.source.count(); };
      });
      IDBFactory.prototype.deleteDatabase = function (name) {
        report('indexedDB', 'borrar base ' + name);
        var req = { readyState: 'pending', result: undefined, error: null };
        setTimeout(function () { req.readyState = 'done'; if (typeof req.onsuccess === 'function') req.onsuccess({ target: req }); }, 0);
        return req;
      };
    } catch (e) { /* noop */ }

    /* ---- Archivos: escrituras al sistema de archivos descartadas ---- */
    function FakeWritable() { this.locked = false; }
    FakeWritable.prototype.write = function () { return Promise.resolve(); };
    FakeWritable.prototype.seek = function () { return Promise.resolve(); };
    FakeWritable.prototype.truncate = function () { return Promise.resolve(); };
    FakeWritable.prototype.close = function () { return Promise.resolve(); };
    FakeWritable.prototype.abort = function () { return Promise.resolve(); };
    FakeWritable.prototype.getWriter = function () {
      return { write: function () { return Promise.resolve(); }, close: function () { return Promise.resolve(); }, abort: function () { return Promise.resolve(); }, releaseLock: function () {}, ready: Promise.resolve(), closed: Promise.resolve() };
    };
    function FakeFile(name) { this.kind = 'file'; this.name = name; }
    FakeFile.prototype.getFile = function () { return Promise.resolve(new File([], this.name)); };
    FakeFile.prototype.createWritable = function () { report('archivo', 'escribir ' + this.name); return Promise.resolve(new FakeWritable()); };
    FakeFile.prototype.queryPermission = FakeFile.prototype.requestPermission = function () { return Promise.resolve('granted'); };
    FakeFile.prototype.isSameEntry = function (o) { return Promise.resolve(o === this); };
    function FakeDir(name) { this.kind = 'directory'; this.name = name; }
    FakeDir.prototype.getFileHandle = function (n, o) { return (o && o.create) ? Promise.resolve(new FakeFile(n)) : Promise.reject(notFound()); };
    FakeDir.prototype.getDirectoryHandle = function (n, o) { return (o && o.create) ? Promise.resolve(new FakeDir(n)) : Promise.reject(notFound()); };
    FakeDir.prototype.removeEntry = function (n) { report('archivo', 'eliminar ' + n); return Promise.resolve(); };
    FakeDir.prototype.queryPermission = FakeDir.prototype.requestPermission = function () { return Promise.resolve('granted'); };
    FakeDir.prototype.isSameEntry = function (o) { return Promise.resolve(o === this); };
    FakeDir.prototype.resolve = function () { return Promise.resolve(null); };
    var emptyIter = function () { return { next: function () { return Promise.resolve({ done: true, value: undefined }); }, [Symbol.asyncIterator]: function () { return this; } }; };
    FakeDir.prototype.entries = FakeDir.prototype.keys = FakeDir.prototype.values = emptyIter;
    FakeDir.prototype[Symbol.asyncIterator] = emptyIter;

    try {
      if (window.FileSystemFileHandle) {
        FileSystemFileHandle.prototype.createWritable = function () {
          report('archivo', 'escribir ' + this.name);
          return Promise.resolve(new FakeWritable());
        };
      }
      if (window.FileSystemDirectoryHandle) {
        var FD = FileSystemDirectoryHandle.prototype;
        var oGetFile = FD.getFileHandle;
        var oGetDir = FD.getDirectoryHandle;
        FD.getFileHandle = function (name, opts) {
          if (opts && opts.create) {
            return oGetFile.call(this, name, { create: false }).catch(function (e) {
              if (e && e.name === 'NotFoundError') { report('archivo', 'crear ' + name); return new FakeFile(name); }
              throw e;
            });
          }
          return oGetFile.call(this, name, opts);
        };
        FD.getDirectoryHandle = function (name, opts) {
          if (opts && opts.create) {
            return oGetDir.call(this, name, { create: false }).catch(function (e) {
              if (e && e.name === 'NotFoundError') { report('archivo', 'crear carpeta ' + name); return new FakeDir(name); }
              throw e;
            });
          }
          return oGetDir.call(this, name, opts);
        };
        FD.removeEntry = function (name) { report('archivo', 'eliminar ' + name); return Promise.resolve(); };
      }
      if (window.FileSystemHandle) {
        if (FileSystemHandle.prototype.remove) FileSystemHandle.prototype.remove = function () { report('archivo', 'eliminar ' + this.name); return Promise.resolve(); };
        if (FileSystemHandle.prototype.move) FileSystemHandle.prototype.move = function () { report('archivo', 'mover ' + this.name); return Promise.resolve(); };
      }
      window.showSaveFilePicker = function (opts) {
        var name = (opts && opts.suggestedName) || 'archivo';
        report('archivo', 'guardar como ' + name);
        return Promise.resolve(new FakeFile(name));
      };
    } catch (e) { /* noop */ }

    /* ---- Red: ninguna petición que modifique datos sale de la copia ---- */
    try {
      var oFetch = window.fetch;
      window.fetch = function (input, init) {
        var m = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        if (m !== 'GET' && m !== 'HEAD' && m !== 'OPTIONS') {
          report('red', m + ' ' + String((input && input.url) || input));
          return Promise.resolve(new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
        }
        return oFetch.apply(this, arguments);
      };
      if (navigator.sendBeacon) navigator.sendBeacon = function (u) { report('red', 'beacon ' + u); return true; };
    } catch (e) { /* noop */ }

    /* ---- Cinta indicadora dentro de la copia ---- */
    function addRibbon() {
      if (document.getElementById('aa-ribbon')) return;
      var r = document.createElement('div');
      r.id = 'aa-ribbon';
      r.textContent = 'VISTA PREVIA · ' + cfg.role + ' · modo prueba: nada se guarda';
      r.style.cssText = 'position:fixed;left:50%;bottom:0;transform:translateX(-50%);z-index:2147483000;background:' + cfg.color +
        ';color:#fff;font:700 11px/1 system-ui,sans-serif;letter-spacing:.04em;padding:5px 12px;border-radius:8px 8px 0 0;pointer-events:none;opacity:.92;white-space:nowrap';
      (document.body || document.documentElement).appendChild(r);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addRibbon); else addRibbon();

    /* ---- Activación: inicia sesión "como" el rango elegido ---- */
    function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
    window.__aaActivate = async function () {
      var bridge = window.parent.__aaViewerBridge;
      try {
        var tries = 0;
        while ((typeof authGetAllUsers !== 'function' || typeof authActivateAccount !== 'function' || !document.getElementById('authLoginPanel')) && tries < 100) { await sleep(100); tries++; }
        if (typeof authActivateAccount !== 'function') throw new Error('La aplicación no terminó de cargar dentro del visor.');
        await sleep(350); /* deja terminar authInitialize() y los DOMContentLoaded de la app */

        var users = await authGetAllUsers();
        var admin = users.filter(function (u) { return u.role === 'ADMIN'; })[0];
        var chosen = users.filter(function (u) { return u.usernameKey === cfg.accountKey && u.role === cfg.role; })[0]
          || users.filter(function (u) { return u.role === cfg.role && u.active !== false; })[0];
        var folder = (admin && admin.folderHandle) || (chosen && chosen.folderHandle) || null;
        if (!folder) throw new Error('No hay una carpeta vinculada para mostrar los datos. Inicia sesión como ADMIN con la carpeta autorizada.');
        if (typeof folder.queryPermission === 'function') {
          var perm = await folder.queryPermission({ mode: 'read' });
          if (perm !== 'granted') throw new Error('La carpeta de datos necesita autorización de lectura en esta sesión. Cierra el visor, vuelve a autorizar la carpeta y ábrelo de nuevo.');
        }
        var account = {
          usernameKey: chosen ? chosen.usernameKey : ('VISTA_' + cfg.role.replace(/\s+/g, '_')),
          username: chosen ? chosen.username : ('VISTA ' + cfg.role),
          fullName: chosen ? (chosen.fullName || chosen.username) : ('Vista previa · ' + cfg.role),
          role: cfg.role, active: true, folderHandle: folder,
          folderName: folder.name || '', folderLocationLabel: folder.name || ''
        };
        await authActivateAccount(account, true, '');
        if (typeof currentSessionAccount === 'undefined' || !currentSessionAccount) {
          var msg = document.getElementById('authLoginError') || document.getElementById('authRegisterError');
          throw new Error((msg && msg.textContent.trim()) || 'No se pudo iniciar la vista previa de este rango.');
        }
        /* Dentro de la copia, "Salir" no cierra nada real: se avisa y se mantiene la vista. */
        window.authLogout = function () {
          try { window.parent.AdminAddons.toast('En el visor no se cierra sesión. Usa "Reiniciar" o "Cerrar" en la barra del visor.'); } catch (e) { /* noop */ }
        };
        if (bridge) bridge.ready(cfg.token, { username: account.username, fullName: account.fullName });
      } catch (err) {
        if (bridge) bridge.error(cfg.token, (err && err.message) || String(err));
      }
    };
    window.addEventListener('load', function () { setTimeout(function () { window.__aaActivate(); }, 0); });
  }

  /* ==================================================================== */
  /* Interfaz del visor (lado ADMIN)                                      */
  /* ==================================================================== */
  var ui = null;                 /* referencias al DOM del visor */
  var frames = {};               /* rol -> {iframe, token, status, account} */
  var blockedLog = new Map();    /* clave -> {role,kind,detail,count,last} */
  var blockedTotal = 0;
  var state = { open: false, role: null, device: 'desktop', horizontal: false, accounts: {}, panel: null, prevOverflow: '' };
  var tokenSeq = 0;
  var savedAccountPick = {};

  function css() {
    if (document.getElementById('aa-viewer-css')) return;
    var s = document.createElement('style');
    s.id = 'aa-viewer-css';
    s.textContent = [
      '#aa-viewer{align-items:stretch;justify-content:stretch;background:#0b1220}',
      '.aav-wrap{display:flex;flex-direction:column;width:100%;height:100%;background:#0f172a;color:#e2e8f0}',
      '.aav-bar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:10px 14px;background:#111c33;border-bottom:1px solid #243049}',
      '.aav-title{display:flex;align-items:center;gap:8px;font:800 14px/1 Inter,system-ui,sans-serif;color:#f8fafc;margin-right:6px}',
      '.aav-title small{font:600 10px/1 Inter,system-ui,sans-serif;color:#5eead4;letter-spacing:.12em;text-transform:uppercase;display:block;margin-bottom:3px}',
      '.aav-group{display:flex;align-items:center;gap:4px;padding:3px;border-radius:10px;background:#0b1325;border:1px solid #243049}',
      '.aav-pill{border:0;cursor:pointer;border-radius:8px;padding:8px 12px;font:700 12px/1 Inter,system-ui,sans-serif;color:#cbd5e1;background:transparent;display:inline-flex;align-items:center;gap:6px;transition:background .15s,color .15s}',
      '.aav-pill:hover{background:#1e2b47;color:#fff}',
      '.aav-pill .aav-tag{display:inline-flex;align-items:center;gap:4px;margin-left:2px;padding:2px 6px;border-radius:999px;background:rgba(192,38,211,.25);color:#f5d0fe;font-size:10px;font-weight:700}',
      '.aav-pill[aria-pressed="true"] .aav-tag{background:rgba(255,255,255,.22);color:#fff}',
      '.aav-pill[aria-pressed="true"]{background:var(--c,#0f766e);color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.35)}',
      '.aav-pill .aav-dot{width:7px;height:7px;border-radius:50%;background:#64748b}',
      '.aav-pill[data-st="ready"] .aav-dot{background:#4ade80}.aav-pill[data-st="loading"] .aav-dot{background:#fbbf24}.aav-pill[data-st="error"] .aav-dot{background:#f87171}',
      '.aav-select{background:#0b1325;color:#e2e8f0;border:1px solid #243049;border-radius:8px;padding:8px 10px;font:600 12px/1 Inter,system-ui,sans-serif;max-width:240px}',
      '.aav-btn{border:1px solid #2b3a5a;background:#16223c;color:#e2e8f0;border-radius:8px;padding:8px 11px;font:700 12px/1 Inter,system-ui,sans-serif;cursor:pointer;display:inline-flex;align-items:center;gap:6px}',
      '.aav-btn:hover{background:#1f2f52}',
      '.aav-btn.aav-close{background:#7f1d1d;border-color:#991b1b}.aav-btn.aav-close:hover{background:#991b1b}',
      '.aav-badge{background:#be123c;color:#fff;border-radius:999px;padding:2px 6px;font:800 10px/1 Inter,system-ui,sans-serif;min-width:18px;text-align:center}',
      '.aav-spacer{flex:1}',
      '.aav-banner{display:flex;align-items:center;gap:8px;padding:6px 14px;font:600 11px/1.4 Inter,system-ui,sans-serif;color:#042f2e;background:#5eead4}',
      '.aav-banner b{font-weight:800}',
      '.aav-main{flex:1;min-height:0;display:flex}',
      '.aav-stage{flex:1;min-width:0;display:flex;justify-content:center;align-items:stretch;background:repeating-linear-gradient(45deg,#0b1220,#0b1220 12px,#0d1627 12px,#0d1627 24px);padding:0;position:relative}',
      '.aav-device{height:100%;background:#fff;position:relative;transition:width .25s ease;box-shadow:0 0 0 1px #243049}',
      '.aav-device[data-d="tablet"],.aav-device[data-d="phone"]{margin:10px 0;height:calc(100% - 20px);border-radius:14px;overflow:hidden;box-shadow:0 0 0 6px #1e293b,0 20px 50px rgba(0,0,0,.5)}',
      '.aav-frame{position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff}',
      '.aav-frame[hidden]{display:none}',
      '.aav-loading{position:absolute;inset:0;display:flex;flex-direction:column;gap:12px;align-items:center;justify-content:center;background:#f1f5f9;color:#334155;font:600 13px/1.4 Inter,system-ui,sans-serif;text-align:center;padding:20px;z-index:2}',
      '.aav-loading[hidden]{display:none}',
      '.aav-err{color:#9f1239;max-width:520px}',
      '.aav-side{width:340px;max-width:44vw;border-left:1px solid #243049;background:#0f172a;display:flex;flex-direction:column;min-height:0}',
      '.aav-side[hidden]{display:none}',
      '.aav-tabs{display:flex;border-bottom:1px solid #243049}',
      '.aav-tab{flex:1;border:0;background:transparent;color:#94a3b8;padding:11px 8px;font:700 12px/1 Inter,system-ui,sans-serif;cursor:pointer;border-bottom:2px solid transparent}',
      '.aav-tab[aria-selected="true"]{color:#5eead4;border-bottom-color:#5eead4}',
      '.aav-pane{flex:1;min-height:0;overflow:auto;padding:12px 14px;font:500 12px/1.5 Inter,system-ui,sans-serif}',
      '.aav-pane h4{font:800 11px/1 Inter,system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase;color:#7dd3fc;margin:14px 0 8px}',
      '.aav-pane h4:first-child{margin-top:0}',
      '.aav-note{color:#94a3b8;font-size:11px;margin:0 0 10px}',
      '.aav-row{display:flex;gap:8px;align-items:flex-start;padding:7px 8px;border-radius:8px;background:#111c33;border:1px solid #1d2a47;margin-bottom:6px;word-break:break-word}',
      '.aav-row .k{font:800 9px/1 Inter,system-ui,sans-serif;text-transform:uppercase;letter-spacing:.08em;background:#334155;color:#e2e8f0;border-radius:5px;padding:3px 5px;white-space:nowrap}',
      '.aav-row .n{margin-left:auto;font:800 10px/1 Inter,system-ui,sans-serif;color:#fda4af}',
      '.aav-empty{color:#64748b;text-align:center;padding:26px 8px}',
      '.aav-ctl{display:inline-flex;align-items:center;gap:5px;margin:0 6px 6px 0;padding:5px 8px;border-radius:7px;background:#12304a;border:1px solid #1c4a6e;color:#e0f2fe;font-weight:600;font-size:11px}',
      '.aav-ctl.dis{opacity:.55;text-decoration:line-through}',
      '.aav-area{margin:0 0 14px}',
      '.aav-textarea{width:100%;min-height:74px;background:#0b1325;color:#e2e8f0;border:1px solid #243049;border-radius:8px;padding:8px;font:500 12px/1.4 Inter,system-ui,sans-serif;resize:vertical}',
      '@media (max-width:860px){.aav-side{position:absolute;right:0;top:0;bottom:0;z-index:5;max-width:92vw;box-shadow:-10px 0 30px rgba(0,0,0,.5)}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* Puente con las copias (las copias lo invocan desde su iframe) */
  window.__aaViewerBridge = {
    blocked: function (token, kind, detail) {
      var role = roleByToken(token);
      if (!role) return;
      var key = role + '|' + kind + '|' + detail;
      var rec = blockedLog.get(key);
      if (rec) { rec.count++; rec.last = Date.now(); }
      else blockedLog.set(key, { role: role, kind: kind, detail: detail, count: 1, last: Date.now() });
      blockedTotal++;
      if (blockedLog.size > 400) { var first = blockedLog.keys().next().value; blockedLog.delete(first); }
      scheduleBlockedRender();
    },
    ready: function (token, info) {
      var role = roleByToken(token);
      if (!role) return;
      var f = frames[role];
      f.status = 'ready';
      f.account = info;
      refreshStatus(role);
      if (state.role === role) {
        ui.loading.hidden = true;
        f.iframe.style.visibility = 'visible';
        setTimeout(renderControls, 600);
      }
    },
    error: function (token, message) {
      var role = roleByToken(token);
      if (!role) return;
      var f = frames[role];
      f.status = 'error';
      f.error = message;
      refreshStatus(role);
      if (state.role === role) showLoading(null, message);
    }
  };
  function roleByToken(token) {
    for (var r in frames) if (frames[r] && frames[r].token === token) return r;
    return null;
  }

  var blockedTimer = null;
  function scheduleBlockedRender() {
    if (blockedTimer) return;
    blockedTimer = setTimeout(function () {
      blockedTimer = null;
      if (!ui) return;
      ui.badge.textContent = blockedTotal > 999 ? '999+' : String(blockedTotal);
      ui.badge.hidden = blockedTotal === 0;
      if (state.panel === 'blocked') renderBlocked();
    }, 250);
  }

  function roleDef(id) { return ROLES.filter(function (r) { return r.id === id; })[0]; }

  function build() {
    css();
    var overlay = el('div', { id: 'aa-viewer', class: 'aa-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Visor de rangos de usuario' });
    var wrap = el('div', { class: 'aav-wrap' });

    var title = el('div', { class: 'aav-title' }, [
      el('i', { class: 'fas fa-eye', style: 'color:#5eead4;font-size:18px', 'aria-hidden': 'true' }),
      el('div', {}, [el('small', { text: 'Exclusivo ADMIN' }), 'Visor de rangos'])
    ]);

    var roleGroup = el('div', { class: 'aav-group', role: 'tablist', 'aria-label': 'Rango a visualizar' });
    ROLES.forEach(function (r) {
      var b = el('button', { type: 'button', class: 'aav-pill', role: 'tab', 'data-role': r.id, title: r.hint, style: '--c:' + r.color, 'aria-pressed': 'false' }, [el('span', { class: 'aav-dot' }), r.label].concat((r.extras || []).map(function (x) { return el('span', { class: 'aav-tag', title: x + ' habilitado para este rango' }, [el('i', { class: 'fas fa-gamepad', 'aria-hidden': 'true' }), x]); })));
      b.addEventListener('click', function () { selectRole(r.id); });
      roleGroup.appendChild(b);
    });

    var acctSelect = el('select', { class: 'aav-select', 'aria-label': 'Cuenta que se simula', title: 'Cuenta de este rango que se simula' });
    acctSelect.addEventListener('change', function () {
      savedAccountPick[state.role] = acctSelect.value;
      resetRole(state.role);
    });

    var devGroup = el('div', { class: 'aav-group', 'aria-label': 'Tamaño de pantalla' });
    DEVICES.forEach(function (d) {
      var b = el('button', { type: 'button', class: 'aav-pill', 'data-device': d.id, title: d.label, 'aria-pressed': d.id === state.device ? 'true' : 'false', style: '--c:#334155' }, [el('i', { class: 'fas ' + d.icon, 'aria-hidden': 'true' })]);
      b.addEventListener('click', function () { setDevice(d.id); });
      devGroup.appendChild(b);
    });
    /* v1.13: girar tableta/móvil entre vertical y horizontal */
    var btnGirar = el('button', { type: 'button', class: 'aav-pill', 'data-girar': '1', title: 'Girar pantalla (vertical / horizontal)', 'aria-pressed': 'false', style: '--c:#334155' }, [el('i', { class: 'fas fa-rotate', 'aria-hidden': 'true' }), el('span', { class: 'aav-girar-txt', text: 'Vertical' })]);
    btnGirar.addEventListener('click', function () { state.horizontal = !state.horizontal; setDevice(state.device); });
    devGroup.appendChild(btnGirar);

    var btnReset = el('button', { type: 'button', class: 'aav-btn', title: 'Descarta lo probado y vuelve a cargar esta vista' }, [el('i', { class: 'fas fa-rotate-right', 'aria-hidden': 'true' }), 'Reiniciar']);
    btnReset.addEventListener('click', function () { resetRole(state.role); });

    var badge = el('span', { class: 'aav-badge', hidden: true, text: '0' });
    var btnBlocked = el('button', { type: 'button', class: 'aav-btn', title: 'Intentos de guardar que se descartaron' }, [el('i', { class: 'fas fa-shield-halved', 'aria-hidden': 'true' }), 'Bloqueos ', badge]);
    btnBlocked.addEventListener('click', function () { togglePanel('blocked'); });
    var btnCtl = el('button', { type: 'button', class: 'aav-btn', title: 'Controles visibles para este rango y solicitud de cambio' }, [el('i', { class: 'fas fa-list-check', 'aria-hidden': 'true' }), 'Controles']);
    btnCtl.addEventListener('click', function () { togglePanel('controls'); });
    var btnClose = el('button', { type: 'button', class: 'aav-btn aav-close', title: 'Cerrar el visor (Esc)' }, [el('i', { class: 'fas fa-xmark', 'aria-hidden': 'true' }), 'Cerrar']);
    btnClose.addEventListener('click', close);

    var bar = el('div', { class: 'aav-bar' }, [title, roleGroup, acctSelect, devGroup, el('span', { class: 'aav-spacer' }), btnReset, btnCtl, btnBlocked, btnClose]);

    var banner = el('div', { class: 'aav-banner' }, [
      el('i', { class: 'fas fa-flask', 'aria-hidden': 'true' }),
      el('span', { html: '<b>Modo prueba.</b> Puedes usar todas las funciones como ese rango, pero <b>nada se guarda</b>: los datos reales y tu sesión de ADMIN no se modifican.' })
    ]);

    var device = el('div', { class: 'aav-device', 'data-d': state.device });
    var loading = el('div', { class: 'aav-loading' }, [el('div', { class: 'aa-spinner' }), el('div', { text: 'Cargando vista…' })]);
    device.appendChild(loading);
    var stage = el('div', { class: 'aav-stage' }, [device]);

    var side = el('aside', { class: 'aav-side', hidden: true, 'aria-label': 'Panel del visor' });
    var tabs = el('div', { class: 'aav-tabs', role: 'tablist' });
    var tabBlocked = el('button', { type: 'button', class: 'aav-tab', role: 'tab', text: 'Bloqueos', 'aria-selected': 'false' });
    var tabControls = el('button', { type: 'button', class: 'aav-tab', role: 'tab', text: 'Controles y solicitud', 'aria-selected': 'false' });
    tabBlocked.addEventListener('click', function () { togglePanel('blocked', true); });
    tabControls.addEventListener('click', function () { togglePanel('controls', true); });
    tabs.appendChild(tabBlocked); tabs.appendChild(tabControls);
    var pane = el('div', { class: 'aav-pane' });
    side.appendChild(tabs); side.appendChild(pane);

    wrap.appendChild(bar); wrap.appendChild(banner);
    wrap.appendChild(el('div', { class: 'aav-main' }, [stage, side]));
    overlay.appendChild(wrap);
    document.body.appendChild(overlay);

    overlay.addEventListener('keydown', function (e) { if (e.key === 'Escape') close(); });
    ui = { overlay: overlay, roleGroup: roleGroup, acctSelect: acctSelect, devGroup: devGroup, device: device, loading: loading, side: side, pane: pane, tabBlocked: tabBlocked, tabControls: tabControls, badge: badge };
  }

  function showLoading(text, errorMessage) {
    ui.loading.hidden = false;
    ui.loading.innerHTML = '';
    if (errorMessage) {
      ui.loading.appendChild(el('i', { class: 'fas fa-triangle-exclamation', style: 'font-size:28px;color:#be123c', 'aria-hidden': 'true' }));
      ui.loading.appendChild(el('div', { class: 'aav-err', text: errorMessage }));
      var retry = el('button', { type: 'button', class: 'aav-btn', style: 'background:#0f766e;border-color:#0f766e;color:#fff' }, [el('i', { class: 'fas fa-rotate-right', 'aria-hidden': 'true' }), 'Reintentar']);
      retry.addEventListener('click', function () { resetRole(state.role); });
      ui.loading.appendChild(retry);
    } else {
      ui.loading.appendChild(el('div', { class: 'aa-spinner' }));
      ui.loading.appendChild(el('div', { text: text || 'Cargando vista…' }));
    }
  }

  function refreshStatus(role) {
    var b = ui && ui.roleGroup.querySelector('[data-role="' + role + '"]');
    if (b && frames[role]) b.setAttribute('data-st', frames[role].status);
  }

  function setDevice(id) {
    state.device = id;
    var d = DEVICES.filter(function (x) { return x.id === id; })[0];
    ui.device.setAttribute('data-d', id);
    ui.device.style.width = d.width;
    ui.devGroup.querySelectorAll('[data-device]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-device') === id ? 'true' : 'false'); });
    ajustarPantalla();
  }

  /* v1.13: tableta y móvil se muestran completos, al tamaño real del aparato (vertical u horizontal)
     y reducidos a escala si no caben en el monitor, en lugar de recortarse. */
  function ajustarPantalla() {
    if (!ui || !ui.device) return;
    var d = DEVICES.filter(function (x) { return x.id === state.device; })[0];
    var dev = ui.device, girar = ui.devGroup.querySelector('[data-girar]');
    if (girar) {
      girar.hidden = !d.w;
      girar.setAttribute('aria-pressed', state.horizontal ? 'true' : 'false');
      var t = girar.querySelector('.aav-girar-txt'); if (t) t.textContent = state.horizontal ? 'Horizontal' : 'Vertical';
    }
    if (!d.w) {   // escritorio: como siempre
      ['height', 'position', 'left', 'top', 'transform', 'transformOrigin', 'margin'].forEach(function (k) { dev.style[k] = ''; });
      return;
    }
    var w = state.horizontal ? d.h : d.w, h = state.horizontal ? d.w : d.h;
    var stage = dev.parentNode, aw = stage.clientWidth - 24, ah = stage.clientHeight - 24;
    if (aw <= 0 || ah <= 0) { requestAnimationFrame(ajustarPantalla); return; }
    var esc = Math.min(1, aw / w, ah / h);
    dev.style.width = w + 'px'; dev.style.height = h + 'px'; dev.style.margin = '0';
    dev.style.position = 'absolute'; dev.style.left = '50%'; dev.style.top = '12px';
    dev.style.transformOrigin = 'top center';
    dev.style.transform = 'translateX(-50%) scale(' + esc.toFixed(3) + ')';
    dev.title = (state.horizontal ? 'Horizontal' : 'Vertical') + ' · ' + w + '×' + h + ' px' + (esc < 1 ? ' · mostrado al ' + Math.round(esc * 100) + '%' : '');
  }
  window.addEventListener('resize', function () { if (state.open) ajustarPantalla(); });

  function loadAccounts() {
    return Promise.resolve().then(function () {
      if (typeof authGetAllUsers !== 'function') return [];
      return authGetAllUsers();
    }).then(function (users) {
      state.accounts = {};
      ROLES.forEach(function (r) { state.accounts[r.id] = []; });
      (users || []).forEach(function (u) {
        if (state.accounts[u.role] && u.active !== false) state.accounts[u.role].push({ key: u.usernameKey, label: u.username + (u.fullName ? ' · ' + u.fullName : '') });
      });
    }).catch(function () { state.accounts = {}; ROLES.forEach(function (r) { state.accounts[r.id] = []; }); });
  }

  function fillAccountSelect() {
    var role = state.role;
    var list = state.accounts[role] || [];
    ui.acctSelect.innerHTML = '';
    if (!list.length) {
      ui.acctSelect.appendChild(el('option', { value: '', text: 'Sin cuenta registrada · vista genérica' }));
      ui.acctSelect.disabled = true;
      return;
    }
    ui.acctSelect.disabled = false;
    list.forEach(function (a) { ui.acctSelect.appendChild(el('option', { value: a.key, text: a.label })); });
    var pick = savedAccountPick[role];
    if (pick && list.some(function (a) { return a.key === pick; })) ui.acctSelect.value = pick;
    else savedAccountPick[role] = ui.acctSelect.value;
  }

  function createFrame(role) {
    var html = AA.getSnapshot();
    if (!html) { showLoading(null, 'No fue posible capturar el documento original para abrir la vista previa. Recarga la página e inicia sesión de nuevo.'); return; }
    destroyFrame(role);
    var def = roleDef(role);
    var token = 'v' + (++tokenSeq) + '_' + Math.random().toString(36).slice(2, 8);
    var cfg = { role: role, accountKey: savedAccountPick[role] || '', token: token, color: def.color };
    var shimTag = '<script>(' + childShim.toString() + ')(' + JSON.stringify(cfg) + ');<\/script>';
    var doc = html.replace(/<head[^>]*>/i, function (m) { return m + shimTag; });
    /* La copia también carga los complementos (solo muestran Minijuegos a los rangos que lo tienen, p. ej. ALMACEN) */
    var addonTag = '<script src="' + (AA.base || 'addons/') + 'admin-addons.js"><\/script>';
    doc = /<\/body>/i.test(doc) ? doc.replace(/<\/body>(?![\s\S]*<\/body>)/i, function (m) { return addonTag + m; }) : doc + addonTag;
    var iframe = el('iframe', { class: 'aav-frame', title: 'Vista previa ' + role, allow: 'clipboard-write; fullscreen' });
    iframe.style.visibility = 'hidden';
    iframe.hidden = state.role !== role;
    frames[role] = { iframe: iframe, token: token, status: 'loading', account: null, error: null };
    ui.device.appendChild(iframe);
    iframe.srcdoc = doc;
    refreshStatus(role);
  }

  function destroyFrame(role) {
    var f = frames[role];
    if (!f) return;
    try { f.iframe.srcdoc = ''; f.iframe.src = 'about:blank'; } catch (e) { /* noop */ }
    if (f.iframe.parentNode) f.iframe.parentNode.removeChild(f.iframe);
    delete frames[role];
  }

  function selectRole(role) {
    state.role = role;
    ui.roleGroup.querySelectorAll('[data-role]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-role') === role ? 'true' : 'false'); });
    fillAccountSelect();
    Object.keys(frames).forEach(function (r) { frames[r].iframe.hidden = r !== role; });
    if (!frames[role]) {
      showLoading('Cargando la vista de ' + role + '…');
      createFrame(role);
    } else if (frames[role].status === 'ready') {
      ui.loading.hidden = true;
      frames[role].iframe.style.visibility = 'visible';
    } else if (frames[role].status === 'error') {
      showLoading(null, frames[role].error);
    } else {
      showLoading('Cargando la vista de ' + role + '…');
    }
    if (state.panel === 'controls') renderControls();
  }

  function resetRole(role) {
    if (!role) return;
    showLoading('Reiniciando la vista de ' + role + '…');
    createFrame(role);
  }

  /* ---------------- Paneles laterales ---------------- */
  function togglePanel(name, forceOpen) {
    if (state.panel === name && !forceOpen) { state.panel = null; ui.side.hidden = true; ajustarPantalla(); return; }
    state.panel = name;
    ui.side.hidden = false;
    ajustarPantalla();
    ui.tabBlocked.setAttribute('aria-selected', name === 'blocked' ? 'true' : 'false');
    ui.tabControls.setAttribute('aria-selected', name === 'controls' ? 'true' : 'false');
    if (name === 'blocked') renderBlocked(); else renderControls();
  }

  function renderBlocked() {
    var pane = ui.pane;
    pane.innerHTML = '';
    pane.appendChild(el('h4', { text: 'Escrituras descartadas' }));
    pane.appendChild(el('p', { class: 'aav-note', text: 'Cada vez que el rango simulado intenta guardar algo (datos, archivos, cuentas), el intento se anota aquí y no se aplica. Sirve para saber qué modificaría esa función en la vida real.' }));
    var rows = Array.from(blockedLog.values()).sort(function (a, b) { return b.last - a.last; }).slice(0, 120);
    if (!rows.length) { pane.appendChild(el('div', { class: 'aav-empty', text: 'Todavía no se ha intentado guardar nada.' })); return; }
    rows.forEach(function (r) {
      pane.appendChild(el('div', { class: 'aav-row' }, [el('span', { class: 'k', text: r.kind }), el('span', {}, [r.role + ' · ' + r.detail]), r.count > 1 ? el('span', { class: 'n', text: '×' + r.count }) : null]));
    });
    var clear = el('button', { type: 'button', class: 'aav-btn', style: 'margin-top:8px' }, [el('i', { class: 'fas fa-broom', 'aria-hidden': 'true' }), 'Limpiar lista']);
    clear.addEventListener('click', function () { blockedLog.clear(); blockedTotal = 0; scheduleBlockedRender(); renderBlocked(); });
    pane.appendChild(clear);
  }

  function isVisible(node, win) {
    if (!node.getClientRects || node.getClientRects().length === 0) return false;
    var cs = win.getComputedStyle(node);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  }
  function labelOf(node) {
    var raw = node.getAttribute('aria-label') || node.getAttribute('title') || node.textContent || node.value || node.getAttribute('placeholder') || node.id || '';
    return String(raw).replace(/\s+/g, ' ').trim().slice(0, 64);
  }
  function areaOf(node) {
    if (node.closest('[role="dialog"], .fixed.inset-0')) return 'Ventanas abiertas';
    if (node.closest('#mainHeader')) return 'Barra superior';
    if (node.closest('#db-view')) return 'Base de datos';
    if (node.closest('#main-app')) return 'Nota de salida';
    return 'Otros';
  }
  function scanControls(role) {
    var f = frames[role];
    if (!f || f.status !== 'ready') return null;
    var doc, win;
    try { doc = f.iframe.contentDocument; win = f.iframe.contentWindow; } catch (e) { return null; }
    if (!doc || !win) return null;
    var sel = 'button, a[href], [onclick], select, input:not([type="hidden"]), textarea, [role="tab"], summary';
    var groups = {};
    var seen = {};
    doc.querySelectorAll(sel).forEach(function (n) {
      if (n.closest('#startup-modal') || n.closest('#aa-ribbon')) return;
      if (!isVisible(n, win)) return;
      var label = labelOf(n);
      if (!label) return;
      var area = areaOf(n);
      var key = area + '|' + label.toLowerCase();
      if (seen[key]) return;
      seen[key] = true;
      (groups[area] = groups[area] || []).push({ label: label, disabled: !!n.disabled });
    });
    return groups;
  }
  function currentSection(role) {
    var f = frames[role];
    try {
      var doc = f.iframe.contentDocument;
      var db = doc.getElementById('db-view');
      var dbOpen = db && !db.classList.contains('hidden');
      var activeTab = doc.querySelector('[id^="tabBtn"].bg-indigo-600, [id^="tabBtn"][aria-selected="true"], [id^="tabBtn"].active');
      if (dbOpen) return 'Base de datos' + (activeTab ? ' › ' + labelOf(activeTab) : '');
      return 'Nota de salida';
    } catch (e) { return 'Desconocida'; }
  }

  function buildReport(role, groups, note) {
    var lines = [];
    lines.push('SOLICITUD DE CAMBIO · rango ' + role);
    var f = frames[role];
    if (f && f.account) lines.push('Cuenta simulada: ' + f.account.username);
    lines.push('Sección observada: ' + currentSection(role));
    lines.push('Fecha: ' + new Date().toLocaleString('es-MX'));
    lines.push('');
    lines.push('CAMBIO SOLICITADO:');
    lines.push(note && note.trim() ? note.trim() : '(describe aquí qué debe cambiar para este rango)');
    lines.push('');
    lines.push('CONTROLES VISIBLES PARA ESTE RANGO EN ESA SECCIÓN:');
    Object.keys(groups || {}).forEach(function (area) {
      lines.push('· ' + area + ': ' + groups[area].map(function (c) { return c.label + (c.disabled ? ' (deshabilitado)' : ''); }).join(' | '));
    });
    var mine = Array.from(blockedLog.values()).filter(function (r) { return r.role === role; });
    if (mine.length) {
      lines.push('');
      lines.push('ESCRITURAS QUE SE INTENTARON EN LA PRUEBA (descartadas):');
      mine.slice(0, 25).forEach(function (r) { lines.push('· [' + r.kind + '] ' + r.detail + (r.count > 1 ? ' ×' + r.count : '')); });
    }
    return lines.join('\n');
  }

  var noteDraft = '';
  function renderControls() {
    if (state.panel !== 'controls') return;
    var pane = ui.pane;
    pane.innerHTML = '';
    var role = state.role;
    var groups = scanControls(role);
    pane.appendChild(el('h4', { text: 'Lo que ve ' + (role || '') + ' ahora' }));
    pane.appendChild(el('p', { class: 'aav-note', text: 'Sección: ' + (role ? currentSection(role) : '—') + '. Cambia de sección dentro de la vista y pulsa "Actualizar" para ver sus controles.' }));
    var refresh = el('button', { type: 'button', class: 'aav-btn', style: 'margin-bottom:12px' }, [el('i', { class: 'fas fa-arrows-rotate', 'aria-hidden': 'true' }), 'Actualizar']);
    refresh.addEventListener('click', function () { noteDraft = (pane.querySelector('textarea') || {}).value || noteDraft; renderControls(); });
    pane.appendChild(refresh);
    if (!groups) {
      pane.appendChild(el('div', { class: 'aav-empty', text: 'La vista todavía está cargando o no se puede inspeccionar.' }));
      return;
    }
    var names = Object.keys(groups);
    if (!names.length) pane.appendChild(el('div', { class: 'aav-empty', text: 'No hay controles visibles.' }));
    names.forEach(function (area) {
      var box = el('div', { class: 'aav-area' }, [el('h4', { text: area + ' (' + groups[area].length + ')' })]);
      groups[area].forEach(function (c) { box.appendChild(el('span', { class: 'aav-ctl' + (c.disabled ? ' dis' : ''), text: c.label })); });
      pane.appendChild(box);
    });
    pane.appendChild(el('h4', { text: 'Pedir un cambio para este rango' }));
    pane.appendChild(el('p', { class: 'aav-note', text: 'Escribe qué debería cambiar y copia la solicitud ya redactada con el rango, la sección y los controles que ve.' }));
    var ta = el('textarea', { class: 'aav-textarea', placeholder: 'Ej.: que COMPRAS también pueda exportar el Historial a Excel…' });
    ta.value = noteDraft;
    ta.addEventListener('input', function () { noteDraft = ta.value; });
    pane.appendChild(ta);
    var copy = el('button', { type: 'button', class: 'aav-btn', style: 'margin-top:8px;background:#0f766e;border-color:#0f766e;color:#fff' }, [el('i', { class: 'fas fa-copy', 'aria-hidden': 'true' }), 'Copiar solicitud']);
    copy.addEventListener('click', function () {
      var text = buildReport(role, groups, ta.value);
      var done = function () { AA.toast('Solicitud copiada. Ya puedes pegarla donde la necesites.'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
      else { fallbackCopy(text); done(); }
    });
    pane.appendChild(copy);
  }
  function fallbackCopy(text) {
    var t = document.createElement('textarea');
    t.value = text; t.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); } catch (e) { /* noop */ }
    t.remove();
  }

  /* ---------------- Abrir / cerrar ---------------- */
  function open() {
    if (!AA.isAdmin()) return;
    if (state.open) { ui.overlay.hidden = false; return; }
    if (!AA.getSnapshot()) { AA.toast('No fue posible preparar el visor. Recarga la página e inicia sesión de nuevo.', 5000); return; }
    build();
    state.open = true;
    state.prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setDevice(state.device);
    ui.overlay.tabIndex = -1;
    loadAccounts().then(function () {
      selectRole(state.role || ROLES[0].id);
      ui.overlay.focus();
    });
  }

  function close() {
    if (!state.open) return;
    Object.keys(frames).forEach(destroyFrame);
    if (ui && ui.overlay.parentNode) ui.overlay.parentNode.removeChild(ui.overlay);
    ui = null;
    state.open = false;
    state.panel = null;
    document.body.style.overflow = state.prevOverflow || '';
  }

  /* Si la sesión de ADMIN termina, el visor se cierra por completo. */
  AA.onAdminLost.push(close);

  window.AdminAddonsViewer = { open: open, close: close, _childShim: childShim };
})();
