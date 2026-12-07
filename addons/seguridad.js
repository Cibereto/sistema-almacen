/*
 * Sistema Almacén · v1.12 · Contraseña maestra fuera del código
 * ------------------------------------------------------------------
 * El código ya NO contiene la contraseña maestra. Solo guarda una huella protegida
 * (SHA-256 con sal y 20 000 repeticiones) en BASE_DATOS/seguridad.json, dentro de
 * Google Drive. Así el código puede publicarse (app) sin revelar la contraseña.
 *  - claveMaestraValida(texto): verificación síncrona que usan todas las ventanas que
 *    antes comparaban contra la contraseña escrita en el código.
 *  - ADMIN puede cambiar la contraseña maestra (Base de Datos → Historial → "Contraseña maestra").
 *  - Si BASE_DATOS/seguridad.json no existe, un ADMIN con sesión iniciada puede crearlo.
 * Una copia de la huella (nunca la contraseña) se guarda en este navegador para que
 * funcione aunque la carpeta tarde en responder.
 */
(function () {
  'use strict';

  var ARCHIVO = 'seguridad.json';
  var LOCAL = 'SistemaAlmacen_SeguridadHuella_v1';
  var ITER = 20000;
  var datos = null;        // { sal, hash, iteraciones, actualizado, por }
  var origen = 'ninguno';  // 'carpeta' | 'cache' | 'ninguno'

  /* ---------------- SHA-256 síncrono ---------------- */
  var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
  function sha256(bytes) {
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var l = bytes.length, bitLen = l * 8;
    var n = ((l + 9 + 63) >> 6) << 6;
    var m = new Uint8Array(n); m.set(bytes); m[l] = 0x80;
    var dv = new DataView(m.buffer);
    dv.setUint32(n - 4, bitLen >>> 0); dv.setUint32(n - 8, Math.floor(bitLen / 4294967296));
    var w = new Uint32Array(64);
    for (var off = 0; off < n; off += 64) {
      for (var i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (i = 16; i < 64; i++) {
        var a0 = w[i - 15], a1 = w[i - 2];
        var s0 = ((a0 >>> 7) | (a0 << 25)) ^ ((a0 >>> 18) | (a0 << 14)) ^ (a0 >>> 3);
        var s1 = ((a1 >>> 17) | (a1 << 15)) ^ ((a1 >>> 19) | (a1 << 13)) ^ (a1 >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var out = new Uint8Array(32), odv = new DataView(out.buffer);
    for (i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
    return out;
  }
  function hex(b) { var s = ''; for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16); return s; }
  function deHex(h) { var o = new Uint8Array(h.length / 2); for (var i = 0; i < o.length; i++) o[i] = parseInt(h.substr(i * 2, 2), 16); return o; }
  function huella(texto, salHex, iter) {
    var enc = new TextEncoder();
    var sal = deHex(salHex), pw = enc.encode(String(texto));
    var x = new Uint8Array(sal.length + pw.length); x.set(sal); x.set(pw, sal.length);
    var h = sha256(x);
    for (var i = 1; i < (iter || ITER); i++) { var y = new Uint8Array(h.length + sal.length); y.set(h); y.set(sal, h.length); h = sha256(y); }
    return hex(h);
  }
  function igual(a, b) { if (!a || !b || a.length !== b.length) return false; var r = 0; for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

  /* ---------------- Carga desde BASE_DATOS ---------------- */
  function carpetaRaiz() {
    try { if (typeof salidasDirHandle !== 'undefined' && salidasDirHandle) return salidasDirHandle; } catch (e) { /* noop */ }
    try { if (window.SistemaAlmacenEnlace && typeof window.SistemaAlmacenEnlace.raiz === 'function') return window.SistemaAlmacenEnlace.raiz(); } catch (e) { /* noop */ }
    return null;
  }
  function valido(j) { return j && typeof j.hash === 'string' && j.hash.length === 64 && typeof j.sal === 'string' && j.sal.length >= 16; }
  function desdeCache() { try { var j = JSON.parse(localStorage.getItem(LOCAL) || 'null'); if (valido(j)) { datos = j; origen = 'cache'; } } catch (e) { /* noop */ } }
  async function cargar() {
    var r = carpetaRaiz();
    if (!r) return false;
    try {
      var b = await r.getDirectoryHandle('BASE_DATOS', { create: false });
      var h = await b.getFileHandle(ARCHIVO, { create: false });
      var j = JSON.parse(await (await h.getFile()).text());
      if (!valido(j)) throw new Error('seguridad.json no tiene el formato esperado.');
      datos = j; origen = 'carpeta';
      try { localStorage.setItem(LOCAL, JSON.stringify(j)); } catch (e) { /* noop */ }
      return true;
    } catch (e) {
      if (e && e.name === 'NotFoundError') { if (origen !== 'cache') { datos = null; origen = 'ninguno'; } }
      return false;
    }
  }
  async function guardar(nueva) {
    var r = carpetaRaiz();
    if (!r) throw new Error('No hay carpeta enlazada.');
    var arr = new Uint8Array(16); crypto.getRandomValues(arr);
    var sal = hex(arr);
    var j = { schemaVersion: 1, algoritmo: 'sha256-iterado', iteraciones: ITER, sal: sal, hash: huella(nueva, sal, ITER), actualizado: new Date().toISOString(), por: usuario() };
    var b = await r.getDirectoryHandle('BASE_DATOS', { create: true });
    var h = await b.getFileHandle(ARCHIVO, { create: true });
    var w = await h.createWritable(); await w.write(JSON.stringify(j, null, 2)); await w.close();
    datos = j; origen = 'carpeta';
    try { localStorage.setItem(LOCAL, JSON.stringify(j)); } catch (e) { /* noop */ }
  }
  function usuario() { try { return currentSessionAccount ? String(currentSessionAccount.fullName || currentSessionAccount.username || '') : ''; } catch (e) { return ''; } }
  function rol() { try { return currentSessionAccount ? String(currentSessionAccount.role || '').trim().toUpperCase() : ''; } catch (e) { return ''; } }

  /* ---------------- Verificación (síncrona) ---------------- */
  var avisado = 0;
  window.claveMaestraValida = function (texto) {
    if (texto == null || texto === '') return false;
    if (!datos) {
      if (Date.now() - avisado > 3000) {
        avisado = Date.now();
        setTimeout(function () { alert('No se encontró la configuración de seguridad (BASE_DATOS/seguridad.json), por eso no se puede validar la contraseña maestra.\n\nCopia el archivo seguridad.json de la actualización en la carpeta BASE_DATOS, o pide a un ADMIN que la cree desde Base de Datos → Historial → "Contraseña maestra".'); }, 0);
      }
      cargar();
      return false;
    }
    return igual(huella(texto, datos.sal, datos.iteraciones || ITER), datos.hash);
  };

  /* ---------------- Ventana para ADMIN ---------------- */
  async function abrir() {
    if (rol() !== 'ADMIN') { alert('Solo ADMIN puede cambiar la contraseña maestra.'); return; }
    await cargar();
    var existe = !!datos;
    var actual = existe ? prompt('Contraseña maestra ACTUAL:') : '';
    if (actual === null) return;
    if (existe && !window.claveMaestraValida(actual)) { alert('La contraseña maestra actual no es correcta.'); return; }
    var n1 = prompt((existe ? 'NUEVA' : 'Crear') + ' contraseña maestra (mínimo 6 caracteres).\nEs la que se pide para eliminar, autorizar, descuentos de paradores, diseño de nota, etc.:');
    if (n1 === null) return;
    if (String(n1).length < 6) { alert('Debe tener al menos 6 caracteres.'); return; }
    var n2 = prompt('Repite la contraseña maestra:');
    if (n2 !== n1) { alert('No coinciden. No se cambió nada.'); return; }
    try {
      await guardar(n1);
      try { if (typeof window.auditRecord === 'function') window.auditRecord('basedatos', (existe ? 'Cambió' : 'Creó') + ' la contraseña maestra', ''); } catch (e) { /* noop */ }
      alert('Contraseña maestra ' + (existe ? 'cambiada' : 'creada') + '. Las demás computadoras la toman en unos minutos (o al volver a abrir el sistema).');
    } catch (e) { alert('No se pudo guardar: ' + (e.message || e)); }
  }
  function asegurarBoton() {
    var barra = document.getElementById('histSegmentos');
    if (!barra || document.getElementById('segClaveBoton')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.id = 'segClaveBoton';
    b.className = 'flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100';
    b.innerHTML = '<i class="fas fa-key"></i> Contraseña maestra';
    b.onclick = abrir;
    barra.appendChild(b);
  }
  var anterior = window.switchDbSection;
  if (typeof anterior === 'function') window.switchDbSection = function () { var r = anterior.apply(this, arguments); asegurarBoton(); var b = document.getElementById('segClaveBoton'); if (b) b.classList.toggle('hidden', rol() !== 'ADMIN'); return r; };

  desdeCache();
  // Se lee de la carpeta en cuanto está disponible y se refresca cada 5 minutos.
  var intentos = 0;
  var t = setInterval(function () { intentos++; cargar().then(function (ok) { if (ok || intentos > 150) clearInterval(t); }); }, 2000);
  setInterval(cargar, 5 * 60 * 1000);

  window.SistemaAlmacenSeguridad = { cargar: cargar, abrir: abrir, origen: function () { return origen; }, _huella: huella, _sha256hex: function (t) { return hex(sha256(new TextEncoder().encode(t))); } };
})();
