/*
 * Lector de facturas en PDF → Catálogo.
 *
 *  1. Lee el PDF en el navegador (pdf.js, incluido en recursos/pdfjs). Si la página tiene
 *     texto digital (CFDI normal), se usa tal cual: es exacto.
 *  2. Si la página es una imagen escaneada, se dibuja y se manda al OCR integrado de
 *     Windows a través del lanzador (no requiere internet ni programas extra).
 *  3. Reconstruye la tabla de conceptos (descripción, unidad, cantidad) y detecta el
 *     proveedor (emisor), apoyándose en los proveedores que ya existen en el Catálogo.
 *  4. Muestra una ventana para revisar/editar, con las coincidencias de cada artículo en el
 *     Catálogo, y solo añade lo que se confirme.
 *  El PDF no se guarda en ningún lado: se lee en memoria y se descarta.
 */
(function () {
  'use strict';
  if (window.__lectorFacturasCargado) return;
  window.__lectorFacturasCargado = true;

  var BASE = (function () { try { return document.baseURI; } catch (e) { return location.href; } })();
  var PDFJS_URL = new URL('recursos/pdfjs/pdf.min.mjs', BASE).href;
  var WORKER_URL = new URL('recursos/pdfjs/pdf.worker.min.mjs', BASE).href;
  var FONTS_URL = new URL('recursos/pdfjs/standard_fonts/', BASE).href;
  var MAX_PAGINAS = 25;
  var lib = null;

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function norm(v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim(); }
  function rol() { try { return (typeof currentSessionAccount !== 'undefined' && currentSessionAccount) ? String(currentSessionAccount.role || '') : ''; } catch (e) { return ''; } }
  function puedeEditar() { return ['ADMIN', 'ALMACEN'].indexOf(rol()) >= 0; }
  function mediana(arr) { if (!arr.length) return 0; var a = arr.slice().sort(function (x, y) { return x - y; }); var m = Math.floor(a.length / 2); return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }

  /* ================================================================== */
  /* 1. Lectura del PDF                                                  */
  /* ================================================================== */
  async function cargarPdfJs() {
    if (lib) return lib;
    if (location.protocol === 'file:') throw new Error('El lector de facturas necesita abrir el sistema con el acceso directo "Sistema Almacén" (no funciona con doble clic en el HTML).');
    var m = await import(PDFJS_URL);
    m.GlobalWorkerOptions.workerSrc = WORKER_URL;
    lib = m;
    return lib;
  }

  /* Divide un fragmento de texto del PDF en palabras con posición aproximada. */
  function dividir(str, x, y, w, h) {
    var out = [];
    var anchoChar = str.length ? w / str.length : 0;
    var re = /\S+/g, m;
    while ((m = re.exec(str))) out.push({ t: m[0], x: x + m.index * anchoChar, y: y, w: Math.max(1, m[0].length * anchoChar), h: h });
    return out;
  }

  async function palabrasDeTexto(page, vp) {
    var tc = await page.getTextContent();
    var palabras = [];
    tc.items.forEach(function (it) {
      if (!it.str || !it.str.trim()) return;
      var t = it.transform;
      if (Math.abs(t[1]) > Math.abs(t[0]) * 0.3) return; // texto girado (sellos, márgenes)
      var alto = Math.hypot(t[2], t[3]) || it.height || 8;
      var p = vp.convertToViewportPoint(t[4], t[5]);
      var ancho = it.width || alto * it.str.length * 0.5;
      palabras = palabras.concat(dividir(it.str, p[0], p[1] - alto * 0.82, ancho, alto));
    });
    return palabras;
  }

  function enlaceDisponible() {
    try { return !!(window.SistemaAlmacenEnlace && window.SistemaAlmacenEnlace.activo()); } catch (e) { return false; }
  }

  async function palabrasDeOcr(page) {
    if (!enlaceDisponible()) throw new Error('Esta página es una imagen escaneada y el OCR necesita el lanzador "Sistema Almacén".');
    var vp1 = page.getViewport({ scale: 1 });
    var escala = Math.min(4, Math.max(2, 2400 / vp1.width));
    var vp = page.getViewport({ scale: escala });
    var canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise;
    var blob = await new Promise(function (r) { canvas.toBlob(r, 'image/png'); });
    canvas.width = canvas.height = 0;
    var res = await window.fetch(new URL('/__api/ocr?idioma=es-MX', location.protocol === 'about:' ? window.parent.location.href : location.href).href, {
      method: 'POST', headers: { 'X-Almacen': '1', 'Content-Type': 'application/octet-stream' }, body: blob, cache: 'no-store'
    });
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || !data || data.ok === false) {
      var msg = (data && data.mensaje) || ('Error ' + res.status);
      if (/acci[oó]n desconocida/i.test(msg)) msg = 'El lanzador de esta computadora es de una versión anterior. Ejecuta de nuevo INSTALAR_ACCESO_DIRECTO.bat y vuelve a abrir el sistema.';
      throw new Error('OCR: ' + msg);
    }
    return (data.palabras || []).map(function (p) { return { t: String(p.t || ''), x: p.x / escala, y: p.y / escala, w: p.w / escala, h: p.h / escala }; })
      .filter(function (p) { return p.t.trim(); });
  }

  async function leerPdf(file, opciones, progreso) {
    var pdfjs = await cargarPdfJs();
    var data = new Uint8Array(await file.arrayBuffer());
    var doc = await pdfjs.getDocument({ data: data, standardFontDataUrl: FONTS_URL, isEvalSupported: false }).promise;
    var paginas = [];
    var total = Math.min(doc.numPages, MAX_PAGINAS);
    try {
      for (var i = 1; i <= total; i++) {
        var page = await doc.getPage(i);
        var vp = page.getViewport({ scale: 1 });
        progreso('Leyendo ' + file.name + ' · página ' + i + ' de ' + total + '…');
        var palabras = await palabrasDeTexto(page, vp);
        var letras = palabras.reduce(function (s, p) { return s + p.t.length; }, 0);
        var metodo = 'texto';
        if (opciones.forzarOcr || letras < 40) {
          progreso('Reconociendo texto (OCR) · ' + file.name + ' · página ' + i + ' de ' + total + '…');
          palabras = await palabrasDeOcr(page);
          metodo = 'ocr';
        }
        paginas.push({ n: i, ancho: vp.width, alto: vp.height, palabras: palabras, metodo: metodo });
        page.cleanup();
      }
    } finally {
      try { await doc.destroy(); } catch (e) { /* noop */ }
    }
    return { paginas: paginas, totalPaginas: doc.numPages };
  }

  /* ================================================================== */
  /* 2. Reconstrucción de líneas y tabla                                 */
  /* ================================================================== */
  function construirLineas(palabras) {
    var ps = palabras.slice().sort(function (a, b) { return (a.y + a.h / 2) - (b.y + b.h / 2) || a.x - b.x; });
    var lineas = [];
    var actual = null;
    ps.forEach(function (p) {
      var yc = p.y + p.h / 2;
      if (actual && Math.abs(yc - actual.yc) <= Math.max(p.h, actual.h) * 0.5) {
        actual.palabras.push(p);
        actual.yc = (actual.yc * (actual.palabras.length - 1) + yc) / actual.palabras.length;
        actual.h = Math.max(actual.h, p.h);
      } else {
        actual = { yc: yc, h: p.h, palabras: [p] };
        lineas.push(actual);
      }
    });
    lineas.forEach(function (l) {
      l.palabras.sort(function (a, b) { return a.x - b.x; });
      l.h = mediana(l.palabras.map(function (p) { return p.h; })) || l.h;
      l.segmentos = [];
      var seg = null;
      l.palabras.forEach(function (p) {
        var hueco = seg ? p.x - seg.x1 : Infinity;
        if (seg && hueco < l.h * 0.9) {
          seg.t += (hueco > l.h * 0.12 ? ' ' : '') + p.t;
          seg.x1 = Math.max(seg.x1, p.x + p.w);
          seg.palabras.push(p);
        } else {
          seg = { t: p.t, x0: p.x, x1: p.x + p.w, palabras: [p] };
          l.segmentos.push(seg);
        }
      });
      l.texto = l.segmentos.map(function (s) { return s.t; }).join('   ');
      l.y = l.yc - l.h / 2;
    });
    return lineas;
  }

  var COLUMNAS = [
    { tipo: 'claveUnidad', re: /^(clave\s*(de\s*)?(la\s*)?unidad|clave\s*u\.?\s*m\.?|c\.?\s*unidad|cve\.?\s*unidad|unidad\s*sat|clave\s*medida)$/ },
    { tipo: 'claveProd', re: /^(clave\s*(del?\s*)?(prod(ucto)?|sat|p\.?\s*\/?\s*s\.?|prod\.?\s*\/?\s*serv\.?)(\s*\/?\s*serv(icio)?\.?)?|prod\.?\s*\/?\s*serv\.?|clave\s*sat|c\.?\s*sat|cve\.?\s*prod\.?\s*serv\.?)$/ },
    { tipo: 'cant', re: /^(cant(idad)?\.?|cant|qty|cnt\.?|piezas)$/ },
    { tipo: 'unidad', re: /^(unidad(\s*de\s*medida)?|u\.?\s*(de\s*)?m\.?|u\s*\/\s*m|uni\.?|unid\.?|medida|um|u\.m\.)$/ },
    { tipo: 'desc', re: /^(descripci[oó]n(\s*del?\s*(producto|art[ií]culo|concepto|servicio))?|concepto(s)?|producto\s*\/?\s*servicio|^producto$|detalle|art[ií]culo\s*\/?\s*descripci[oó]n)$/ },
    { tipo: 'descuento', re: /^(descuento|dcto\.?|desc\.?\s*%?)$/ },
    { tipo: 'precio', re: /^(precio(\s*unit(ario)?\.?)?|valor\s*unit(ario)?\.?|p\.?\s*unit(ario)?\.?|p\.?\s*u\.?|v\.?\s*unit\.?|unitario|costo(\s*unit(ario)?)?)$/ },
    { tipo: 'importe', re: /^(importe(\s*total)?|total|monto|subtotal|valor)$/ },
    { tipo: 'impuesto', re: /^(iva|impuestos?|objeto\s*(de\s*)?imp(uesto)?\.?|tasa|traslados?)$/ },
    { tipo: 'codigo', re: /^(c[oó]digo|clave|sku|no\.?\s*(de\s*)?identificaci[oó]n|no\.?\s*ident\.?|n[uú]m\.?\s*(de\s*)?parte|modelo|art[ií]culo|item|partida|no\.?)$/ }
  ];

  function tipoDe(texto) {
    var t = norm(texto).replace(/[:#]/g, '').trim();
    if (!t || t.length > 45) return null;
    for (var i = 0; i < COLUMNAS.length; i++) if (COLUMNAS[i].re.test(t)) return COLUMNAS[i].tipo;
    return null;
  }

  /* Agrupa palabras de encabezado en columnas (por cercanía horizontal) y clasifica. */
  function columnasDeEncabezado(palabras) {
    var ps = palabras.slice().sort(function (a, b) { return a.x - b.x; });
    var h = mediana(ps.map(function (p) { return p.h; })) || 8;
    var grupos = [];
    ps.forEach(function (p) {
      var g = grupos.length ? grupos[grupos.length - 1] : null;
      if (g && p.x <= g.x1 + h * 0.9) { g.ps.push(p); g.x1 = Math.max(g.x1, p.x + p.w); }
      else grupos.push({ x0: p.x, x1: p.x + p.w, ps: [p] });
    });
    var cols = [];
    grupos.forEach(function (g) {
      var orden = g.ps.slice().sort(function (a, b) { return a.y - b.y || a.x - b.x; });
      var texto = orden.map(function (p) { return p.t; }).join(' ');
      var tipo = tipoDe(texto);
      if (tipo) { cols.push({ tipo: tipo, x0: g.x0, x1: g.x1, texto: texto }); return; }
      // Varias etiquetas pegadas ("Cantidad Unidad"): se clasifican palabra por palabra,
      // uniendo hasta 4 palabras consecutivas ("Clave Prod. Serv.", "Valor Unitario").
      var ws = g.ps.slice().sort(function (a, b) { return a.x - b.x; });
      var i = 0;
      while (i < ws.length) {
        var hecho = false;
        for (var n = Math.min(4, ws.length - i); n >= 1; n--) {
          var trozo = ws.slice(i, i + n);
          var tp = tipoDe(trozo.map(function (p) { return p.t; }).join(' '));
          if (tp) { cols.push({ tipo: tp, x0: trozo[0].x, x1: trozo[n - 1].x + trozo[n - 1].w, texto: trozo.map(function (p) { return p.t; }).join(' ') }); i += n; hecho = true; break; }
        }
        if (!hecho) i++;
      }
    });
    return cols.sort(function (a, b) { return a.x0 - b.x0; });
  }

  function encabezadoValido(cols) {
    var tipos = cols.map(function (c) { return c.tipo; });
    if (tipos.indexOf('desc') < 0) return false;
    var otros = ['cant', 'unidad', 'claveUnidad', 'precio', 'importe'].filter(function (t) { return tipos.indexOf(t) >= 0; });
    return otros.length >= 1 && cols.length >= 3;
  }

  function buscarEncabezado(lineas, desde) {
    for (var i = desde || 0; i < lineas.length; i++) {
      var l = lineas[i];
      if (/\d{2,}[.,]\d{2}/.test(l.texto)) continue;
      var palabras = l.palabras.slice();
      var cols = columnasDeEncabezado(palabras);
      var usadas = 1;
      // Encabezados en dos renglones ("Valor / Unitario", "Clave / Unidad").
      var sig = lineas[i + 1];
      if (sig && sig.yc - l.yc < l.h * 1.9 && !/\d/.test(sig.texto)) {
        var conSig = columnasDeEncabezado(palabras.concat(sig.palabras));
        if (encabezadoValido(conSig) && conSig.length >= cols.length) { cols = conSig; usadas = 2; }
      }
      if (encabezadoValido(cols)) return { indice: i, usadas: usadas, cols: limites(cols, l.h) };
    }
    return null;
  }

  function limites(cols, h) {
    for (var i = 0; i < cols.length; i++) {
      var c = cols[i], prev = cols[i - 1], next = cols[i + 1];
      if (!prev) c.desde = -Infinity;
      else if (c.tipo === 'desc') c.desde = Math.max(prev.x1 + h * 0.2, (prev.x1 + c.x0) / 2);
      else if (prev.tipo === 'desc') c.desde = c.x0 - h * 1.2;
      else c.desde = (prev.x1 + c.x0) / 2;
      if (prev) prev.hasta = c.desde;
      if (!next) c.hasta = Infinity;
    }
    return cols;
  }

  function columnaDe(cols, x0, x1) {
    var mejor = null, solape = -1;
    cols.forEach(function (c) {
      var s = Math.min(x1, c.hasta) - Math.max(x0, c.desde);
      if (s > solape) { solape = s; mejor = c; }
    });
    return { col: mejor, solape: solape };
  }

  function celdas(linea, cols) {
    var out = {};
    function poner(tipo, texto) { if (!tipo) return; out[tipo] = out[tipo] ? out[tipo] + ' ' + texto : texto; }
    linea.segmentos.forEach(function (s) {
      var r = columnaDe(cols, s.x0, s.x1);
      var ancho = Math.max(1, s.x1 - s.x0);
      // Solo se reparte palabra por palabra si el trozo mezcla texto y números (p. ej. "2 PZA TORNILLO")
      // y cae entre varias columnas; un texto corrido completo se queda en una sola columna.
      var mezcla = /\d/.test(s.t) && /[A-Za-zÁÉÍÓÚÑáéíóúñ]{2}/.test(s.t);
      if (s.palabras.length > 1 && r.solape < ancho * 0.7 && mezcla) {
        s.palabras.forEach(function (p) { var c = columnaDe(cols, p.x + p.w * 0.3, p.x + p.w * 0.7).col; poner(c && c.tipo, p.t); });
      } else poner(r.col && r.col.tipo, s.t);
    });
    return out;
  }

  var RE_NUM = /^\d{1,7}([.,]\d{1,4})?$/;
  var RE_DINERO = /\$?\s?-?\d{1,3}([,\s]?\d{3})*[.,]\d{2,6}\b/;
  var RE_FIN = /^(sub\s*-?\s*total|total(es)?\b|importe\s*con\s*letra|cantidad\s*con\s*letra|total\s*con\s*letra|son\s*:|sello|cadena\s*original|forma\s*de\s*pago|m[eé]todo\s*de\s*pago|uso\s*(del?\s*)?cfdi|observaciones|moneda|tipo\s*de\s*cambio|este\s*documento|condiciones\s*de\s*pago|pagar[eé]|regimen\s*fiscal|r[eé]gimen\s*fiscal|folio\s*fiscal|no\.?\s*de\s*serie\s*del\s*certificado|fecha\s*y\s*hora\s*de\s*certificaci)/;
  var RE_META = /^(clave\s*(prod|sat|unidad)|prod\.?\s*serv|c\.?\s*sat|objeto\s*(de\s*)?imp|impuestos?\b|traslados?\b|retenci|iva\b|ieps|base\s*[:\d]|tasa\b|tipo\s*factor|no\.?\s*identificaci|n[uú]mero\s*de\s*pedimento|cuenta\s*predial|importe\s*:|\d{8}\s*$)/;

  // Renglones de impuestos/claves dentro del concepto (también con errores típicos del OCR).
  var RE_META_EN = /(impuest|mpuest|traslado\s*:?\s*\d{3}|\biva\b.*\bbase\b|\bbase\s*:?\s*\$?\d|\btasa\s*:?\s*0?[.,]\d|tasa\s*o?cuota|objeto\s*(de\s*)?imp|retenci[oó]n\s*:?\s*\d{3}|clave\s*prod\.?\s*serv|clave\s*unidad\s*:|no\.?\s*identificaci[oó]n\s*:)/;
  function esMeta(t) { var n = norm(t); return RE_META.test(n) || RE_META_EN.test(n); }

  function esFin(linea) {
    var primero = norm(linea.segmentos[0] && linea.segmentos[0].t || '');
    var todo = norm(linea.texto);
    return RE_FIN.test(primero) || /cadena original|sello digital|importe con letra/.test(todo);
  }

  function limpiarDesc(t) {
    return String(t || '')
      .replace(/^\s*\d{8}\s*[-–:]?\s*/, '')       // clave SAT pegada al inicio
      .replace(/\s*\$?\s?\d{1,3}([,]\d{3})*\.\d{2,6}\s*$/g, '') // importe pegado al final
      .replace(/\s{2,}/g, ' ')
      .replace(/^[-–•·*\s]+|[\s,;:]+$/g, '')
      .trim();
  }

  function extraerArticulos(paginas) {
    var items = [];
    var cols = null;
    var actual = null;
    var metodoTabla = 'tabla';
    paginas.forEach(function (pg) {
      var lineas = construirLineas(pg.palabras);
      pg.lineas = lineas;
      var enc = buscarEncabezado(lineas, 0);
      var inicio = 0;
      if (enc) { cols = enc.cols; inicio = enc.indice + enc.usadas; }
      else if (!cols) return;
      var ultimoY = null;
      actual = null;
      for (var i = inicio; i < lineas.length; i++) {
        var l = lineas[i];
        if (esFin(l)) { actual = null; break; }
        var c = celdas(l, cols);
        var cant = (c.cant || '').replace(/\s/g, '');
        var tieneCant = RE_NUM.test(cant);
        var tieneDinero = RE_DINERO.test(c.precio || '') || RE_DINERO.test(c.importe || '');
        var unidadTxt = [c.claveUnidad, c.unidad].filter(Boolean).join(' ');
        var desc = c.desc || '';
        var meta = esMeta(desc);
        var hayCantCol = cols.some(function (x) { return x.tipo === 'cant'; });
        var nuevo = tieneCant || (!hayCantCol && (tieneDinero || unidadReconocida(unidadTxt)));
        if (nuevo && (desc || unidadTxt || tieneDinero)) {
          actual = { desc: meta ? '' : desc, unidadTxt: unidadTxt, cant: tieneCant ? cant : '', codigo: c.codigo || '', meta: meta ? desc : '', pagina: pg.n, metodo: metodoTabla };
          items.push(actual);
          ultimoY = l.yc;
        } else if (actual && (desc || unidadTxt) && !tieneDinero) {
          if (ultimoY != null && l.yc - ultimoY > l.h * 4) { actual = null; continue; }
          if (meta || esMeta(unidadTxt)) actual.meta += ' ' + desc + ' ' + unidadTxt;
          else { if (desc) actual.desc += (actual.desc ? ' ' : '') + desc; if (unidadTxt && !actual.unidadTxt) actual.unidadTxt = unidadTxt; }
          ultimoY = l.yc;
        } else if (actual && tieneDinero && !desc) {
          ultimoY = l.yc; // renglón de impuestos del mismo concepto
        }
      }
    });
    items = items.map(function (it) {
      var u = resolverUnidad(it.unidadTxt + ' ' + extraerUnidadMeta(it.meta));
      return { desc: limpiarDesc(it.desc), unidad: u.unidad, unidadOriginal: u.original, cant: it.cant, codigo: (it.codigo || '').trim(), pagina: it.pagina, metodo: it.metodo };
    }).filter(function (it) { return it.desc && it.desc.length >= 2 && !/^\d+([.,]\d+)?$/.test(it.desc); });

    if (!items.length) items = extraerPorPatron(paginas);
    return items;
  }

  /* Respaldo sin encabezado reconocible: "1.00  H87 Pieza  TORNILLO ...  $12.50  $12.50". */
  function extraerPorPatron(paginas) {
    var out = [];
    var re = /^(\d{1,6}(?:[.,]\d{1,3})?)\s+(?:([A-Z0-9]{2,3})\s*[-–]?\s+)?(?:(piezas?|pzas?|pz|servicios?|unidad(?:\s+de\s+servicio)?|kilogramos?|kgs?|litros?|lts?|metros?|mts?|cajas?|paquetes?|pares?|juegos?|rollos?|actividad|no\s+aplica)\s+)?(.{3,}?)\s+\$?\s?\d{1,3}(?:,\d{3})*\.\d{2}\b/i;
    paginas.forEach(function (pg) {
      (pg.lineas || construirLineas(pg.palabras)).forEach(function (l) {
        var texto = l.palabras.map(function (p) { return p.t; }).join(' ');
        var m = texto.match(re);
        if (!m) return;
        var desc = limpiarDesc(m[4]);
        if (!desc || /^(subtotal|total|iva)/i.test(desc)) return;
        var u = resolverUnidad((m[2] || '') + ' ' + (m[3] || ''));
        out.push({ desc: desc, unidad: u.unidad, unidadOriginal: u.original, cant: m[1], codigo: '', pagina: pg.n, metodo: 'patron' });
      });
    });
    return out;
  }

  /* ================================================================== */
  /* 3. Unidades                                                         */
  /* ================================================================== */
  var SAT = {
    H87: 'PZA', EA: 'PZA', C62: 'PZA', XUN: 'PZA', E48: 'SERV', ACT: 'SERV', E51: 'SERV', E54: 'SERV',
    KGM: 'KG', GRM: 'GR', MGM: 'MG', TNE: 'TON', LTR: 'LTS', MLT: 'ML', GLL: 'GAL', A76: 'GAL',
    MTR: 'MTS', CMT: 'CM', MMT: 'MM', MTK: 'M2', MTQ: 'M3', KMT: 'KM',
    XBX: 'CJA', XPK: 'PAQ', XPA: 'PAQ', PR: 'PAR', SET: 'JGO', KT: 'KIT', XKI: 'KIT', XRO: 'ROL', XBO: 'BOT', XBG: 'BOL',
    XBJ: 'CUB', XSA: 'SACO', XBE: 'BULTO', XTU: 'TUBO', XCN: 'LATA', XCX: 'LATA', XBA: 'BARRIL', XLT: 'LOTE', LO: 'LOTE',
    HUR: 'HR', DAY: 'DIA', MON: 'MES', ANN: 'AÑO', XRD: 'TRAMO', XOK: 'BLOQUE', XPC: 'PAQ', XBK: 'CANASTA', XGR: 'GARRAFON', XJR: 'FRASCO', XTB: 'TINA'
  };
  var PALABRAS_UNIDAD = [
    [/^(piezas?|pzas?|pz|pza\.?|pieza\(s\)|pzs)$/, 'PZA'], [/^(servicios?|serv|srv)$/, 'SERV'], [/^unidad de servicio$/, 'SERV'],
    [/^(kilogramos?|kilos?|kgs?|kg\.?)$/, 'KG'], [/^(gramos?|grs?|gr\.?)$/, 'GR'], [/^(toneladas?|ton)$/, 'TON'],
    [/^(litros?|lts?|lt\.?|l)$/, 'LTS'], [/^(mililitros?|ml)$/, 'ML'], [/^(galon(es)?|gal)$/, 'GAL'],
    [/^(metros?|mts?|mt\.?|m)$/, 'MTS'], [/^(metros? cuadrados?|m2)$/, 'M2'], [/^(metros? cubicos?|m3)$/, 'M3'],
    [/^(cajas?|cja|cj)$/, 'CJA'], [/^(paquetes?|paq|pqt|pk)$/, 'PAQ'], [/^(pares?|par)$/, 'PAR'], [/^(juegos?|jgo|jgos)$/, 'JGO'],
    [/^(kits?)$/, 'KIT'], [/^(rollos?|rol|rll)$/, 'ROL'], [/^(botellas?|bot)$/, 'BOT'], [/^(bolsas?|bol)$/, 'BOL'],
    [/^(cubetas?|cub)$/, 'CUB'], [/^(sacos?)$/, 'SACO'], [/^(bultos?)$/, 'BULTO'], [/^(tramos?)$/, 'TRAMO'], [/^(tubos?)$/, 'TUBO'],
    [/^(latas?)$/, 'LATA'], [/^(lotes?)$/, 'LOTE'], [/^(horas?|hr|hrs)$/, 'HR'], [/^(dias?)$/, 'DIA'], [/^(garrafon(es)?)$/, 'GARRAFON'],
    [/^(frascos?)$/, 'FRASCO'], [/^(cientos?)$/, 'CIENTO'], [/^(millares?|millar)$/, 'MILLAR'], [/^(resmas?)$/, 'RESMA'], [/^(blocks?|blocs?)$/, 'BLOCK'],
    [/^(unidad(es)?|no aplica|na|n\/a|elemento|uno)$/, 'PZA']
  ];

  function unidadReconocida(txt) { return !!resolverUnidad(txt).unidad; }

  function resolverUnidad(txt) {
    var original = String(txt || '').replace(/\s+/g, ' ').trim();
    if (!original) return { unidad: '', original: '' };
    var tokens = original.toUpperCase().split(/[\s\-–:/|,()]+/).filter(Boolean);
    for (var i = 0; i < tokens.length; i++) if (SAT[tokens[i]]) return { unidad: SAT[tokens[i]], original: original };
    var n = norm(original).replace(/[^a-z0-9 /()]/g, ' ').replace(/\s+/g, ' ').trim();
    var candidatos = [n].concat(n.split(' '));
    // Primero frases ("unidad de servicio"), luego palabras sueltas.
    for (var j = 0; j < candidatos.length; j++) {
      for (var k = 0; k < PALABRAS_UNIDAD.length; k++) if (PALABRAS_UNIDAD[k][0].test(candidatos[j])) return { unidad: PALABRAS_UNIDAD[k][1], original: original };
    }
    var corta = original.length <= 10 && /^[A-Za-zÁÉÍÓÚáéíóúñÑ.]+$/.test(original) ? original.toUpperCase().replace(/\.$/, '') : '';
    return { unidad: corta, original: original };
  }

  function extraerUnidadMeta(meta) {
    var m = String(meta || '').match(/(?:clave\s*)?unidad(?:\s*de\s*medida)?\s*[:\-]?\s*([A-Z0-9]{2,3}\b[^,;|]*)/i);
    return m ? m[1] : '';
  }

  /* ================================================================== */
  /* 4. Proveedor (emisor)                                               */
  /* ================================================================== */
  var RE_RFC = /\b([A-ZÑ&]{3,4})\s?-?\s?(\d{2})(\d{2})(\d{2})\s?-?\s?([A-Z\d]{3})\b/g;
  var PALABRAS_NO_NOMBRE = /(factura|cfdi|comprobante|fiscal|folio|fecha|serie|rfc|receptor|cliente|domicilio|direcci|calle|c\.?\s*p\.?|tel|correo|email|pagina|p[aá]gina|regimen|r[eé]gimen|lugar|expedici|version|tipo de|uso|moneda|original|copia|www\.|http)/i;

  function proveedoresConocidos() {
    var cat = typeof getCatalog === 'function' ? getCatalog() : [];
    var mapa = {};
    cat.forEach(function (x) {
      var p = String(x.proveedor || '').trim();
      if (!p) return;
      var k = norm(p);
      if (!mapa[k]) mapa[k] = { nombre: p, n: 0, cats: {} };
      mapa[k].n++;
      mapa[k].cats[x.cat] = (mapa[k].cats[x.cat] || 0) + 1;
    });
    return Object.keys(mapa).map(function (k) { return mapa[k]; });
  }

  function claveNombre(s) {
    return norm(s).replace(/\b(s\.?\s*a\.?|de|c\.?\s*v\.?|s\.?\s*de\s*r\.?\s*l\.?|sa|cv|srl|sapi|s\.?\s*c\.?)\b/g, ' ').replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function detectarProveedor(paginas) {
    var lineas = [];
    paginas.slice(0, 2).forEach(function (pg) { (pg.lineas || construirLineas(pg.palabras)).forEach(function (l) { lineas.push(l); }); });
    var textoTodo = ' ' + claveNombre(lineas.map(function (l) { return l.texto; }).join(' ')) + ' ';
    // RFC del emisor (el etiquetado como emisor o el primero que aparece).
    var rfcs = [];
    lineas.forEach(function (l, i) {
      var t = l.texto.toUpperCase(); var m; RE_RFC.lastIndex = 0;
      while ((m = RE_RFC.exec(t))) rfcs.push({ rfc: m[1] + m[2] + m[3] + m[4] + m[5], linea: i, emisor: /emisor|proveedor/i.test(l.texto) || /emisor/i.test((lineas[i - 1] || {}).texto || ''), receptor: /receptor|cliente/i.test(l.texto) });
    });
    var rfcEmisor = (rfcs.filter(function (r) { return r.emisor; })[0] || rfcs.filter(function (r) { return !r.receptor; })[0] || {}).rfc || '';

    // a) Proveedor que ya existe en el Catálogo y aparece en la factura.
    var conocidos = proveedoresConocidos();
    var mejor = null;
    conocidos.forEach(function (p) {
      var k = claveNombre(p.nombre);
      if (k.length < 4) return;
      if (textoTodo.indexOf(' ' + k + ' ') >= 0 && (!mejor || k.length > mejor.k.length)) mejor = { p: p, k: k };
    });
    if (mejor) return { nombre: mejor.p.nombre, rfc: rfcEmisor, origen: 'Catálogo', conocido: mejor.p };

    // b) Etiquetas: "Emisor:", "Nombre del emisor", "Razón social".
    for (var i = 0; i < lineas.length; i++) {
      var l = lineas[i];
      for (var s = 0; s < l.segmentos.length; s++) {
        var seg = l.segmentos[s].t;
        var m = seg.match(/^(?:nombre\s*(?:del?\s*)?emisor|emisor|raz[oó]n\s*social(?:\s*(?:del?\s*)?emisor)?|nombre\s*\/?\s*raz[oó]n\s*social|proveedor|vendedor)\s*:?\s*(.*)$/i);
        if (!m) continue;
        if (/receptor|cliente/i.test(seg)) continue;
        var valor = m[1] || (l.segmentos[s + 1] && l.segmentos[s + 1].t) || '';
        if (!valor && lineas[i + 1]) valor = lineas[i + 1].segmentos[0].t;
        valor = valor.replace(/\bRFC\b.*$/i, '').trim();
        if (valor && valor.length >= 4 && !PALABRAS_NO_NOMBRE.test(valor)) return { nombre: valor, rfc: rfcEmisor, origen: 'Etiqueta "Emisor"' };
      }
    }
    // c) La línea anterior al RFC del emisor.
    var r0 = rfcs.filter(function (r) { return r.rfc === rfcEmisor; })[0];
    if (r0) {
      for (var j = r0.linea; j >= Math.max(0, r0.linea - 3); j--) {
        var cand = lineas[j].segmentos.map(function (sg) { return sg.t; }).filter(function (tx) { return !/rfc/i.test(tx) && !RE_RFC.test(tx.toUpperCase()) && /[A-Za-z]{3}/.test(tx) && !PALABRAS_NO_NOMBRE.test(tx); });
        RE_RFC.lastIndex = 0;
        if (cand.length && cand[0].length >= 5) return { nombre: cand[0].trim(), rfc: rfcEmisor, origen: 'Junto al RFC' };
      }
    }
    // d) El texto más grande de la parte superior de la primera página.
    var pg = paginas[0];
    if (pg) {
      var arriba = (pg.lineas || []).filter(function (l) { return l.y < pg.alto * 0.3 && /[A-Za-z]{4}/.test(l.texto) && !PALABRAS_NO_NOMBRE.test(l.texto); });
      arriba.sort(function (a, b) { return b.h - a.h; });
      if (arriba[0]) return { nombre: arriba[0].segmentos[0].t.trim(), rfc: rfcEmisor, origen: 'Encabezado (revisar)' };
    }
    return { nombre: '', rfc: rfcEmisor, origen: 'No detectado' };
  }

  /* ================================================================== */
  /* 5. Coincidencias con el Catálogo                                    */
  /* ================================================================== */
  var VACIAS = { de: 1, del: 1, la: 1, el: 1, los: 1, las: 1, y: 1, con: 1, para: 1, en: 1, a: 1, por: 1, p: 1, c: 1, x: 1, un: 1, una: 1, al: 1, sin: 1 };
  function tokens(s) {
    return norm(s).replace(/[^a-z0-9ñ]+/g, ' ').trim().split(' ').filter(function (t) { return t && !VACIAS[t]; })
      .map(function (t) { return t.length > 4 && /[a-z]s$/.test(t) ? t.replace(/(es|s)$/, '') : t; });
  }
  function trigramas(s) {
    var t = ' ' + norm(s).replace(/[^a-z0-9ñ]+/g, ' ').trim() + ' ';
    var set = {};
    for (var i = 0; i < t.length - 2; i++) set[t.substr(i, 3)] = 1;
    return set;
  }
  var indiceCatalogo = null;
  function prepararIndice() {
    var cat = typeof getCatalog === 'function' ? getCatalog() : [];
    indiceCatalogo = cat.map(function (item, i) { return { item: item, i: i, n: norm(item.desc).replace(/[^a-z0-9ñ]+/g, ' ').trim(), tk: tokens(item.desc), tg: trigramas(item.desc) }; });
  }
  function similitud(a, b) {
    if (a.n && a.n === b.n) return 1;
    var sa = {}, comunes = 0;
    a.tk.forEach(function (t) { sa[t] = 1; });
    var sb = {}; b.tk.forEach(function (t) { sb[t] = 1; });
    Object.keys(sa).forEach(function (t) { if (sb[t]) comunes++; });
    var na = Object.keys(sa).length, nb = Object.keys(sb).length;
    var dice = na + nb ? 2 * comunes / (na + nb) : 0;
    var inter = 0, ta = Object.keys(a.tg), tb = Object.keys(b.tg);
    ta.forEach(function (g) { if (b.tg[g]) inter++; });
    var jac = (ta.length + tb.length - inter) ? inter / (ta.length + tb.length - inter) : 0;
    var contenido = Math.min(na, nb) ? comunes / Math.min(na, nb) : 0;
    var base = 0.5 * dice + 0.3 * jac + 0.2 * contenido;
    // Si todas las palabras del nombre más corto están en el otro ("Jabonera Rellenable" dentro de
    // "Jabonera Rellenable para baño…"), es muy probablemente el mismo producto.
    if (contenido >= 1 && Math.min(na, nb) >= 2) base = Math.max(base, 0.6 + 0.3 * dice);
    return Math.min(0.99, base);
  }
  function coincidencias(desc) {
    if (!indiceCatalogo) prepararIndice();
    var a = { n: norm(desc).replace(/[^a-z0-9ñ]+/g, ' ').trim(), tk: tokens(desc), tg: trigramas(desc) };
    if (!a.n) return [];
    return indiceCatalogo.map(function (b) { return { item: b.item, score: similitud(a, b) }; })
      .filter(function (r) { return r.score >= 0.42; })
      .sort(function (x, y) { return y.score - x.score; })
      .slice(0, 4);
  }

  /* ================================================================== */
  /* 6. Ventana de revisión                                              */
  /* ================================================================== */
  var estado = { archivos: [], filas: [] };

  function asegurarModal() {
    if ($('lectorFacturasModal')) return;
    var m = document.createElement('div');
    m.id = 'lectorFacturasModal';
    m.className = 'no-print fixed inset-0 z-[135] hidden items-center justify-center bg-slate-950/75 p-2 sm:p-4 backdrop-blur-sm';
    m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-labelledby', 'lectorFacturasTitulo');
    m.innerHTML =
      '<div class="flex h-[94vh] w-full max-w-7xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex items-center justify-between gap-3 bg-slate-900 px-5 py-4 text-white">' +
      '<div><p class="text-[10px] font-black uppercase tracking-[.2em] text-emerald-300">Catálogo</p><h3 id="lectorFacturasTitulo" class="text-lg font-extrabold"><i class="fas fa-file-invoice mr-2 text-emerald-300"></i>Leer factura (PDF)</h3></div>' +
      '<button type="button" data-lf-cerrar class="rounded-lg bg-white/10 px-3 py-2 hover:bg-white/20" aria-label="Cerrar"><i class="fas fa-times"></i></button></div>' +
      '<div id="lectorFacturasCuerpo" class="min-h-0 flex-1 overflow-y-auto bg-slate-50 p-4"></div>' +
      '<div id="lectorFacturasPie" class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-5 py-3"></div></div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) { if (e.target.closest('[data-lf-cerrar]')) cerrar(); });
  }
  function abrirModal() { asegurarModal(); var m = $('lectorFacturasModal'); m.classList.remove('hidden'); m.classList.add('flex'); }
  function cerrar() {
    if (estado.filas.some(function (f) { return f.anadir; }) && estado.fase === 'revision' && !confirm('¿Cerrar sin añadir los productos detectados?')) return;
    var m = $('lectorFacturasModal'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
    estado = { archivos: [], filas: [] };
  }

  function pantallaInicio() {
    estado.fase = 'inicio';
    abrirModal();
    $('lectorFacturasCuerpo').innerHTML =
      '<div class="mx-auto max-w-2xl space-y-4 py-4">' +
      '<label id="lfZona" class="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-emerald-300 bg-white p-10 text-center hover:bg-emerald-50">' +
      '<i class="fas fa-file-pdf text-5xl text-rose-600"></i><span class="text-base font-extrabold text-slate-800">Selecciona o arrastra una o varias facturas en PDF</span>' +
      '<span class="text-xs text-slate-500">Se detectan la descripción, la unidad y el proveedor de cada concepto. El PDF solo se lee: no se guarda. El selector abre en Descargas; desde ahí puedes ir a cualquier carpeta.</span>' +
      '<input id="lfArchivo" type="file" accept="application/pdf,.pdf" multiple class="hidden"></label>' +
      '<label class="flex items-center gap-2 text-xs text-slate-600"><input id="lfForzarOcr" type="checkbox"> Forzar OCR (para PDFs escaneados o cuando el texto sale incompleto)</label>' +
      '<div class="rounded-xl border border-slate-200 bg-white p-3 text-[11px] leading-relaxed text-slate-600"><strong>Cómo funciona:</strong> las facturas electrónicas (CFDI) traen el texto dentro del PDF y se leen de forma exacta. Si una página es una imagen escaneada, se usa el reconocimiento de texto (OCR) que ya incluye Windows. Después podrás revisar, corregir y elegir qué añadir.</div>' +
      '</div>';
    $('lectorFacturasPie').innerHTML = '<span class="text-[11px] text-slate-500">Solo ADMIN y ALMACEN pueden añadir al Catálogo.</span><button type="button" data-lf-cerrar class="rounded-lg bg-slate-200 px-4 py-2 text-sm font-bold text-slate-700">Cerrar</button>';
    var chk = $('lfForzarOcr');
    if (chk) { chk.checked = !!estado.forzarOcr; chk.onchange = function () { estado.forzarOcr = chk.checked; }; }
    var input = $('lfArchivo');
    var zona = $('lfZona');
    // v1.9: selector que abre en Descargas y arrastrar/soltar (evita el congelamiento con Google Drive).
    if (window.SistemaAlmacenPdf) { window.SistemaAlmacenPdf.conectar(zona, input, procesar, { multiple: true }); return; }
    input.onchange = function () { if (input.files && input.files.length) procesar(Array.prototype.slice.call(input.files)); };
    zona.addEventListener('dragover', function (e) { e.preventDefault(); zona.classList.add('bg-emerald-50'); });
    zona.addEventListener('dragleave', function () { zona.classList.remove('bg-emerald-50'); });
    zona.addEventListener('drop', function (e) {
      e.preventDefault();
      var fs = Array.prototype.slice.call(e.dataTransfer.files || []).filter(function (f) { return /\.pdf$/i.test(f.name) || f.type === 'application/pdf'; });
      if (fs.length) procesar(fs);
    });
  }

  function progreso(texto) {
    var p = $('lfProgreso');
    if (p) p.textContent = texto;
  }

  async function procesar(files) {
    estado.fase = 'leyendo';
    $('lectorFacturasCuerpo').innerHTML = '<div class="flex h-full flex-col items-center justify-center gap-3 text-slate-600"><i class="fas fa-spinner fa-spin text-4xl text-emerald-600"></i><p id="lfProgreso" class="text-sm font-bold">Preparando lector…</p></div>';
    $('lectorFacturasPie').innerHTML = '';
    var forzar = false; // la casilla ya no está en pantalla; se leyó antes
    try { forzar = !!estado.forzarOcr; } catch (e) { /* noop */ }
    estado.archivos = [];
    estado.filas = [];
    var errores = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      try {
        var r = await leerPdf(f, { forzarOcr: forzar }, progreso);
        progreso('Analizando ' + f.name + '…');
        var articulos = extraerArticulos(r.paginas);
        var proveedor = detectarProveedor(r.paginas);
        var arch = {
          id: i, nombre: f.name, paginas: r.paginas.length, totalPaginas: r.totalPaginas,
          metodos: r.paginas.map(function (p) { return p.metodo; }), proveedor: proveedor,
          lineas: [].concat.apply([], r.paginas.map(function (p) { return (p.lineas || []).map(function (l) { return { pagina: p.n, texto: l.texto }; }); }))
        };
        estado.archivos.push(arch);
        articulos.forEach(function (a) { estado.filas.push(nuevaFila(a, arch)); });
      } catch (error) {
        console.error(error);
        errores.push(f.name + ': ' + (error && error.message || error));
      }
    }
    if (!estado.archivos.length) {
      $('lectorFacturasCuerpo').innerHTML = '<div class="mx-auto max-w-2xl rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900"><p class="font-extrabold">No se pudo leer el PDF.</p><ul class="mt-2 list-disc pl-5">' + errores.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></div>';
      $('lectorFacturasPie').innerHTML = '<button type="button" id="lfOtra" class="rounded-lg bg-slate-800 px-4 py-2 text-sm font-bold text-white">Elegir otro PDF</button><button type="button" data-lf-cerrar class="rounded-lg bg-slate-200 px-4 py-2 text-sm font-bold text-slate-700">Cerrar</button>';
      $('lfOtra').onclick = pantallaInicio;
      return;
    }
    estado.errores = errores;
    pantallaRevision();
  }

  var filaSeq = 0;
  function categoriaSugerida(desc, matches, prov) {
    if (matches[0] && matches[0].score >= 0.5 && matches[0].item.cat) return matches[0].item.cat;
    if (prov && prov.conocido) {
      var cats = prov.conocido.cats; var mejor = '', n = 0;
      Object.keys(cats).forEach(function (c) { if (cats[c] > n) { n = cats[c]; mejor = c; } });
      if (mejor) return mejor;
    }
    return matches[0] ? matches[0].item.cat || '' : '';
  }
  function nuevaFila(a, arch) {
    var matches = coincidencias(a.desc);
    var existe = matches[0] && matches[0].score >= 0.85;
    return {
      id: ++filaSeq, archivo: arch.id, desc: a.desc, unidad: a.unidad || 'PZA', unidadOriginal: a.unidadOriginal || '',
      cant: a.cant || '', codigo: a.codigo || '', cat: categoriaSugerida(a.desc, matches, arch.proveedor),
      proveedor: arch.proveedor.nombre || '', proveedorEditado: false, matches: matches, anadir: !existe, metodo: a.metodo, pagina: a.pagina
    };
  }

  function opcionesDatalist() {
    var cat = typeof getCatalog === 'function' ? getCatalog() : [];
    var uniq = function (arr) { return arr.filter(function (v, i, a) { return v && a.indexOf(v) === i; }).sort(function (x, y) { return String(x).localeCompare(String(y), 'es'); }); };
    var unidades = uniq(cat.map(function (x) { return String(x.unit || '').trim(); }).concat(['PZA', 'SERV', 'KG', 'GR', 'LTS', 'ML', 'MTS', 'M2', 'M3', 'CJA', 'PAQ', 'PAR', 'JGO', 'KIT', 'ROL', 'BOT', 'BOL', 'CUB', 'GAL', 'TRAMO', 'BULTO', 'SACO', 'LOTE']));
    var categorias = uniq(cat.map(function (x) { return String(x.cat || '').trim(); }));
    var proveedores = uniq(cat.map(function (x) { return String(x.proveedor || '').trim(); }));
    return '<datalist id="lfUnidades">' + unidades.map(function (u) { return '<option value="' + esc(u) + '">'; }).join('') + '</datalist>' +
      '<datalist id="lfCategorias">' + categorias.map(function (u) { return '<option value="' + esc(u) + '">'; }).join('') + '</datalist>' +
      '<datalist id="lfProveedores">' + proveedores.map(function (u) { return '<option value="' + esc(u) + '">'; }).join('') + '</datalist>';
  }

  function htmlCoincidencias(f) {
    if (!f.matches.length) return '<span class="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black uppercase text-emerald-800"><i class="fas fa-check"></i>Sin coincidencias · nuevo</span>';
    return '<ul class="space-y-1">' + f.matches.map(function (m) {
      var pct = Math.round(m.score * 100);
      var color = pct >= 90 ? 'bg-rose-100 text-rose-800' : pct >= 70 ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700';
      return '<li class="text-[11px] leading-snug"><span class="mr-1 rounded px-1.5 py-0.5 font-black ' + color + '">' + pct + '%</span><span class="font-mono text-slate-500">' + esc(m.item.code || '') + '</span> ' + esc(m.item.desc) +
        ' <span class="text-slate-400">· ' + esc(m.item.unit || '—') + ' · ' + esc(m.item.cat || '—') + (m.item.proveedor ? ' · ' + esc(m.item.proveedor) : '') + '</span></li>';
    }).join('') + '</ul>' + (f.matches[0].score >= 0.85 ? '<p class="mt-1 text-[10px] font-bold text-rose-700"><i class="fas fa-triangle-exclamation mr-1"></i>Probablemente ya existe en el Catálogo (no se marcó para añadir).</p>' : '');
  }

  function pantallaRevision() {
    estado.fase = 'revision';
    var cuerpo = $('lectorFacturasCuerpo');
    var html = opcionesDatalist();
    if (estado.errores && estado.errores.length) html += '<div class="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><strong>Algunos archivos no se leyeron:</strong> ' + esc(estado.errores.join(' · ')) + '</div>';
    estado.archivos.forEach(function (a) {
      var ocr = a.metodos.filter(function (m) { return m === 'ocr'; }).length;
      var n = estado.filas.filter(function (f) { return f.archivo === a.id; }).length;
      html += '<section class="mb-4 rounded-xl border border-slate-200 bg-white p-3 shadow-sm" data-lf-archivo="' + a.id + '">' +
        '<div class="flex flex-wrap items-end justify-between gap-3">' +
        '<div class="min-w-0"><p class="truncate text-sm font-extrabold text-slate-900"><i class="fas fa-file-pdf mr-1 text-rose-600"></i>' + esc(a.nombre) + '</p>' +
        '<p class="text-[11px] text-slate-500">' + a.paginas + ' página(s)' + (a.totalPaginas > a.paginas ? ' de ' + a.totalPaginas : '') + ' · ' + (ocr ? ocr + ' leída(s) con OCR' : 'texto digital (exacto)') + ' · ' + n + ' concepto(s) detectado(s)</p></div>' +
        '<div class="flex flex-wrap items-end gap-2"><label class="text-[10px] font-black uppercase tracking-wide text-slate-600">Proveedor detectado <span class="font-medium normal-case text-slate-400">(' + esc(a.proveedor.origen) + (a.proveedor.rfc ? ' · RFC ' + esc(a.proveedor.rfc) : '') + ')</span>' +
        '<input data-lf-prov-archivo="' + a.id + '" list="lfProveedores" value="' + esc(a.proveedor.nombre) + '" class="mt-1 block w-80 max-w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold normal-case" placeholder="Escribe el proveedor"></label>' +
        '<button type="button" data-lf-texto="' + a.id + '" class="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"><i class="fas fa-align-left mr-1"></i>Ver texto detectado</button>' +
        '<button type="button" data-lf-agregar="' + a.id + '" class="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50"><i class="fas fa-plus mr-1"></i>Agregar fila</button></div></div>' +
        '<div data-lf-texto-panel="' + a.id + '" class="mt-3 hidden max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2 font-mono text-[11px]">' +
        a.lineas.map(function (l, idx) { return '<div class="flex items-start gap-2 border-b border-slate-100 py-0.5"><button type="button" title="Agregar esta línea como producto" data-lf-linea="' + a.id + ':' + idx + '" class="shrink-0 rounded bg-emerald-600 px-1.5 text-white hover:bg-emerald-500">+</button><span class="text-slate-400">p' + l.pagina + '</span><span class="whitespace-pre-wrap break-all text-slate-700">' + esc(l.texto) + '</span></div>'; }).join('') +
        '</div>' +
        '<div class="mt-3 overflow-x-auto"><table class="w-full min-w-[1100px] border-collapse text-left text-xs"><thead class="bg-slate-100 text-[10px] uppercase tracking-wider text-slate-600"><tr>' +
        '<th class="p-2 text-center">Añadir</th><th class="p-2">Descripción del producto</th><th class="p-2">Unidad</th><th class="p-2">Categoría</th><th class="p-2">Proveedor</th><th class="p-2 text-right">Cant.</th><th class="p-2 w-[34%]">Coincidencias en el Catálogo</th><th class="p-2"></th></tr></thead>' +
        '<tbody data-lf-tbody="' + a.id + '"></tbody></table></div>' +
        (n ? '' : '<p class="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">No se reconoció la tabla de conceptos. Usa <strong>Ver texto detectado</strong> y el botón <strong>+</strong> de cada línea, o <strong>Agregar fila</strong>.</p>') +
        '</section>';
    });
    cuerpo.innerHTML = html;
    estado.archivos.forEach(function (a) { pintarFilas(a.id); });
    enlazarEventos();
    pintarPie();
  }

  function filaHtml(f) {
    var u = f.unidadOriginal && norm(f.unidadOriginal) !== norm(f.unidad) ? '<span class="mt-0.5 block text-[10px] text-slate-400" title="Texto original en la factura">Factura: ' + esc(f.unidadOriginal) + '</span>' : '';
    return '<tr data-lf-fila="' + f.id + '" class="border-t border-slate-100 align-top ' + (f.anadir ? 'bg-emerald-50/40' : 'bg-white') + '">' +
      '<td class="p-2 text-center"><input type="checkbox" data-lf-campo="anadir" ' + (f.anadir ? 'checked' : '') + ' class="h-4 w-4" aria-label="Añadir al catálogo"></td>' +
      '<td class="p-2"><textarea data-lf-campo="desc" rows="2" class="w-full min-w-[260px] rounded-lg border border-slate-300 px-2 py-1.5 text-xs">' + esc(f.desc) + '</textarea>' + (f.metodo === 'patron' ? '<span class="text-[10px] text-amber-700">Detectado sin tabla: revisa</span>' : '') + '</td>' +
      '<td class="p-2"><input data-lf-campo="unidad" list="lfUnidades" value="' + esc(f.unidad) + '" class="w-24 rounded-lg border border-slate-300 px-2 py-1.5 text-xs font-bold uppercase">' + u + '</td>' +
      '<td class="p-2"><input data-lf-campo="cat" list="lfCategorias" value="' + esc(f.cat) + '" class="w-40 rounded-lg border border-slate-300 px-2 py-1.5 text-xs" placeholder="Obligatoria"></td>' +
      '<td class="p-2"><input data-lf-campo="proveedor" list="lfProveedores" value="' + esc(f.proveedor) + '" class="w-48 rounded-lg border border-slate-300 px-2 py-1.5 text-xs"></td>' +
      '<td class="p-2 text-right font-mono text-slate-600">' + esc(f.cant || '—') + '</td>' +
      '<td class="p-2" data-lf-coinc>' + htmlCoincidencias(f) + '</td>' +
      '<td class="p-2"><button type="button" data-lf-quitar title="Quitar fila" class="rounded p-1 text-rose-600 hover:bg-rose-50"><i class="fas fa-trash"></i></button></td></tr>';
  }

  function pintarFilas(archivoId) {
    var tb = document.querySelector('[data-lf-tbody="' + archivoId + '"]');
    if (!tb) return;
    var filas = estado.filas.filter(function (f) { return f.archivo === archivoId; });
    tb.innerHTML = filas.length ? filas.map(filaHtml).join('') : '<tr><td colspan="8" class="p-4 text-center text-slate-400">Sin conceptos.</td></tr>';
  }

  function filaPorElemento(el) {
    var tr = el.closest('[data-lf-fila]');
    if (!tr) return null;
    var id = Number(tr.dataset.lfFila);
    return { tr: tr, f: estado.filas.filter(function (x) { return x.id === id; })[0] };
  }

  var temporizador = null;
  function enlazarEventos() {
    var cuerpo = $('lectorFacturasCuerpo');
    cuerpo.oninput = function (e) {
      var campo = e.target.dataset.lfCampo;
      if (e.target.dataset.lfProvArchivo != null) {
        var aid = Number(e.target.dataset.lfProvArchivo);
        estado.filas.forEach(function (f) { if (f.archivo === aid && !f.proveedorEditado) f.proveedor = e.target.value; });
        Array.prototype.forEach.call(document.querySelectorAll('[data-lf-tbody="' + aid + '"] [data-lf-campo="proveedor"]'), function (inp) {
          var r = filaPorElemento(inp); if (r && r.f && !r.f.proveedorEditado) inp.value = e.target.value;
        });
        return;
      }
      if (!campo) return;
      var r = filaPorElemento(e.target); if (!r || !r.f) return;
      if (campo === 'anadir') return;
      r.f[campo] = e.target.value;
      if (campo === 'proveedor') r.f.proveedorEditado = true;
      if (campo === 'desc') {
        clearTimeout(temporizador);
        temporizador = setTimeout(function () {
          r.f.matches = coincidencias(r.f.desc);
          var td = r.tr.querySelector('[data-lf-coinc]'); if (td) td.innerHTML = htmlCoincidencias(r.f);
        }, 350);
      }
      pintarPie();
    };
    cuerpo.onchange = function (e) {
      if (e.target.dataset.lfCampo !== 'anadir') return;
      var r = filaPorElemento(e.target); if (!r || !r.f) return;
      r.f.anadir = e.target.checked;
      r.tr.classList.toggle('bg-emerald-50/40', r.f.anadir);
      pintarPie();
    };
    cuerpo.onclick = function (e) {
      var b;
      if ((b = e.target.closest('[data-lf-texto]'))) {
        var panel = document.querySelector('[data-lf-texto-panel="' + b.dataset.lfTexto + '"]'); if (panel) panel.classList.toggle('hidden');
      } else if ((b = e.target.closest('[data-lf-agregar]'))) {
        agregarFila(Number(b.dataset.lfAgregar), '');
      } else if ((b = e.target.closest('[data-lf-linea]'))) {
        var partes = b.dataset.lfLinea.split(':');
        var arch = estado.archivos.filter(function (a) { return a.id === Number(partes[0]); })[0];
        var linea = arch && arch.lineas[Number(partes[1])];
        if (linea) agregarFila(arch.id, linea.texto);
      } else if ((b = e.target.closest('[data-lf-quitar]'))) {
        var r = filaPorElemento(b); if (!r || !r.f) return;
        estado.filas = estado.filas.filter(function (x) { return x !== r.f; });
        pintarFilas(r.f.archivo); pintarPie();
      }
    };
  }

  function agregarFila(archivoId, texto) {
    var arch = estado.archivos.filter(function (a) { return a.id === archivoId; })[0];
    if (!arch) return;
    var partes = String(texto || '').split(/\s{3,}/);
    var u = { unidad: '', original: '' };
    var descTxt = texto;
    if (partes.length > 1) {
      // De una línea de tabla se toma el trozo más largo como descripción y se busca una unidad.
      descTxt = partes.slice().sort(function (a, b) { return b.length - a.length; })[0];
      partes.forEach(function (p) { if (!u.unidad) { var r = resolverUnidad(p); if (r.unidad && p.length <= 20) u = r; } });
    }
    var input = document.querySelector('[data-lf-prov-archivo="' + archivoId + '"]');
    var f = nuevaFila({ desc: limpiarDesc(descTxt), unidad: u.unidad || 'PZA', unidadOriginal: u.original, cant: '', metodo: 'manual' }, arch);
    f.proveedor = input ? input.value : f.proveedor;
    f.anadir = true;
    estado.filas.push(f);
    pintarFilas(archivoId); pintarPie();
    var tr = document.querySelector('[data-lf-fila="' + f.id + '"] textarea'); if (tr) tr.focus();
  }

  function pintarPie() {
    var pie = $('lectorFacturasPie'); if (!pie) return;
    var sel = estado.filas.filter(function (f) { return f.anadir; });
    var repetidas = sel.filter(function (f) { return f.matches[0] && f.matches[0].score >= 0.9; }).length;
    pie.innerHTML = '<div class="text-xs text-slate-600"><strong>' + sel.length + '</strong> de ' + estado.filas.length + ' seleccionado(s) para añadir' + (repetidas ? ' · <span class="font-bold text-rose-700">' + repetidas + ' parecen existir ya</span>' : '') + '</div>' +
      '<div class="flex flex-wrap gap-2"><button type="button" id="lfOtra" class="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700">Leer otro PDF</button>' +
      '<button type="button" data-lf-cerrar class="rounded-lg bg-slate-200 px-4 py-2 text-sm font-bold text-slate-700">Cancelar</button>' +
      '<button type="button" id="lfConfirmar" ' + (sel.length ? '' : 'disabled') + ' class="rounded-lg px-4 py-2 text-sm font-extrabold text-white shadow ' + (sel.length ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-slate-300 cursor-not-allowed') + '"><i class="fas fa-plus mr-1"></i>Añadir ' + sel.length + ' al Catálogo</button></div>';
    $('lfOtra').onclick = function () { if (!sel.length || confirm('Se descartarán los productos detectados. ¿Continuar?')) { var fz = estado.forzarOcr; estado = { archivos: [], filas: [], forzarOcr: fz }; pantallaInicio(); } };
    var ok = $('lfConfirmar'); if (ok) ok.onclick = confirmar;
  }

  async function recargarCatalogoDeCarpeta() {
    try {
      if (typeof salidasDirHandle === 'undefined' || !salidasDirHandle) return;
      var db = await salidasDirHandle.getDirectoryHandle('BASE_DATOS', { create: false });
      var fh = await db.getFileHandle('catalogo.json', { create: false });
      var datos = JSON.parse(await (await fh.getFile()).text());
      if (Array.isArray(datos)) localStorage.setItem('refacciones_db_v7', JSON.stringify(datos));
    } catch (e) { /* se usa la copia local */ }
  }

  async function confirmar() {
    if (!puedeEditar()) { alert('Solo ADMIN y ALMACEN pueden añadir productos al Catálogo.'); return; }
    var sel = estado.filas.filter(function (f) { return f.anadir; });
    var faltan = sel.filter(function (f) { return !String(f.desc).trim() || !String(f.cat).trim() || !String(f.unidad).trim(); });
    if (faltan.length) { alert('Completa la descripción, la unidad y la categoría de todos los productos seleccionados (' + faltan.length + ' pendiente(s)).'); return; }
    var vistos = {};
    for (var i = 0; i < sel.length; i++) {
      var k = norm(sel[i].desc);
      if (vistos[k]) { alert('El producto "' + sel[i].desc + '" está repetido en la selección.'); return; }
      vistos[k] = 1;
    }
    var exactos = sel.filter(function (f) { return f.matches[0] && f.matches[0].score >= 0.9; });
    if (exactos.length && !confirm(exactos.length + ' producto(s) se parecen mucho a otros que ya están en el Catálogo. ¿Añadirlos de todos modos?')) return;
    if (!confirm('¿Añadir ' + sel.length + ' producto(s) al Catálogo?')) return;

    await recargarCatalogoDeCarpeta(); // por si otra computadora agregó productos hace poco
    var catalogo = getCatalog();
    var existentes = {};
    catalogo.forEach(function (x) { existentes[norm(x.desc) + '|' + norm(x.cat)] = 1; });
    var nuevos = [];
    var omitidos = 0;
    sel.forEach(function (f) {
      var desc = String(f.desc).replace(/\s+/g, ' ').trim();
      var cat = String(f.cat).trim();
      if (existentes[norm(desc) + '|' + norm(cat)]) { omitidos++; return; }
      var code = typeof generateIntelligentCode === 'function' ? generateIntelligentCode(cat, catalogo.concat(nuevos)) : '';
      nuevos.push({ code: code, cat: cat, desc: desc, unit: String(f.unidad).trim().toUpperCase(), proveedor: String(f.proveedor || '').trim() });
    });
    if (!nuevos.length) { alert('No se añadió nada: los productos seleccionados ya existen exactamente igual en el Catálogo.'); return; }
    saveCatalog(catalogo.concat(nuevos));
    indiceCatalogo = null;
    try { if (typeof populateCategoryFilter === 'function') populateCategoryFilter(); if (typeof renderCatalogTable === 'function') renderCatalogTable(); } catch (e) { /* noop */ }
    try { if (typeof window.auditRecord === 'function') window.auditRecord('cambio', 'Añadió productos al Catálogo desde factura PDF', nuevos.length + ' producto(s): ' + nuevos.map(function (n) { return n.code; }).join(', ')); } catch (e) { /* noop */ }
    estado.filas = [];
    estado.fase = 'fin';
    alert('Se añadieron ' + nuevos.length + ' producto(s) al Catálogo.' + (omitidos ? '\n' + omitidos + ' se omitieron porque ya existían exactamente igual.' : '') + '\n\nCódigos: ' + nuevos.map(function (n) { return n.code; }).join(', '));
    cerrar();
  }

  /* ================================================================== */
  /* 7. Botón en Base de Datos → Catálogo                                */
  /* ================================================================== */
  function abrirLector() {
    if (!puedeEditar()) { alert('Solo ADMIN y ALMACEN pueden añadir productos al Catálogo.'); return; }
    estado = { archivos: [], filas: [] };
    indiceCatalogo = null;
    pantallaInicio();
  }

  function asegurarBoton() {
    if (!puedeEditar()) return;
    var acciones = $('dbActionButtonsContainer');
    if (!acciones || $('lectorFacturasBoton')) return;
    var excel = acciones.querySelector('button[onclick*="excelFileInput"]');
    if (!excel) return;
    var b = document.createElement('button');
    b.id = 'lectorFacturasBoton';
    b.type = 'button';
    b.className = 'bg-rose-600 hover:bg-rose-700 text-white px-3.5 py-2 rounded-lg text-sm font-medium transition flex items-center gap-1.5 shadow';
    b.title = 'Detectar productos, unidades y proveedor desde una factura en PDF';
    b.innerHTML = '<i class="fas fa-file-invoice"></i> Leer factura (PDF)';
    b.onclick = abrirLector;
    excel.insertAdjacentElement('afterend', b);
  }

  var origSwitch = window.switchDbSection;
  if (typeof origSwitch === 'function') {
    window.switchDbSection = function (section) {
      var r = origSwitch.apply(this, arguments);
      if (section === 'catalogo') setTimeout(asegurarBoton, 0);
      return r;
    };
  }

  window.SistemaAlmacenLectorFacturas = {
    abrir: abrirLector,
    // Expuestos para pruebas y diagnóstico.
    _leerPdf: leerPdf, _extraer: extraerArticulos, _proveedor: detectarProveedor, _lineas: construirLineas,
    _unidad: resolverUnidad, _coincidencias: coincidencias, _procesar: procesar,
    _reiniciarIndice: function () { indiceCatalogo = null; }
  };
})();
