/*
 * Sistema Almacén · v1.12 · Modo app (APK / versión web)
 * ------------------------------------------------------------------
 * El mismo código corre en las 3 PC (lanzador PowerShell: http://127.0.0.1, o archivo
 * directo: file://) y en la app (APK o página publicada: https:// o capacitor://).
 * Este complemento SOLO actúa en modo app; en las PC no cambia nada.
 *   - Únicamente un usuario de rango ADMIN puede iniciar sesión. Con cualquier otro
 *     rango el inicio de sesión no se concreta (no se abre la carpeta ni el sistema).
 *   - Los Minijuegos no se incluyen en la app (el emulador y sus archivos no se publican).
 */
(function () {
  'use strict';

  function esModoApp() {
    try {
      if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) return true;
    } catch (e) { /* noop */ }
    var p = location.protocol;
    if (p === 'capacitor:' || p === 'ionic:') return true;
    if (p === 'https:') return true;           // versión publicada (GitHub Pages)
    return false;                               // http://127.0.0.1 (lanzador) o file:// → PC
  }

  var ACTIVO = esModoApp();
  window.SistemaAlmacenModoApp = { activo: ACTIVO, soloAdmin: true };
  if (!ACTIVO) return;

  document.documentElement.setAttribute('data-modo-app', '1');
  var estilo = document.createElement('style');
  estilo.textContent = '[data-modo-app] #aaGamesButton{display:none !important}';
  document.head.appendChild(estilo);

  var MENSAJE = 'En la app solo puede iniciar sesión un usuario de rango ADMIN. Los demás usuarios deben entrar desde las computadoras del almacén.';

  // authActivateAccount es el único punto donde se abre la sesión: si el rango no es ADMIN no se concreta.
  var activarOriginal = window.authActivateAccount;
  if (typeof activarOriginal === 'function') {
    window.authActivateAccount = async function (account) {
      var rango = String(account && account.role || '').trim().toUpperCase();
      if (rango !== 'ADMIN') {
        try { currentSessionAccount = null; } catch (e) { /* noop */ }
        try { authPendingLoginPassword = ''; authPendingFolderAccount = null; } catch (e) { /* noop */ }
        var visible = document.getElementById('authRegisterPanel');
        var destino = visible && !visible.classList.contains('hidden') ? 'authRegisterError' : 'authLoginError';
        if (typeof authSetMessage === 'function') authSetMessage(destino, MENSAJE);
        else alert(MENSAJE);
        var clave = document.getElementById('authLoginPassword'); if (clave) clave.value = '';
        return;
      }
      return activarOriginal.apply(this, arguments);
    };
  }

  // Si por cualquier otra vía quedara una sesión que no es ADMIN, se cierra.
  setInterval(function () {
    try {
      if (currentSessionAccount && String(currentSessionAccount.role || '').trim().toUpperCase() !== 'ADMIN') {
        currentSessionAccount = null;
        try { salidasDirHandle = null; } catch (e) { /* noop */ }
        alert(MENSAJE);
        location.reload();
      }
    } catch (e) { /* noop */ }
  }, 3000);
})();
