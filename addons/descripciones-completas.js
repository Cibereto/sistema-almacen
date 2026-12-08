/*
 * Sistema Almacén · v1.14 · Descripciones completas en sus casillas
 * ------------------------------------------------------------------
 * Las casillas de "Descripción de producto" eran de una sola línea y cortaban el texto
 * largo. Ahora la casilla crece hacia abajo y muestra la descripción completa en:
 *   - Nota de Salida (también al imprimir),
 *   - Nota de Entrada (ventana de entradas),
 *   - Base de Datos → Catálogo.
 * Mientras se escribe en la casilla se edita igual que antes (con su autocompletado);
 * al salir de ella vuelve a verse completa. No cambia cómo se guardan los datos.
 */
(function () {
  'use strict';
  var SEL = '#itemsTableBody input[id^="desc-"], #entFilas input[data-c="desc"], #db-tbody input.db-desc';
  var COPIAR = ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'color', 'backgroundColor', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderTopStyle', 'borderRightStyle', 'borderBottomStyle', 'borderLeftStyle',
    'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius', 'textAlign'];

  var css = '' +
    '.dc-caja{position:relative;display:block;width:100%}' +
    '.dc-caja>.dc-vista{display:block;box-sizing:border-box;width:100%;white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;cursor:text}' +
    '.dc-caja>.dc-vista.dc-vacia{color:#94a3b8!important}' +
    '.dc-caja>input.dc-input{position:absolute!important;left:0;top:0;width:100%!important;height:100%!important;margin:0!important;box-sizing:border-box}' +
    '.dc-caja:not(.dc-foco)>input.dc-input{opacity:0!important}' +
    '.dc-caja.dc-foco>.dc-vista{visibility:hidden}' +
    '@media print{.dc-caja>input.dc-input{display:none!important}.dc-caja>.dc-vista{visibility:visible!important}.dc-caja>.dc-vista.dc-vacia{visibility:hidden!important}}';

  var protoValor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');

  function pintar(inp) {
    var v = inp.__dcVista; if (!v) return;
    var val = protoValor.get.call(inp);
    v.textContent = val || inp.placeholder || ' ';
    v.classList.toggle('dc-vacia', !val);
  }
  function estilos(inp) {
    var v = inp.__dcVista; if (!v) return;
    var cs = getComputedStyle(inp);
    COPIAR.forEach(function (k) { v.style[k] = cs[k]; });
  }
  function preparar(inp) {
    if (inp.__dcVista || !inp.parentNode) return;
    var caja = document.createElement('span'); caja.className = 'dc-caja';
    var vista = document.createElement('span'); vista.className = 'dc-vista'; vista.setAttribute('aria-hidden', 'true');
    inp.__dcVista = vista;
    estilos(inp);                                   // antes de moverlo, con su tamaño original
    inp.parentNode.insertBefore(caja, inp);
    caja.appendChild(vista); caja.appendChild(inp);  // el mismo <input> (conserva id, eventos y autocompletado)
    inp.classList.add('dc-input');
    // Si otro código cambia el texto (autocompletar, cargar un folio…), la vista se actualiza.
    try {
      Object.defineProperty(inp, 'value', {
        configurable: true,
        get: function () { return protoValor.get.call(this); },
        set: function (x) { protoValor.set.call(this, x); pintar(this); }
      });
    } catch (e) { /* noop */ }
    inp.addEventListener('input', function () { pintar(inp); });
    inp.addEventListener('change', function () { pintar(inp); });
    inp.addEventListener('focus', function () { caja.classList.add('dc-foco'); });
    inp.addEventListener('blur', function () { caja.classList.remove('dc-foco'); pintar(inp); });
    pintar(inp);
  }

  var pendiente = false;
  function revisar() {
    pendiente = false;
    document.querySelectorAll(SEL).forEach(function (inp) {
      if (!inp.__dcVista) preparar(inp);
    });
  }
  function programar() { if (!pendiente) { pendiente = true; requestAnimationFrame(revisar); } }

  function iniciar() {
    if (!document.getElementById('dcEstilos')) {
      var st = document.createElement('style'); st.id = 'dcEstilos'; st.textContent = css; document.head.appendChild(st);
    }
    new MutationObserver(programar).observe(document.body, { childList: true, subtree: true });
    revisar();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
  window.SistemaAlmacenDescripciones = { revisar: revisar };
})();
