/*
 * Sistema Almacén · v1.13 · Encabezado compacto en celular (APK y pantallas angostas)
 * ------------------------------------------------------------------
 * En pantallas de hasta 640 px (celular, APK, vista "Móvil" del Visor de rangos) el
 * encabezado fijo ocupaba casi toda la pantalla. Aquí queda en una sola franja:
 *   [Almacén]  [Folio 🔍]  [☰ Menú]
 * y el resto de los botones (incluidos los de ADMIN: Usuarios, Buzón, Actividad, Visor…)
 * se abren en un panel desplegable ordenado en dos columnas.
 * También en el celular girado (horizontal, pantalla de poca altura), como en la APK.
 * En computadora y tableta no cambia nada.
 */
(function () {
  'use strict';
  var BP = 640;
  var CONSULTA = '(max-width:' + BP + 'px), (max-height:520px) and (max-width:1100px)';   // celular vertical u horizontal

  var css = '' +
    '#emMenuBtn{display:none}' +
    '@media ' + CONSULTA + '{' +
      '#mainHeader{padding:6px 46px 6px 8px!important}' +   /* deja libre el botón (i) Acerca del sistema */
      '#btnAboutSystem{top:9px!important}' +
      '#mainHeader>div{flex-wrap:nowrap!important;gap:6px!important;align-items:center!important}' +
      '#mainHeader>div>div:first-child{min-width:0;flex:1 1 auto}' +
      '#mainHeader>div>div:first-child h1{font-size:14px!important;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block!important}' +
      '#mainHeader>div>div:first-child h1 svg{display:inline-block;width:18px;height:18px;vertical-align:-4px;margin-right:4px}' +
      '#mainHeader>div>div:first-child p{display:none}' +
      /* barra de acciones: cerrada solo deja la búsqueda por folio */
      '#mainHeader .em-acciones{flex:0 0 auto;gap:6px!important}' +
      '#mainHeader:not(.em-abierto) .em-acciones>:not(#notaBuscarFolioGroup){display:none!important}' +
      '#notaBuscarFolioGroup{padding:2px!important}' +
      '#notaBuscarFolioInput{width:64px!important;padding:5px 6px!important}' +
      '#notaBuscarFolioGroup>button{font-size:0!important;padding:6px 9px!important;gap:0!important}' +
      '#notaBuscarFolioGroup>button>i{font-size:14px}' +
      '#emMenuBtn{display:inline-flex;position:relative;flex:0 0 auto;align-items:center;justify-content:center;gap:5px;height:36px;padding:0 10px;border-radius:10px;border:1px solid #475569;background:#1e293b;color:#fff;font:800 12px Inter,Arial,sans-serif}' +
      '#emMenuBtn .em-punto{position:absolute;top:-3px;right:-3px;width:10px;height:10px;border-radius:50%;border:2px solid #0f172a;background:#f59e0b}' +
      '#emMenuBtn.em-ok .em-punto{background:#10b981}' +
      /* abierto: panel de dos columnas debajo de la franja */
      '#mainHeader.em-abierto>div{flex-wrap:wrap!important}' +
      '#mainHeader.em-abierto .em-acciones{order:3;flex:1 1 100%;display:grid!important;grid-template-columns:1fr 1fr;gap:6px!important;max-height:calc(100vh - 70px);overflow-y:auto;padding:8px 0 4px;border-top:1px solid #334155;margin-top:2px}' +
      '#mainHeader.em-abierto #emMenuBtn{order:2}' +
      '#mainHeader.em-abierto .em-acciones>*{width:100%;justify-content:center}' +
      '#mainHeader.em-abierto #folderStatusIndicator,#mainHeader.em-abierto #notaBuscarFolioGroup,#mainHeader.em-abierto #tamanoTextoControl,#mainHeader.em-abierto #authSessionToolbar{grid-column:1/-1}' +
      '#mainHeader.em-abierto #notaBuscarFolioInput{flex:1 1 auto;width:auto!important}' +
      '#mainHeader.em-abierto #tamanoTextoControl{justify-content:center}' +
      '#mainHeader.em-abierto #authSessionToolbar:not(.hidden){display:grid!important;grid-template-columns:1fr 1fr;gap:6px!important;border-left:0!important;padding-left:0!important;border-top:1px solid #334155;padding-top:8px}' +
      '#mainHeader.em-abierto #authSessionToolbar>*{width:100%;text-align:center;justify-content:center}' +
      '#mainHeader.em-abierto #authCurrentUserBadge{grid-column:1/-1}' +
      '#mainHeader.em-abierto .em-acciones>button,#mainHeader.em-abierto #authSessionToolbar>button{min-height:40px}' +
    '}' +
    /* celular horizontal: hay más ancho, el panel usa 4 columnas y el título completo */
    '@media (max-height:520px) and (min-width:' + (BP + 1) + 'px) and (max-width:1100px){' +
      '#mainHeader.em-abierto .em-acciones{grid-template-columns:repeat(4,1fr);max-height:calc(100vh - 60px)}' +
      '#mainHeader.em-abierto #authSessionToolbar:not(.hidden){grid-template-columns:repeat(4,1fr)}' +
      '#mainHeader.em-abierto #folderStatusIndicator,#mainHeader.em-abierto #tamanoTextoControl{grid-column:span 2}' +
      '#mainHeader.em-abierto #notaBuscarFolioGroup{grid-column:1/-1}' +
      '#notaBuscarFolioInput{width:90px!important}' +
    '}';

  function iniciar() {
    var header = document.getElementById('mainHeader');
    var cont = header && header.firstElementChild;
    var acciones = cont && cont.querySelector(':scope > .flex.flex-wrap.items-center.gap-3');
    if (!acciones) return;
    if (!document.getElementById('emEstilos')) {
      var st = document.createElement('style'); st.id = 'emEstilos'; st.textContent = css; document.head.appendChild(st);
    }
    acciones.classList.add('em-acciones');

    var btn = document.getElementById('emMenuBtn');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button'; btn.id = 'emMenuBtn';
      btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-label', 'Menú');
      btn.innerHTML = '<i class="fas fa-bars"></i><span>Menú</span><span class="em-punto"></span>';
      cont.appendChild(btn);
    }
    function abrir(si) {
      header.classList.toggle('em-abierto', si);
      btn.setAttribute('aria-expanded', si ? 'true' : 'false');
      btn.querySelector('i').className = si ? 'fas fa-xmark' : 'fas fa-bars';
    }
    btn.onclick = function (e) { e.stopPropagation(); abrir(!header.classList.contains('em-abierto')); };

    // Al elegir una opción el menú se cierra (menos los botones A− / A+ y la búsqueda por folio).
    acciones.addEventListener('click', function (e) {
      if (!header.classList.contains('em-abierto')) return;
      var b = e.target.closest('button');
      if (!b || b.closest('#tamanoTextoControl') || b.closest('#notaBuscarFolioGroup')) return;
      setTimeout(function () { abrir(false); }, 0);
    });
    document.addEventListener('click', function (e) {
      if (header.classList.contains('em-abierto') && !header.contains(e.target)) abrir(false);
    });
    window.addEventListener('resize', function () { if (!window.matchMedia(CONSULTA).matches) abrir(false); });

    // Punto de color en "Menú": verde si la carpeta está sincronizada, ámbar si no.
    var ind = document.getElementById('folderStatusIndicator');
    function punto() {
      var ok = !!ind && /emerald/.test(ind.className);
      btn.classList.toggle('em-ok', ok);
      btn.title = ind ? ind.textContent.trim() : '';
    }
    if (ind) new MutationObserver(punto).observe(ind, { attributes: true, childList: true, subtree: true });
    punto();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
