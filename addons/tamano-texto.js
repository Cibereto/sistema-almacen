/*
 * Tamaño del texto en pantalla (solo visualización).
 * Cambia el tamaño únicamente con reglas @media screen: no afecta la impresión, los
 * archivos HTML de SALIDA_DIGITAL, los reportes ni ningún dato. Se recuerda por equipo.
 */
(function () {
  'use strict';
  if (window.__tamanoTextoCargado) return;
  window.__tamanoTextoCargado = true;

  var CLAVE = 'SistemaAlmacen_TamanoTexto_v1';
  var NIVELES = [85, 90, 100, 110, 120, 135, 150];
  var actual = 100;
  try { var g = parseInt(localStorage.getItem(CLAVE) || '100', 10); if (NIVELES.indexOf(g) >= 0) actual = g; } catch (e) { /* noop */ }

  var estilo = document.createElement('style');
  estilo.id = 'tamanoTextoEstilo';
  /* Tailwind usa rem (escala con el tamaño raíz) y algunas clases fijas en px; ambas se escalan. */
  estilo.textContent = '@media screen{' +
    'html.tt-activo{font-size:calc(16px * var(--tt-escala,1))}' +
    'html.tt-activo .text-\\[9px\\]{font-size:calc(9px * var(--tt-escala,1))!important}' +
    'html.tt-activo .text-\\[10px\\]{font-size:calc(10px * var(--tt-escala,1))!important}' +
    'html.tt-activo .text-\\[11px\\]{font-size:calc(11px * var(--tt-escala,1))!important}' +
    '#tamanoTextoControl button{line-height:1}' +
    '}' +
    '@media print{#tamanoTextoControl{display:none!important}}';
  (document.head || document.documentElement).appendChild(estilo);

  function aplicar() {
    var root = document.documentElement;
    root.style.setProperty('--tt-escala', String(actual / 100));
    root.classList.toggle('tt-activo', actual !== 100);
    var etiqueta = document.getElementById('tamanoTextoValor');
    if (etiqueta) etiqueta.textContent = actual + '%';
    var menos = document.getElementById('tamanoTextoMenos');
    var mas = document.getElementById('tamanoTextoMas');
    if (menos) menos.disabled = actual === NIVELES[0];
    if (mas) mas.disabled = actual === NIVELES[NIVELES.length - 1];
  }

  function cambiar(paso) {
    var i = NIVELES.indexOf(actual);
    if (paso === 0) actual = 100;
    else actual = NIVELES[Math.max(0, Math.min(NIVELES.length - 1, i + paso))];
    try { localStorage.setItem(CLAVE, String(actual)); } catch (e) { /* noop */ }
    aplicar();
  }

  function crearControl() {
    if (document.getElementById('tamanoTextoControl')) return;
    var header = document.querySelector('#mainHeader .flex.flex-wrap.items-center.gap-3');
    if (!header) return;
    var grupo = document.createElement('div');
    grupo.id = 'tamanoTextoControl';
    grupo.className = 'no-print flex items-center gap-0.5 bg-slate-800 border border-slate-600 rounded-lg p-1 text-white';
    grupo.setAttribute('role', 'group');
    grupo.setAttribute('aria-label', 'Tamaño del texto en pantalla');
    grupo.title = 'Tamaño del texto en pantalla (no cambia impresiones ni archivos)';
    grupo.innerHTML =
      '<button type="button" id="tamanoTextoMenos" class="px-2 py-1.5 rounded-md hover:bg-slate-700 text-xs font-bold disabled:opacity-40" aria-label="Texto más pequeño">A−</button>' +
      '<button type="button" id="tamanoTextoValor" class="px-1.5 py-1.5 rounded-md hover:bg-slate-700 text-[11px] font-mono min-w-[3.2rem]" title="Volver a 100%">100%</button>' +
      '<button type="button" id="tamanoTextoMas" class="px-2 py-1.5 rounded-md hover:bg-slate-700 text-sm font-bold disabled:opacity-40" aria-label="Texto más grande">A+</button>';
    var indicador = document.getElementById('folderStatusIndicator');
    if (indicador && indicador.parentNode === header) header.insertBefore(grupo, indicador.nextSibling);
    else header.insertBefore(grupo, header.firstChild);
    document.getElementById('tamanoTextoMenos').onclick = function () { cambiar(-1); };
    document.getElementById('tamanoTextoMas').onclick = function () { cambiar(1); };
    document.getElementById('tamanoTextoValor').onclick = function () { cambiar(0); };
    aplicar();
  }

  aplicar();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', crearControl);
  else crearControl();

  window.SistemaAlmacenTamanoTexto = { cambiar: cambiar, actual: function () { return actual; } };
})();
