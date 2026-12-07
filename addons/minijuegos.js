/*!
 * Minijuegos (ADMIN y ALMACEN) · ventana principal
 *   1. Dino del Almacén  – corredor infinito (juego de acción)
 *   2. Pinball Almacén   – mesa de pinball con física propia
 *   3. Crónicas con IA   – ficción interactiva con una IA compacta que aprende
 *   4. Emulador retro    – NES, Game Boy/Color/Advance, SNES, N64, PlayStation, PSP, DS, Mega Drive… (reconoce el juego de cualquier región)
 * Cada juego vive en su propio archivo y se carga solo la primera vez que se abre.
 */
(function () {
  'use strict';
  var AA = window.AdminAddons;
  var G = window.AdminAddonsGames = window.AdminAddonsGames || {};
  if (!AA || G.open) return;
  var el = AA.el;

  var GAME_FILES = {
    dino: ['games/kit.js', 'games/dino/arte.js', 'games/dino/niveles.js', 'games/dino/mundo.js', 'games/dino.js'],
    pinball: ['games/kit.js', 'games/pinball/fisica.js', 'games/pinball/mesas.js', 'games/pinball/render.js', 'games/pinball/juego.js'],
    historia: ['games/kit.js', 'games/historia/datos.js', 'games/historia/textos.js', 'games/historia/memoria.js', 'games/historia/web.js',
      'games/historia/sprites.js', 'games/historia/arte.js', 'games/historia/nlu.js', 'games/historia/ia.js', 'games/historia/explo.js', 'games/historia/ui.js'],
    retro: ['games/kit.js', 'games/retro/detect.js', 'games/retro/gamedb.js', 'games/retro/controles.js', 'games/retro/calidad.js', 'games/retro/bios.js', 'games/retro/retro.js']
  };
  var CATALOG = [
    { id: 'dino', title: 'DINO DEL ALMACEN', blurb: '6 zonas con clima, potenciadores, combos, misiones, pieles, fantasma de tu mejor carrera y un desafío diario. Corre, salta y agáchate.', keys: 'ESPACIO / ↑ saltar · ↓ agacharse · P pausa · mando', tag: 'ACCION' },
    { id: 'pinball', title: 'PINBALL ALMACEN', blurb: '3 mesas con tema, física de precisión, misiones, multibola, modo final, música y marcador de matriz de puntos.', keys: 'Z / ← y X / → flippers · ESPACIO lanzar · ↑ A D sacudir · mando', tag: 'ARCADE' },
    { id: 'historia', title: 'CRONICAS CON IA', blurb: 'Aventura gráfica con IA: dile la temática, investiga, ilustra y crea un mundo que exploras escribiendo con tus palabras: salas, puzles, personajes con memoria.', keys: 'Escribe acciones («examina», «ve al norte», «usa la llave en la puerta») o elige opciones', tag: 'FICCION' },
    { id: 'retro', title: 'EMULADOR RETRO', blurb: 'NES, Game Boy, GBA, Super Nintendo, Nintendo 64, PlayStation, PSP, DS, Mega Drive y más. Juegos de cualquier región, trucos, filtros de imagen, guardado por usuario y detección de tu control.', keys: 'Teclado, mouse o control (Xbox, PlayStation, genérico) · Esc menú', tag: 'RETRO' }
  ];

  var ui = null;
  var ukv = null;   /* kv separado por usuario */
  var current = null;   /* {id, instance} */
  var theme = 'day';
  var themeListeners = [];
  var prevOverflow = '';

  function css() {
    if (document.getElementById('aa-games-css')) return;
    var s = document.createElement('style');
    s.id = 'aa-games-css';
    s.textContent = [
      '#aa-games{--paper:#f7f7f7;--ink:#535353;--mid:#8c8c8c;--light:#d4d4d4;--accent:#e8a317;--panel:#ffffff;--line:#535353;font-family:"Courier New",ui-monospace,monospace}',
      '#aa-games[data-theme="night"]{--paper:#202124;--ink:#e8eaed;--mid:#9aa0a6;--light:#3c4043;--accent:#f2b01e;--panel:#2b2c30;--line:#e8eaed}',
      '#aa-games.aag-playing{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;background:rgba(8,10,16,.92)!important}',
      '.aag-panel{width:min(1040px,96vw);height:min(760px,94vh);background:var(--paper);color:var(--ink);display:flex;flex-direction:column;box-shadow:0 0 0 4px var(--line),0 0 0 8px var(--paper),0 0 0 10px var(--line),0 30px 80px rgba(0,0,0,.6);border-radius:2px;overflow:hidden;position:relative}',
      '.aag-panel:fullscreen{width:100vw;height:100vh;box-shadow:none}',
      '.aag-head{display:flex;align-items:center;gap:10px;padding:10px 14px;border-bottom:3px solid var(--line);background:var(--paper)}',
      '.aag-logo{font:700 18px/1 "Courier New",monospace;letter-spacing:.14em;display:flex;align-items:center;gap:10px}',
      '.aag-logo canvas{image-rendering:pixelated;width:28px;height:28px}',
      '.aag-spacer{flex:1}',
      '.aag-btn{font:700 12px/1 "Courier New",monospace;letter-spacing:.08em;background:var(--paper);color:var(--ink);border:2px solid var(--line);padding:8px 10px;cursor:pointer;box-shadow:3px 3px 0 var(--line);text-transform:uppercase;display:inline-flex;align-items:center;gap:6px;border-radius:0}',
      '.aag-btn:hover{background:var(--light)}.aag-btn:active{transform:translate(2px,2px);box-shadow:1px 1px 0 var(--line)}',
      '.aag-btn[hidden]{display:none}',
      '.aag-body{flex:1;min-height:0;position:relative;display:flex;flex-direction:column}',
      '.aag-menu{flex:1;overflow:auto;padding:22px;display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:22px;align-content:start}',
      '.aag-card{border:3px solid var(--line);background:var(--panel);display:flex;flex-direction:column;box-shadow:6px 6px 0 var(--line);cursor:pointer;text-align:left;color:var(--ink);padding:0;font-family:inherit;transition:transform .12s}',
      '.aag-card:hover,.aag-card:focus-visible{transform:translate(-2px,-2px);outline:none;box-shadow:8px 8px 0 var(--line)}',
      '.aag-card canvas{width:100%;height:auto;aspect-ratio:8/5;image-rendering:pixelated;border-bottom:3px solid var(--line);background:var(--paper);display:block}',
      '.aag-card .t{padding:12px 14px 4px;font:800 15px/1.2 "Courier New",monospace;letter-spacing:.08em;display:flex;justify-content:space-between;gap:8px}',
      '.aag-card .t span{font-size:10px;border:2px solid var(--line);padding:2px 5px;align-self:flex-start}',
      '.aag-card p{margin:0;padding:4px 14px;font:600 12px/1.5 "Courier New",monospace}',
      '.aag-card .k{padding:6px 14px 4px;font:700 10px/1.4 "Courier New",monospace;color:var(--mid);letter-spacing:.04em}',
      '.aag-card .s{margin-top:auto;padding:8px 14px 12px;font:800 11px/1 "Courier New",monospace;letter-spacing:.1em;display:flex;justify-content:space-between}',
      '.aag-game{flex:1;min-height:0;position:relative;display:flex;flex-direction:column}',
      '.aag-game[hidden],.aag-menu[hidden]{display:none}',
      '.aag-stage{flex:1;min-height:0;position:relative;overflow:hidden}',
      '.aag-loading{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:14px;font:700 13px/1.4 "Courier New",monospace;letter-spacing:.1em;background:var(--paper);z-index:3;text-align:center;padding:20px}',
      '.aag-bar{height:12px;width:220px;border:2px solid var(--line);position:relative}.aag-bar i{position:absolute;left:0;top:0;bottom:0;width:30%;background:var(--ink);animation:aag-slide 1s infinite ease-in-out alternate}',
      '@keyframes aag-slide{to{left:70%}}',
      '@media (prefers-reduced-motion:reduce){.aag-bar i{animation:none;width:100%}}',
      '@media (max-width:640px){.aag-menu{padding:12px;gap:14px;grid-template-columns:1fr}.aag-logo{font-size:14px}}'
    ].join('\n');
    document.head.appendChild(s);
  }

  /* --------------------- miniaturas de las tarjetas ------------------ */
  function thumbDino(c) {
    var x = c.getContext('2d'), w = c.width, h = c.height, ink = '#535353';
    x.fillStyle = '#f7f7f7'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#e4e4e4'; for (var i = 0; i < 5; i++) x.fillRect(18 + i * 30, 12 + (i % 2) * 6, 22, 5);
    x.fillStyle = ink; x.fillRect(0, 82, w, 2);
    for (var j = 0; j < 14; j++) x.fillRect(4 + j * 11, 88 + (j % 3) * 3, 3 + (j % 2) * 3, 1);
    x.fillRect(24, 54, 22, 26); x.fillRect(38, 40, 20, 16); x.fillStyle = '#f2b01e'; x.fillRect(40, 36, 14, 6); x.fillStyle = '#f7f7f7'; x.fillRect(50, 44, 3, 3);
    x.fillStyle = ink; x.fillRect(28, 80, 6, 4); x.fillRect(38, 80, 6, 4); x.fillRect(10, 60, 16, 6);
    x.fillRect(104, 60, 6, 22); x.fillRect(98, 66, 6, 3); x.fillRect(110, 64, 6, 3); x.fillRect(98, 56, 3, 12); x.fillRect(116, 54, 3, 12);
    x.fillRect(132, 66, 18, 16); x.fillStyle = '#f7f7f7'; x.fillRect(134, 68, 14, 2); x.fillRect(134, 74, 14, 2);
  }
  function thumbPinball(c) {
    var x = c.getContext('2d'), w = c.width, h = c.height, ink = '#535353';
    x.fillStyle = '#f7f7f7'; x.fillRect(0, 0, w, h);
    x.fillStyle = ink; x.fillRect(44, 4, 72, 3); x.fillRect(44, 4, 3, 92); x.fillRect(113, 4, 3, 92);
    x.fillRect(47, 70, 24, 3); x.fillRect(89, 70, 24, 3);
    [[70, 30], [90, 30], [80, 44]].forEach(function (p) { x.beginPath(); x.arc(p[0], p[1], 7, 0, 7); x.fillStyle = ink; x.fill(); x.fillStyle = '#f7f7f7'; x.fillRect(p[0] - 2, p[1] - 2, 4, 4); });
    x.fillStyle = ink; x.fillRect(58, 78, 20, 4); x.fillRect(82, 78, 20, 4);
    x.beginPath(); x.arc(86, 64, 4, 0, 7); x.fill();
    x.fillStyle = '#f2b01e'; x.fillRect(50, 10, 8, 3); x.fillRect(102, 10, 8, 3);
  }
  function thumbStory(c) {
    var x = c.getContext('2d'), w = c.width, h = c.height, ink = '#535353';
    x.fillStyle = '#f7f7f7'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#d4d4d4'; x.fillRect(0, 0, w, 62);
    x.fillStyle = ink; x.beginPath(); x.arc(122, 20, 10, 0, 7); x.fill(); x.fillStyle = '#d4d4d4'; x.beginPath(); x.arc(127, 18, 9, 0, 7); x.fill();
    x.fillStyle = '#8c8c8c'; x.beginPath(); x.moveTo(0, 62); x.lineTo(30, 30); x.lineTo(56, 52); x.lineTo(84, 24); x.lineTo(118, 62); x.fill();
    x.fillStyle = ink; x.beginPath(); x.moveTo(60, 62); x.lineTo(98, 40); x.lineTo(160, 62); x.fill();
    x.fillRect(0, 62, w, 2); x.fillRect(8, 70, 144, 2); x.fillRect(8, 78, 120, 2); x.fillRect(8, 86, 132, 2);
    x.fillStyle = '#f2b01e'; x.fillRect(70, 52, 4, 4);
  }
  function thumbRetro(c) {
    var x = c.getContext('2d'), w = c.width, h = c.height, ink = '#535353';
    x.fillStyle = '#f7f7f7'; x.fillRect(0, 0, w, h);
    /* consola de mesa estilo SNES */
    x.fillStyle = '#d4d4d4'; x.fillRect(14, 52, 78, 30);
    x.fillStyle = ink; x.fillRect(14, 52, 78, 3); x.fillRect(14, 79, 78, 3); x.fillRect(14, 52, 3, 30); x.fillRect(89, 52, 3, 30);
    x.fillStyle = '#8c8c8c'; x.fillRect(26, 60, 54, 10); x.fillStyle = ink; x.fillRect(30, 63, 46, 4);
    x.fillStyle = '#f2b01e'; x.fillRect(22, 72, 6, 3); x.fillStyle = ink; x.fillRect(32, 72, 10, 3);
    /* cartucho asomando */
    x.fillStyle = '#8c8c8c'; x.fillRect(32, 34, 38, 24); x.fillStyle = ink; x.fillRect(32, 34, 38, 3); x.fillRect(32, 34, 3, 24); x.fillRect(67, 34, 3, 24);
    x.fillStyle = '#f7f7f7'; x.fillRect(38, 40, 26, 12); x.fillStyle = '#f2b01e'; x.fillRect(40, 42, 8, 4); x.fillStyle = ink; x.fillRect(50, 42, 12, 2); x.fillRect(50, 46, 8, 2);
    /* control */
    x.fillStyle = '#f7f7f7'; x.fillRect(100, 40, 50, 28);
    x.fillStyle = ink; x.fillRect(100, 40, 50, 3); x.fillRect(100, 65, 50, 3); x.fillRect(100, 40, 3, 28); x.fillRect(147, 40, 3, 28);
    x.fillRect(108, 52, 12, 4); x.fillRect(112, 48, 4, 12);
    x.beginPath(); x.arc(136, 49, 3, 0, 7); x.fill(); x.beginPath(); x.arc(142, 54, 3, 0, 7); x.fill();
    x.fillStyle = '#f2b01e'; x.beginPath(); x.arc(130, 54, 3, 0, 7); x.fill(); x.beginPath(); x.arc(136, 59, 3, 0, 7); x.fill();
    /* pixeles que flotan */
    x.fillStyle = '#d4d4d4'; [[110, 14], [126, 22], [140, 10], [20, 14], [60, 10], [84, 20]].forEach(function (p) { x.fillRect(p[0], p[1], 6, 6); });
    x.fillStyle = ink; x.fillRect(16, 90, 128, 2);
  }
  var THUMBS = { dino: thumbDino, pinball: thumbPinball, historia: thumbStory, retro: thumbRetro };

  /* ------------------------------------------------------------------ */
  function build() {
    css();
    var overlay = el('div', { id: 'aa-games', class: 'aa-overlay', 'data-theme': theme, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Minijuegos', style: 'z-index:9100' });
    var panel = el('div', { class: 'aag-panel' });

    var logoC = el('canvas', { width: 14, height: 14 });
    var lx = logoC.getContext('2d'); lx.fillStyle = '#535353';
    [[2, 2, 8, 6], [6, 1, 7, 3], [1, 8, 4, 2], [3, 8, 2, 4], [8, 8, 2, 4], [10, 4, 1, 1]].forEach(function (r) { lx.fillRect(r[0], r[1], r[2], r[3]); });
    var logo = el('div', { class: 'aag-logo' }, [logoC, 'MINIJUEGOS']);
    var back = el('button', { type: 'button', class: 'aag-btn', hidden: true, title: 'Volver al menú' }, ['◄ MENU']);
    var title = el('div', { class: 'aag-logo', style: 'font-size:13px;opacity:.8' });
    var themeBtn = el('button', { type: 'button', class: 'aag-btn', title: 'Cambiar entre modo día y noche' }, [theme === 'day' ? '☀ DIA' : '☾ NOCHE']);
    var soundBtn = el('button', { type: 'button', class: 'aag-btn', title: 'Sonido' }, ['SONIDO']);
    var fsBtn = el('button', { type: 'button', class: 'aag-btn', title: 'Pantalla completa' }, ['[ ]']);
    var closeBtn = el('button', { type: 'button', class: 'aag-btn', title: 'Cerrar (Esc)' }, ['X']);
    var head = el('div', { class: 'aag-head' }, [logo, back, title, el('span', { class: 'aag-spacer' }), themeBtn, soundBtn, fsBtn, closeBtn]);

    var menu = el('div', { class: 'aag-menu' });
    var gameWrap = el('div', { class: 'aag-game', hidden: true });
    var stage = el('div', { class: 'aag-stage' });
    gameWrap.appendChild(stage);
    var body = el('div', { class: 'aag-body' }, [menu, gameWrap]);
    panel.appendChild(head); panel.appendChild(body);
    overlay.appendChild(panel);
    document.body.appendChild(overlay);

    CATALOG.forEach(function (g) {
      var cv = el('canvas', { width: 160, height: 100, 'aria-hidden': 'true' });
      THUMBS[g.id](cv);
      var stat = el('span', { text: '' });
      var card = el('button', { type: 'button', class: 'aag-card', 'data-game': g.id, 'aria-label': 'Jugar ' + g.title }, [
        cv,
        el('div', { class: 't' }, [g.title, el('span', { text: g.tag })]),
        el('p', { text: g.blurb }),
        el('div', { class: 'k', text: g.keys }),
        el('div', { class: 's' }, [stat, el('span', { text: 'JUGAR ►' })])
      ]);
      card.addEventListener('click', function () { launch(g.id); });
      menu.appendChild(card);
      g._stat = stat;
    });

    back.addEventListener('click', backToMenu);
    closeBtn.addEventListener('click', close);
    themeBtn.addEventListener('click', function () { setTheme(theme === 'day' ? 'night' : 'day'); });
    soundBtn.addEventListener('click', function () {
      if (!G.kit) return;
      G.kit.audio.setMuted(!G.kit.audio.isMuted());
      refreshSound();
    });
    fsBtn.addEventListener('click', function () {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (panel.requestFullscreen) panel.requestFullscreen().catch(function () { /* noop */ });
    });
    overlay.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !document.fullscreenElement) { e.stopPropagation(); if (current) backToMenu(); else close(); } });

    ui = { overlay: overlay, panel: panel, menu: menu, gameWrap: gameWrap, stage: stage, back: back, title: title, themeBtn: themeBtn, soundBtn: soundBtn };
  }

  function refreshSound() {
    if (!ui) return;
    var muted = G.kit ? G.kit.audio.isMuted() : false;
    ui.soundBtn.textContent = muted ? 'SIN SONIDO' : 'SONIDO';
  }
  function setTheme(t) {
    theme = t;
    if (!ui) return;
    ui.overlay.setAttribute('data-theme', t);
    ui.themeBtn.textContent = t === 'day' ? '☀ DIA' : '☾ NOCHE';
    if (AA.kv) AA.kv.set('games:theme', t);
    themeListeners.forEach(function (fn) { try { fn(t); } catch (e) { /* noop */ } });
  }

  function refreshStats() {
    if (!AA.kv || !ui) return;
    var K = ukv || AA.kv;
    K.get('dino:hi', 0).then(function (v) { CATALOG[0]._stat.textContent = 'RECORD ' + String(v || 0).padStart(5, '0'); });
    K.get('pinball:hi', 0).then(function (v) { CATALOG[1]._stat.textContent = 'RECORD ' + String(v || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ','); });
    K.get('historia:count', 0).then(function (v) { CATALOG[2]._stat.textContent = v ? v + ' HISTORIAS' : 'NUEVA'; });
    K.get('retro:lib', []).then(function (v) { var n = Array.isArray(v) ? v.length : 0; CATALOG[3]._stat.textContent = n ? n + (n === 1 ? ' JUEGO' : ' JUEGOS') : 'SIN JUEGOS'; });
  }

  function showLoading(on, text) {
    var l = ui.stage.querySelector('.aag-loading');
    if (!on) { if (l) l.remove(); return; }
    if (!l) { l = el('div', { class: 'aag-loading' }, [el('div', { class: 'aag-bar' }, [el('i')]), el('div', { class: 'aag-loading-text' })]); ui.stage.appendChild(l); }
    l.querySelector('.aag-loading-text').textContent = text || 'CARGANDO...';
  }

  function makeApi(id) {
    return {
      container: ui.stage, el: el, toast: AA.toast, kv: ukv || AA.kv, user: AA.userKey(), kit: G.kit,
      theme: function () { return theme; },
      onTheme: function (fn) { themeListeners.push(fn); },
      setTitle: function (t) { ui.title.textContent = t || ''; },
      back: backToMenu, close: close,
      loading: function (on, text) { showLoading(on, text); }
    };
  }

  function launch(id) {
    if (current || !ui) return;
    var token = {};
    current = { id: id, instance: null, token: token };
    ui.menu.hidden = true; ui.gameWrap.hidden = false; ui.back.hidden = false; ui.overlay.classList.add('aag-playing');
    ui.stage.innerHTML = '';
    showLoading(true, 'CARGANDO...');
    var def = CATALOG.filter(function (g) { return g.id === id; })[0];
    ui.title.textContent = '· ' + def.title;
    var files = GAME_FILES[id];
    files.reduce(function (p, f) { return p.then(function () { return AA.loadScript(f); }); }, Promise.resolve())
      .then(function () {
        if (!ui || !current || current.token !== token) return null;
        return G.kit.audio.load();
      })
      .then(function () {
        if (!ui || !current || current.token !== token) return;
        refreshSound();
        var factory = G.games && G.games[id];
        if (!factory) throw new Error('El juego "' + id + '" no se registró correctamente.');
        showLoading(false);
        current.instance = factory.mount(makeApi(id));
      })
      .catch(function (e) {
        if (!ui || !current || current.token !== token) return;
        showLoading(true, 'NO SE PUDO CARGAR EL JUEGO');
        var l = ui.stage.querySelector('.aag-loading');
        if (l) l.appendChild(el('div', { style: 'max-width:520px;font-weight:600;letter-spacing:0;text-transform:none', text: (e && e.message) || String(e) }));
      });
  }

  function backToMenu() {
    if (!ui) return;
    if (current && current.instance && current.instance.destroy) { try { current.instance.destroy(); } catch (e) { /* noop */ } }
    current = null;
    themeListeners = [];
    ui.stage.innerHTML = '';
    ui.gameWrap.hidden = true; ui.menu.hidden = false; ui.back.hidden = true; ui.title.textContent = ''; ui.overlay.classList.remove('aag-playing');
    refreshStats();
    var first = ui.menu.querySelector('.aag-card');
    if (first) first.focus();
  }

  function open() {
    if (!AA.canGames()) return;
    if (ui) { ui.overlay.hidden = false; return; }
    ukv = AA.kvUser();
    AA.kv.get('games:theme', 'day').then(function (t) {
      if (ui) return;
      theme = t === 'night' ? 'night' : 'day';
      build();
      prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      refreshStats();
      ui.overlay.tabIndex = -1;
      ui.menu.querySelector('.aag-card').focus();
    });
  }

  function close() {
    if (!ui) return;
    if (document.fullscreenElement) { try { document.exitFullscreen(); } catch (e) { /* noop */ } }
    if (current && current.instance && current.instance.destroy) { try { current.instance.destroy(); } catch (e) { /* noop */ } }
    current = null;
    themeListeners = [];
    if (G.kit) G.kit.audio.close();
    if (ui.overlay.parentNode) ui.overlay.parentNode.removeChild(ui.overlay);
    ui = null; ukv = null;
    document.body.style.overflow = prevOverflow || '';
  }

  AA.onGamesLost.push(close);
  G.games = G.games || {};
  G.open = open;
  G.close = close;
})();
