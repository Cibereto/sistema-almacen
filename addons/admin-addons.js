/*!
 * Admin Add-ons · arranque
 * ---------------------------------------------------------------------------
 * El HTML original solo recibe UNA línea nueva (la etiqueta <script> que carga
 * este archivo). Nada del código existente fue modificado: todo lo demás vive
 * en la carpeta "addons/" y se carga solo cuando hace falta.
 *
 * Qué hace este archivo:
 *   1. Toma una "foto" del HTML tal como llegó (antes de que arranque la app),
 *      que luego usa el Visor de Rangos para abrir una copia aislada.
 *   2. Según la sesión activa agrega botones a la barra de sesión:
 *        ADMIN   -> "Visor de rangos" y "Minijuegos"
 *        ALMACEN -> solo "Minijuegos"
 *      Los demás rangos no ven nada ni pueden abrirlo desde la consola.
 *   3. Carga bajo demanda los módulos (visor-roles.js, minijuegos.js, …).
 *
 * No usa ni sobrescribe ninguna función de la aplicación original.
 */
(function () {
  'use strict';
  if (window.__ADMIN_ADDONS_LOADED__) return;
  window.__ADMIN_ADDONS_LOADED__ = true;
  /* Dentro de la copia del Visor de rangos (modo prueba) este módulo también corre, pero solo muestra el
     botón Minijuegos de los rangos que lo tienen (ALMACEN); nunca el Visor ni nada de ADMIN, y nada se guarda. */
  var IN_VIEWER = !!window.__ADDON_VIEWER_CHILD__;

  var VERSION = '2.0.0';
  var script = document.currentScript;
  var BASE = (script && script.src) ? script.src.replace(/[^\/?#]*([?#].*)?$/, '') : 'addons/';

  /* ------------------------------------------------------------------ */
  /* 1. Foto del documento antes de que la aplicación arranque           */
  /* ------------------------------------------------------------------ */
  var SNAPSHOT = null;
  if (!IN_VIEWER) try {
    SNAPSHOT = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;
    SNAPSHOT = SNAPSHOT.replace(/<script[^>]*admin-addons\.js[^>]*><\/script>\s*/i, '');
  } catch (e) { SNAPSHOT = null; }

  /* ------------------------------------------------------------------ */
  /* 2. Utilidades compartidas                                           */
  /* ------------------------------------------------------------------ */
  function currentAccount() {
    try { return (typeof currentSessionAccount !== 'undefined') ? currentSessionAccount : null; }
    catch (e) { return null; }
  }
  function roleOf() {
    var a = currentAccount();
    return a ? String(a.role || '').toUpperCase().trim() : '';
  }
  function isAdmin() { return !IN_VIEWER && roleOf() === 'ADMIN'; }
  function canGames() { var r = roleOf(); return r === 'ADMIN' || r === 'ALMACEN'; }
  /* Identificador estable del usuario actual (para separar guardados por cuenta). */
  function userKey() {
    var a = currentAccount();
    var raw = a ? String(a.usernameKey || a.username || '') : '';
    return raw.toLowerCase().replace(/[^a-z0-9_.-]+/g, '_').slice(0, 40) || 'anon';
  }

  var loaded = {};
  function loadScript(rel) {
    if (loaded[rel]) return loaded[rel];
    loaded[rel] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = BASE + rel + '?v=' + VERSION;
      s.charset = 'utf-8';
      s.async = false;
      s.onload = function () { resolve(); };
      s.onerror = function () {
        delete loaded[rel];
        reject(new Error('No se pudo cargar "addons/' + rel + '". Verifica que la carpeta "addons" esté junto al archivo HTML.'));
      };
      document.head.appendChild(s);
    });
    return loaded[rel];
  }
  function loadScripts(list) {
    return list.reduce(function (p, rel) { return p.then(function () { return loadScript(rel); }); }, Promise.resolve());
  }

  var toastTimer = null;
  function toast(message, ms) {
    var t = document.getElementById('aa-toast');
    if (!t) { t = document.createElement('div'); t.id = 'aa-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = message;
    t.classList.add('aa-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('aa-show'); }, ms || 3200);
  }

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k === 'html') n.innerHTML = v;
      else if (k.slice(0, 2) === 'on' && typeof v === 'function') n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    (children || []).forEach(function (c) { if (c != null) n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return n;
  }

  /* Almacén clave-valor propio (IndexedDB con respaldo en localStorage).  */
  /* Usa una base de datos distinta a la de la aplicación original.       */
  var kvDbPromise = null;
  function kvOpen() {
    if (kvDbPromise) return kvDbPromise;
    kvDbPromise = new Promise(function (resolve) {
      try {
        var req = indexedDB.open('AdminAddonsLab', 1);
        req.onupgradeneeded = function () { req.result.createObjectStore('kv'); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
        req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    return kvDbPromise;
  }
  var kv = {
    get: function (key, fallback) {
      return kvOpen().then(function (db) {
        if (!db) return lsGet(key, fallback);
        return new Promise(function (resolve) {
          try {
            var r = db.transaction('kv', 'readonly').objectStore('kv').get(key);
            r.onsuccess = function () { resolve(r.result === undefined ? lsGet(key, fallback) : r.result); };
            r.onerror = function () { resolve(lsGet(key, fallback)); };
          } catch (e) { resolve(lsGet(key, fallback)); }
        });
      });
    },
    set: function (key, value) {
      lsSet(key, value);
      return kvOpen().then(function (db) {
        if (!db) return false;
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction('kv', 'readwrite');
            tx.objectStore('kv').put(value, key);
            tx.oncomplete = function () { resolve(true); };
            tx.onerror = function () { resolve(false); };
            tx.onabort = function () { resolve(false); };
          } catch (e) { resolve(false); }
        });
      });
    },
    del: function (key) {
      try { localStorage.removeItem('aa:' + key); } catch (e) {}
      return kvOpen().then(function (db) {
        if (!db) return false;
        return new Promise(function (resolve) {
          try {
            var tx = db.transaction('kv', 'readwrite');
            tx.objectStore('kv').delete(key);
            tx.oncomplete = function () { resolve(true); };
            tx.onerror = function () { resolve(false); };
          } catch (e) { resolve(false); }
        });
      });
    }
  };
  /* kv con prefijo por usuario. ADMIN conserva lectura de claves antiguas (sin prefijo). */
  var NONE = { none: true };
  function kvUser() {
    var uid = userKey(), legacy = isAdmin();
    var pk = function (k) { return 'u:' + uid + ':' + k; };
    return {
      user: uid,
      get: function (key, fallback) {
        return kv.get(pk(key), NONE).then(function (v) {
          if (v !== NONE) return v;
          return legacy ? kv.get(key, fallback) : fallback;
        });
      },
      set: function (key, value) { return kv.set(pk(key), value); },
      del: function (key) { return kv.del(pk(key)); }
    };
  }
  function lsGet(key, fallback) {
    try { var v = localStorage.getItem('aa:' + key); return v == null ? fallback : JSON.parse(v); }
    catch (e) { return fallback; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem('aa:' + key, JSON.stringify(value)); } catch (e) {}
  }

  /* ------------------------------------------------------------------ */
  /* 3. Estilos comunes (todo con prefijo aa- para no chocar con la app) */
  /* ------------------------------------------------------------------ */
  function injectStyles() {
    if (document.getElementById('aa-styles')) return;
    var css = [
      '.aa-tool-btn{display:inline-flex;align-items:center;gap:6px;border:0;cursor:pointer;border-radius:8px;padding:8px 12px;font:700 12px/1 Inter,system-ui,sans-serif;color:#fff;transition:background .15s,transform .1s}',
      '.aa-tool-btn:active{transform:translateY(1px)}',
      '.aa-tool-viewer{background:#0f766e}.aa-tool-viewer:hover{background:#0d9488}',
      '.aa-tool-games{background:#a21caf}.aa-tool-games:hover{background:#c026d3}',
      '#aa-toast{position:fixed;left:50%;bottom:24px;transform:translate(-50%,20px);background:#0f172a;color:#fff;border:1px solid #334155;padding:10px 16px;border-radius:10px;font:600 13px/1.4 Inter,system-ui,sans-serif;z-index:100000;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;max-width:min(92vw,520px);text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.35)}',
      '#aa-toast.aa-show{opacity:1;transform:translate(-50%,0)}',
      '.aa-overlay{position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,.78);backdrop-filter:blur(3px);font-family:Inter,system-ui,sans-serif;color:#0f172a}',
      '.aa-overlay[hidden]{display:none}',
      '.aa-spinner{width:34px;height:34px;border-radius:50%;border:4px solid #cbd5e1;border-top-color:#0f766e;animation:aa-spin .8s linear infinite}',
      '@keyframes aa-spin{to{transform:rotate(360deg)}}',
      '@media (prefers-reduced-motion:reduce){.aa-spinner{animation-duration:2.4s}}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = 'aa-styles';
    st.textContent = css;
    document.head.appendChild(st);
  }

  /* ------------------------------------------------------------------ */
  /* 4. Botones exclusivos de ADMIN en la barra de sesión                */
  /* ------------------------------------------------------------------ */
  var AA = window.AdminAddons = {
    version: VERSION,
    base: BASE,
    kv: kv,
    kvUser: kvUser,
    userKey: userKey,
    role: roleOf,
    canGames: canGames,
    el: el,
    toast: toast,
    isAdmin: isAdmin,
    currentAccount: currentAccount,
    loadScript: loadScript,
    getSnapshot: function () { return SNAPSHOT; },
    onAdminLost: [],
    onGamesLost: [],
    openViewer: function () {
      if (!isAdmin()) { toast('El visor de rangos es exclusivo de ADMIN.'); return Promise.resolve(); }
      return loadScript('visor-roles.js')
        .then(function () { return window.AdminAddonsViewer.open(); })
        .catch(function (e) { toast(e.message || String(e), 6000); });
    },
    openGames: function () {
      if (!canGames()) { toast('Los minijuegos están disponibles para ADMIN y ALMACEN.'); return Promise.resolve(); }
      return loadScript('minijuegos.js')
        .then(function () { return window.AdminAddonsGames.open(); })
        .catch(function (e) { toast(e.message || String(e), 6000); });
    }
  };

  function syncToolbar() {
    var toolbar = document.getElementById('authSessionToolbar');
    if (!toolbar) return;
    var mode = isAdmin() ? 'admin' : (canGames() ? 'games' : '');
    var existing = toolbar.querySelector('[data-aa-tools]');
    var have = existing ? existing.getAttribute('data-aa-tools') : '';
    if (mode && have === mode) return;
    if (existing) {
      existing.remove();
      if (have === 'admin') AA.onAdminLost.forEach(function (fn) { try { fn(); } catch (e) { /* noop */ } });
      if (!mode) AA.onGamesLost.forEach(function (fn) { try { fn(); } catch (e) { /* noop */ } });
    }
    if (!mode) return;
    injectStyles();
    var kids = [];
    if (mode === 'admin') {
      kids.push(el('button', {
        type: 'button', id: 'aaViewerButton', class: 'aa-tool-btn aa-tool-viewer',
        title: 'Ver la aplicación tal como la ve cada rango (modo prueba, no guarda nada)',
        onclick: function () { AA.openViewer(); }
      }, [el('i', { class: 'fas fa-eye', 'aria-hidden': 'true' }), 'Visor de rangos']));
    }
    kids.push(el('button', {
      type: 'button', id: 'aaGamesButton', class: 'aa-tool-btn aa-tool-games',
      title: 'Minijuegos: dino, pinball, aventura con IA y emulador retro',
      onclick: function () { AA.openGames(); }
    }, [el('i', { class: 'fas fa-gamepad', 'aria-hidden': 'true' }), 'Minijuegos']));
    var wrap = el('span', { 'data-aa-tools': mode, style: 'display:contents' }, kids);
    var logout = null;
    toolbar.querySelectorAll('button').forEach(function (b) {
      if ((b.getAttribute('onclick') || '').indexOf('authLogout') !== -1) logout = b;
    });
    if (logout) toolbar.insertBefore(wrap, logout); else toolbar.appendChild(wrap);
  }

  function start() {
    syncToolbar();
    var toolbar = document.getElementById('authSessionToolbar');
    if (toolbar && window.MutationObserver) {
      new MutationObserver(syncToolbar).observe(toolbar, { attributes: true, childList: true, subtree: true, characterData: true });
    }
    setInterval(syncToolbar, 800);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
