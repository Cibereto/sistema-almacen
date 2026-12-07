/*
 * Sistema Almacén · v1.4 · Inventarios → Excel de entradas desde factura (OCR)
 * ------------------------------------------------------------------
 * 1) "Generar Excel desde factura": lee uno o varios PDF con el lector de
 *    facturas (texto del PDF u OCR del lanzador), detecta productos y
 *    cantidades y descarga un Excel propio para revisarlo:
 *      Hoja "Captura"     → Descripción de Producto (lista desplegable con
 *                           autorrellenado de TODOS los productos), Cantidad,
 *                           Código/Categoría/Unidad (fórmulas), Estado, texto
 *                           leído por OCR y sugerencia.
 *      Hoja "Productos"   → la base completa de productos (Catálogo).
 *      Hoja "Instrucciones".
 * 2) "Cargar Excel de entradas": lee ese Excel ya corregido, muestra una vista
 *    previa y SUMA las cantidades al Inventario General (movimiento de entrada).
 * Nada se carga directo desde el PDF: siempre pasa por el Excel para corregir.
 */
(function () {
  'use strict';

  var LIMITE_AUTO = 0.6;     // similitud mínima para proponer el nombre del Catálogo
  var LIMITE_SUGERENCIA = 0.42;
  var FILAS_EXTRA = 40;      // filas vacías con fórmulas para añadir productos a mano
  var FILAS_VALIDACION = 1000;

  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function norm(v) { return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  function num(v) {
    if (typeof v === 'number') return v;
    var t = String(v == null ? '' : v).trim().replace(/\s/g, '');
    if (!t) return NaN;
    if (t.indexOf(',') >= 0 && t.indexOf('.') >= 0) t = t.lastIndexOf(',') > t.lastIndexOf('.') ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
    else if (t.indexOf(',') >= 0) t = /,\d{3}$/.test(t) ? t.replace(',', '') : t.replace(',', '.');
    var n = Number(t);
    return isFinite(n) ? n : NaN;
  }
  function fmt(n) { n = Number(n || 0); return isFinite(n) ? new Intl.NumberFormat('es-MX', { maximumFractionDigits: 3 }).format(n) : '0'; }
  function rol() { try { return (typeof currentSessionAccount !== 'undefined' && currentSessionAccount) ? String(currentSessionAccount.role || '').trim().toUpperCase() : ''; } catch (e) { return ''; } }
  function puedeEditar() { return ['ADMIN', 'ALMACEN'].indexOf(rol()) >= 0; }
  function catalogo() { try { var c = typeof getCatalog === 'function' ? getCatalog() : []; return Array.isArray(c) ? c : []; } catch (e) { return []; } }
  function lector() { return window.SistemaAlmacenLectorFacturas; }

  /* ================================================================ */
  /* Lista de productos (nombre único para la lista desplegable)       */
  /* ================================================================ */
  function listaProductos() {
    var cat = catalogo().filter(function (p) { return String(p.desc || '').trim(); });
    var cuenta = {};
    cat.forEach(function (p) { var k = norm(p.desc); cuenta[k] = (cuenta[k] || 0) + 1; });
    return cat.map(function (p) {
      var desc = String(p.desc).trim().replace(/\s+/g, ' ');
      var code = String(p.code || '').trim();
      return { nombre: cuenta[norm(desc)] > 1 && code ? desc + ' · ' + code : desc, code: code, cat: String(p.cat || 'SIN CATEGORÍA').trim(), unit: String(p.unit || '').trim(), desc: desc, p: p };
    }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
  }

  /* ================================================================ */
  /* Escritor XLSX mínimo (ZIP sin compresión + SpreadsheetML)         */
  /* ================================================================ */
  var CRC_TABLA = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) { var c = 0xFFFFFFFF; for (var i = 0; i < bytes.length; i++) c = CRC_TABLA[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(archivos) {
    var enc = new TextEncoder(), partes = [], central = [], offset = 0;
    var ahora = new Date();
    var dosHora = (ahora.getHours() << 11) | (ahora.getMinutes() << 5) | (ahora.getSeconds() >> 1);
    var dosFecha = ((ahora.getFullYear() - 1980) << 9) | ((ahora.getMonth() + 1) << 5) | ahora.getDate();
    archivos.forEach(function (a) {
      var nombre = enc.encode(a.nombre), datos = enc.encode(a.texto), crc = crc32(datos);
      var lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, dosHora, true); lh.setUint16(12, dosFecha, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, datos.length, true); lh.setUint32(22, datos.length, true); lh.setUint16(26, nombre.length, true); lh.setUint16(28, 0, true);
      partes.push(new Uint8Array(lh.buffer), nombre, datos);
      var ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, dosHora, true); ch.setUint16(14, dosFecha, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, datos.length, true); ch.setUint32(24, datos.length, true); ch.setUint16(28, nombre.length, true);
      ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), nombre);
      offset += 30 + nombre.length + datos.length;
    });
    var tamCentral = central.reduce(function (s, b) { return s + b.length; }, 0);
    var fin = new DataView(new ArrayBuffer(22));
    fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, archivos.length, true); fin.setUint16(10, archivos.length, true);
    fin.setUint32(12, tamCentral, true); fin.setUint32(16, offset, true);
    return new Blob(partes.concat(central, [new Uint8Array(fin.buffer)]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  function x(v) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function col(n) { var s = ''; n++; while (n) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function celdaTexto(ref, v, s) { return '<c r="' + ref + '" t="inlineStr"' + (s ? ' s="' + s + '"' : '') + '><is><t xml:space="preserve">' + x(v) + '</t></is></c>'; }
  function celdaNum(ref, v, s) { return '<c r="' + ref + '"' + (s ? ' s="' + s + '"' : '') + '><v>' + v + '</v></c>'; }
  function celdaFormula(ref, f, cache, s) { return '<c r="' + ref + '" t="str"' + (s ? ' s="' + s + '"' : '') + '><f>' + x(f) + '</f><v>' + x(cache) + '</v></c>'; }
  function celdaVacia(ref, s) { return '<c r="' + ref + '"' + (s ? ' s="' + s + '"' : '') + '/>'; }

  // Estilos: 0 normal · 1 encabezado · 2 captura (amarillo) · 3 fórmula (gris) · 4 número captura · 5 texto pequeño gris · 6 título
  var ESTILOS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF475569"/><name val="Calibri"/></font><font><sz val="9"/><color rgb="FF64748B"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF115E59"/><name val="Calibri"/></font></fonts>' +
    '<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFEF9C3"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="7">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyProtection="1"><protection locked="0"/></xf>' +
    '<xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyProtection="1"><protection locked="0"/></xf>' +
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>' +
    '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '<dxfs count="3"><dxf><font><color rgb="FF9F1239"/></font><fill><patternFill><bgColor rgb="FFFFE4E6"/></patternFill></fill></dxf><dxf><font><color rgb="FF92400E"/></font><fill><patternFill><bgColor rgb="FFFEF3C7"/></patternFill></fill></dxf><dxf><font><color rgb="FF065F46"/></font><fill><patternFill><bgColor rgb="FFD1FAE5"/></patternFill></fill></dxf></dxfs>' +
    '</styleSheet>';

  function hoja(filasXml, extra) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      (extra.vista || '') + (extra.cols || '') + '<sheetData>' + filasXml + '</sheetData>' + (extra.filtro || '') + (extra.formato || '') + (extra.validacion || '') +
      '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>' + (extra.pagina || '') + '</worksheet>';
  }

  function construirXlsx(filas, nombreFactura) {
    var prods = listaProductos();
    if (!prods.length) throw new Error('El Catálogo está vacío: no hay productos para la lista de autorrellenado.');
    var N = prods.length + 1;                       // última fila de Productos
    var R = 'Productos!$A$2:$A$' + N;
    var porNombre = {};
    prods.forEach(function (p) { porNombre[norm(p.nombre)] = p; });

    /* ---- Hoja Captura ---- */
    var enc = ['Descripción de Producto', 'Cantidad', 'Código', 'Categoría', 'Unidad', 'Estado', 'Texto leído (OCR)', 'Sugerencia', 'Unidad leída', 'Origen'];
    var xml = '<row r="1" ht="30" customHeight="1">' + enc.map(function (h, i) { return celdaTexto(col(i) + '1', h, 1); }).join('') + '</row>';
    var total = filas.length + FILAS_EXTRA;
    for (var i = 0; i < total; i++) {
      var r = i + 2, f = filas[i] || null;
      var nombre = f ? f.nombre : '';
      var p = nombre ? porNombre[norm(nombre)] : null;
      var qty = f && isFinite(f.qty) ? f.qty : '';
      var estado = !nombre && qty === '' ? '' : (!p ? 'CORREGIR NOMBRE' : (qty === '' ? 'FALTA CANTIDAD' : 'OK'));
      var busca = function (c) { return 'IF($A' + r + '="","",IFERROR(INDEX(Productos!$' + c + '$2:$' + c + '$' + N + ',MATCH($A' + r + ',' + R + ',0)),""))'; };
      xml += '<row r="' + r + '">' +
        (nombre ? celdaTexto('A' + r, nombre, 2) : celdaVacia('A' + r, 2)) +
        (qty !== '' ? celdaNum('B' + r, qty, 4) : celdaVacia('B' + r, 4)) +
        celdaFormula('C' + r, busca('B'), p ? p.code : '', 3) +
        celdaFormula('D' + r, busca('C'), p ? p.cat : '', 3) +
        celdaFormula('E' + r, busca('D'), p ? p.unit : '', 3) +
        celdaFormula('F' + r, 'IF(AND($A' + r + '="",$B' + r + '=""),"",IF(COUNTIF(' + R + ',$A' + r + ')=0,"CORREGIR NOMBRE",IF($B' + r + '="","FALTA CANTIDAD","OK")))', estado, 3) +
        (f ? celdaTexto('G' + r, f.ocr, 5) + celdaTexto('H' + r, f.sugerencia || '', 5) + celdaTexto('I' + r, f.unidadLeida || '', 5) + celdaTexto('J' + r, f.origen || '', 5) : '') +
        '</row>';
    }
    var ult = total + 1;
    var captura = hoja(xml, {
      vista: '<sheetViews><sheetView workbookViewId="0" tabSelected="1"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>',
      cols: '<cols><col min="1" max="1" width="58" customWidth="1"/><col min="2" max="2" width="11" customWidth="1"/><col min="3" max="3" width="14" customWidth="1"/><col min="4" max="4" width="22" customWidth="1"/><col min="5" max="5" width="9" customWidth="1"/><col min="6" max="6" width="18" customWidth="1"/><col min="7" max="7" width="46" customWidth="1"/><col min="8" max="8" width="40" customWidth="1"/><col min="9" max="9" width="12" customWidth="1"/><col min="10" max="10" width="26" customWidth="1"/></cols>',
      filtro: '<autoFilter ref="A1:J' + ult + '"/>',
      formato: '<conditionalFormatting sqref="A2:F' + FILAS_VALIDACION + '">' +
        '<cfRule type="expression" dxfId="0" priority="1"><formula>$F2="CORREGIR NOMBRE"</formula></cfRule>' +
        '<cfRule type="expression" dxfId="1" priority="2"><formula>$F2="FALTA CANTIDAD"</formula></cfRule>' +
        '</conditionalFormatting><conditionalFormatting sqref="F2:F' + FILAS_VALIDACION + '"><cfRule type="cellIs" dxfId="2" priority="3" operator="equal"><formula>"OK"</formula></cfRule></conditionalFormatting>',
      validacion: '<dataValidations count="2">' +
        '<dataValidation type="list" errorStyle="warning" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="Producto no encontrado" error="Ese nombre no está en la lista de productos. Elige uno de la lista (escribe parte del nombre para buscar) o deja la fila para revisarla." promptTitle="Descripción de Producto" prompt="Escribe parte del nombre y elige de la lista." sqref="A2:A' + FILAS_VALIDACION + '"><formula1>ListaProductos</formula1></dataValidation>' +
        '<dataValidation type="decimal" errorStyle="stop" allowBlank="1" showErrorMessage="1" errorTitle="Cantidad" error="Escribe un número mayor o igual a 0." operator="greaterThanOrEqual" sqref="B2:B' + FILAS_VALIDACION + '"><formula1>0</formula1></dataValidation>' +
        '</dataValidations>',
      pagina: '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
    });
    captura = captura.replace('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');

    /* ---- Hoja Productos ---- */
    var px = '<row r="1">' + ['Descripción de Producto', 'Código', 'Categoría', 'Unidad'].map(function (h, i) { return celdaTexto(col(i) + '1', h, 1); }).join('') + '</row>';
    prods.forEach(function (p, i) {
      var r = i + 2;
      px += '<row r="' + r + '">' + celdaTexto('A' + r, p.nombre) + celdaTexto('B' + r, p.code) + celdaTexto('C' + r, p.cat) + celdaTexto('D' + r, p.unit) + '</row>';
    });
    var productos = hoja(px, {
      vista: '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>',
      cols: '<cols><col min="1" max="1" width="60" customWidth="1"/><col min="2" max="2" width="14" customWidth="1"/><col min="3" max="3" width="24" customWidth="1"/><col min="4" max="4" width="10" customWidth="1"/></cols>',
      filtro: '<autoFilter ref="A1:D' + N + '"/>'
    });

    /* ---- Hoja Instrucciones ---- */
    var ins = [
      ['Excel de entradas para el Inventario General', 6],
      ['Generado: ' + new Date().toLocaleString('es-MX') + (nombreFactura ? ' · Factura(s): ' + nombreFactura : '')],
      [''],
      ['1. En la hoja "Captura" revisa cada fila. Las filas en ROJO tienen un nombre que no existe en la lista de productos.'],
      ['2. Corrige la columna "Descripción de Producto": escribe parte del nombre y elige de la lista desplegable (autorrellenado con toda la base de productos).'],
      ['   La columna "Texto leído (OCR)" muestra lo que se leyó en la factura y "Sugerencia" el producto más parecido.'],
      ['3. Revisa la "Cantidad". Las filas en AMARILLO no tienen cantidad. Borra las filas que no quieras sumar.'],
      ['4. Código, Categoría y Unidad se llenan solos. Estado debe decir OK.'],
      ['5. Guarda el archivo y cárgalo en Base de Datos → Inventarios → Inventario General → "Cargar Excel de entradas (suma)".'],
      ['   Las cantidades se SUMAN a la existencia actual de cada producto. No cambies el nombre de las hojas ni los encabezados.'],
      ['6. Si un producto no existe en el Catálogo, primero regístralo en el Catálogo y vuelve a generar o corregir el Excel.']
    ];
    var ix = ins.map(function (l, i) { return '<row r="' + (i + 1) + '">' + celdaTexto('A' + (i + 1), l[0], l[1] || 0) + '</row>'; }).join('');
    var instrucciones = hoja(ix, { cols: '<cols><col min="1" max="1" width="140" customWidth="1"/></cols>' });

    var archivos = [
      { nombre: '[Content_Types].xml', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { nombre: '_rels/.rels', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { nombre: 'xl/workbook.xml', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="Captura" sheetId="1" r:id="rId1"/><sheet name="Productos" sheetId="2" r:id="rId2"/><sheet name="Instrucciones" sheetId="3" r:id="rId3"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Captura!$A$1:$J$' + ult + '</definedName><definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">Productos!$A$1:$D$' + N + '</definedName><definedName name="ListaProductos">' + R + '</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>' },
      { nombre: 'xl/_rels/workbook.xml.rels', texto: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { nombre: 'xl/styles.xml', texto: ESTILOS },
      { nombre: 'xl/worksheets/sheet1.xml', texto: captura },
      { nombre: 'xl/worksheets/sheet2.xml', texto: productos },
      { nombre: 'xl/worksheets/sheet3.xml', texto: instrucciones }
    ];
    return zip(archivos);
  }

  /* ================================================================ */
  /* 1) PDF → filas detectadas                                         */
  /* ================================================================ */
  async function leerFacturas(files, progreso) {
    var L = lector();
    if (!L || !L._leerPdf) throw new Error('El lector de facturas no está disponible.');
    if (L._reiniciarIndice) L._reiniciarIndice();
    var prods = listaProductos();
    var porCodigo = {};
    prods.forEach(function (p) { if (p.code) porCodigo[norm(p.code)] = p; });
    var porDesc = {};
    prods.forEach(function (p) { var k = norm(p.desc) + '|' + norm(p.cat); if (!porDesc[k]) porDesc[k] = p; });
    var porItem = { get: function (it) { if (!it) return null; return (it.code && porCodigo[norm(it.code)]) || porDesc[norm(it.desc) + '|' + norm(it.cat)] || null; } };
    var filas = [], errores = [], nombres = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      try {
        progreso('Leyendo ' + f.name + '…');
        var r = await L._leerPdf(f, { forzarOcr: false }, progreso);
        var arts = L._extraer(r.paginas);
        nombres.push(f.name);
        arts.forEach(function (a) {
          var texto = String(a.desc || '').trim();
          if (!texto) return;
          var matches = L._coincidencias(texto) || [];
          var mejor = matches[0];
          var prod = mejor && mejor.score >= LIMITE_AUTO ? porItem.get(mejor.item) : null;
          if (!prod && a.codigo && porCodigo[norm(a.codigo)]) prod = porCodigo[norm(a.codigo)];
          var sug = !prod && mejor && mejor.score >= LIMITE_SUGERENCIA ? porItem.get(mejor.item) : null;
          var q = num(a.cant);
          filas.push({
            nombre: prod ? prod.nombre : texto, ocr: texto, qty: isFinite(q) && q >= 0 ? q : NaN,
            sugerencia: prod ? (mejor && mejor.score < 0.999 ? 'Coincidencia ' + Math.round(mejor.score * 100) + '%' : 'Coincidencia exacta') : (sug ? sug.nombre + ' (' + Math.round(mejor.score * 100) + '%)' : 'Sin coincidencia'),
            unidadLeida: a.unidadOriginal || a.unidad || '', origen: f.name + (a.pagina ? ' · pág. ' + a.pagina : ''), ok: !!prod
          });
        });
      } catch (e) {
        console.error(e);
        errores.push(f.name + ': ' + (e && e.message || e));
      }
    }
    return { filas: filas, errores: errores, nombres: nombres };
  }

  function modal(id, titulo, cuerpo, pie, ancho) {
    var m = $(id);
    if (!m) {
      m = document.createElement('div');
      m.id = id;
      m.className = 'no-print fixed inset-0 z-[135] hidden items-center justify-center bg-slate-950/70 p-2 sm:p-4 backdrop-blur-sm';
      m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
      document.body.appendChild(m);
    }
    m.innerHTML = '<div class="flex max-h-[94vh] w-full ' + (ancho || 'max-w-4xl') + ' flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">' +
      '<div class="flex items-center justify-between gap-3 bg-teal-900 px-5 py-3 text-white"><div><p class="text-[10px] font-black uppercase tracking-[.2em] text-teal-200">Inventario General</p><h3 class="text-base font-extrabold">' + titulo + '</h3></div>' +
      '<button type="button" data-eo-cerrar class="rounded-lg bg-white/10 px-3 py-1 text-sm font-bold hover:bg-white/20" aria-label="Cerrar">✕</button></div>' +
      '<div id="' + id + 'Cuerpo" class="flex-1 space-y-3 overflow-auto p-4">' + cuerpo + '</div>' +
      '<div id="' + id + 'Pie" class="flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">' + (pie || '') + '</div></div>';
    m.querySelectorAll('[data-eo-cerrar]').forEach(function (b) { b.onclick = function () { cerrar(id); }; });
    m.classList.remove('hidden'); m.classList.add('flex');
    return m;
  }
  function cerrar(id) { var m = $(id); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }
  function pieCerrar(id, txt) { return '<button type="button" data-eo-cerrar2="' + id + '" class="rounded-lg bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700">' + (txt || 'Cerrar') + '</button>'; }
  function enlazarCerrar(m) { m.querySelectorAll('[data-eo-cerrar2]').forEach(function (b) { b.onclick = function () { cerrar(b.getAttribute('data-eo-cerrar2')); }; }); }

  function abrirGenerador() {
    if (!puedeEditar()) { alert('Solo ADMIN y ALMACEN pueden generar el Excel de entradas.'); return; }
    var m = modal('eoGenerarModal', '<i class="fas fa-file-invoice mr-2"></i>Generar Excel desde factura (PDF / OCR)',
      '<p class="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs text-blue-950">Selecciona una o varias facturas en PDF. Se detectarán los productos y cantidades (texto del PDF u OCR si es escaneada) y se descargará un <strong>Excel para revisar</strong>. Nada se suma todavía: corrige los nombres en el Excel con la lista desplegable y después cárgalo con <strong>"Cargar Excel de entradas (suma)"</strong>.</p>' +
      '<label class="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-teal-300 bg-teal-50 p-8 text-center hover:bg-teal-100"><i class="fas fa-file-pdf text-4xl text-teal-700"></i><span class="text-sm font-bold text-teal-900">Elegir o arrastrar PDF de factura(s)</span><span class="text-[11px] text-teal-800">El selector abre en Descargas; desde ahí puedes ir a cualquier carpeta.</span><input id="eoPdfInput" type="file" accept=".pdf,application/pdf" multiple class="hidden"></label>' +
      '<p class="text-[11px] text-slate-500">También puedes descargar el Excel vacío (solo con la lista de productos) para capturar a mano.</p>',
      pieCerrar('eoGenerarModal', 'Cancelar') + '<button type="button" id="eoVacio" class="rounded-lg border border-teal-300 bg-white px-4 py-2 text-xs font-bold text-teal-900"><i class="fas fa-file-excel mr-1"></i>Descargar Excel vacío</button>', 'max-w-2xl');
    enlazarCerrar(m);
    if (window.SistemaAlmacenPdf) window.SistemaAlmacenPdf.conectar($('eoPdfInput').parentElement, $('eoPdfInput'), procesar, { multiple: true });
    else $('eoPdfInput').onchange = function (e) { var fs = Array.prototype.slice.call(e.target.files || []); if (fs.length) procesar(fs); };
    $('eoVacio').onclick = function () {
      try { descargar(construirXlsx([], ''), 'Entradas_inventario_' + sello() + '.xlsx'); auditar('Descargó Excel de entradas vacío', ''); }
      catch (err) { alert(err.message || err); }
    };
  }
  function sello() { var d = new Date(); var p = function (n) { return String(n).padStart(2, '0'); }; return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()); }
  function descargar(blob, nombre) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = nombre; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
  }
  function auditar(etiqueta, detalle) { try { if (typeof window.auditRecord === 'function') window.auditRecord('inventario', etiqueta, detalle || ''); } catch (e) { /* noop */ } }

  async function procesar(files) {
    var cuerpo = $('eoGenerarModalCuerpo'), pie = $('eoGenerarModalPie');
    cuerpo.innerHTML = '<div class="flex flex-col items-center justify-center gap-3 py-10 text-slate-600"><i class="fas fa-spinner fa-spin text-4xl text-teal-600"></i><p id="eoProgreso" class="text-sm font-bold">Preparando lector…</p></div>';
    pie.innerHTML = '';
    var r;
    try { r = await leerFacturas(files, function (t) { var p = $('eoProgreso'); if (p) p.textContent = t; }); }
    catch (e) { r = { filas: [], errores: [e.message || String(e)], nombres: [] }; }
    var ok = r.filas.filter(function (f) { return f.ok; }).length;
    var corregir = r.filas.length - ok;
    var sinCant = r.filas.filter(function (f) { return !isFinite(f.qty); }).length;
    var nombre = 'Entradas_inventario_' + sello() + '.xlsx';
    cuerpo.innerHTML =
      (r.errores.length ? '<div class="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900"><strong>No se pudo leer:</strong><ul class="mt-1 list-disc pl-5">' + r.errores.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></div>' : '') +
      '<div class="grid grid-cols-2 gap-2 md:grid-cols-4">' +
      '<div class="rounded-lg border border-slate-200 bg-white p-3"><p class="text-[10px] font-bold uppercase text-slate-500">Productos detectados</p><p class="mt-1 text-xl font-black text-slate-800">' + r.filas.length + '</p></div>' +
      '<div class="rounded-lg border border-emerald-200 bg-emerald-50 p-3"><p class="text-[10px] font-bold uppercase text-emerald-700">Coinciden con Catálogo</p><p class="mt-1 text-xl font-black text-emerald-900">' + ok + '</p></div>' +
      '<div class="rounded-lg border border-rose-200 bg-rose-50 p-3"><p class="text-[10px] font-bold uppercase text-rose-700">Por corregir nombre</p><p class="mt-1 text-xl font-black text-rose-900">' + corregir + '</p></div>' +
      '<div class="rounded-lg border border-amber-200 bg-amber-50 p-3"><p class="text-[10px] font-bold uppercase text-amber-700">Sin cantidad</p><p class="mt-1 text-xl font-black text-amber-900">' + sinCant + '</p></div></div>' +
      (r.filas.length ? '<div class="max-h-[45vh] overflow-auto rounded-xl border border-slate-200"><table class="w-full text-left text-xs"><thead class="sticky top-0 bg-slate-100 text-[10px] uppercase text-slate-600"><tr><th class="p-2">Descripción propuesta</th><th class="p-2 text-right">Cantidad</th><th class="p-2">Texto leído</th><th class="p-2">Sugerencia</th></tr></thead><tbody>' +
        r.filas.map(function (f) { return '<tr class="border-t border-slate-100 ' + (f.ok ? '' : 'bg-rose-50') + '"><td class="p-2 font-semibold">' + esc(f.nombre) + '</td><td class="p-2 text-right">' + (isFinite(f.qty) ? fmt(f.qty) : '<span class="text-amber-700">—</span>') + '</td><td class="p-2 text-slate-500">' + esc(f.ocr) + '</td><td class="p-2 text-[11px] text-slate-500">' + esc(f.sugerencia) + '</td></tr>'; }).join('') +
        '</tbody></table></div>' : '<p class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">No se detectaron productos. Puedes descargar el Excel de todos modos y capturar a mano.</p>') +
      '<p class="text-[11px] text-slate-500">Abre el Excel, corrige las filas en rojo con la lista desplegable de la columna "Descripción de Producto", guarda y cárgalo con "Cargar Excel de entradas (suma)".</p>';
    pie.innerHTML = pieCerrar('eoGenerarModal') + '<button type="button" id="eoDescargar" class="rounded-lg bg-teal-700 px-4 py-2 text-xs font-bold text-white"><i class="fas fa-file-excel mr-1"></i>Descargar Excel</button>';
    enlazarCerrar($('eoGenerarModal'));
    var generar = function () {
      try { descargar(construirXlsx(r.filas, r.nombres.join(', ')), nombre); auditar('Generó Excel de entradas desde factura', r.nombres.join(', ') + '; ' + r.filas.length + ' fila(s), ' + corregir + ' por corregir.'); }
      catch (e) { alert(e.message || e); }
    };
    $('eoDescargar').onclick = generar;
    if (r.filas.length) generar();
  }

  /* ================================================================ */
  /* 2) Excel corregido → vista previa → sumar entradas                */
  /* ================================================================ */
  var pendiente = null;

  function resolver(desc, code, cat) {
    var c = catalogo();
    var d = norm(desc);
    if (d) {
      var exactos = c.filter(function (p) { return norm(p.desc) === d; });
      if (exactos.length === 1) return exactos[0];
      if (exactos.length > 1) {
        if (code) { var a = exactos.filter(function (p) { return norm(p.code) === norm(code); }); if (a.length) return a[0]; }
        if (cat) { var b = exactos.filter(function (p) { return norm(p.cat) === norm(cat); }); if (b.length === 1) return b[0]; }
        return { ambiguo: true };
      }
      var partes = String(desc).split(' · ');
      if (partes.length > 1) {
        var cod = norm(partes.pop()), resto = norm(partes.join(' · '));
        var e = c.filter(function (p) { return norm(p.code) === cod && norm(p.desc) === resto; });
        if (e.length) return e[0];
      }
      return null; // la descripción manda: si no existe, se debe corregir
    }
    if (code) { var k = c.filter(function (p) { return norm(p.code) === norm(code); }); if (k.length) return k[0]; }
    return null;
  }

  function parsear(matriz) {
    if (!Array.isArray(matriz) || !matriz.length) throw new Error('El archivo no contiene filas.');
    var h = (matriz[0] || []).map(function (v) { return norm(v).replace(/[^a-z0-9]/g, ''); });
    var idx = function (pats) { return h.findIndex(function (x) { return pats.some(function (p) { return x === p || x.indexOf(p) === 0; }); }); };
    var iDesc = idx(['descripciondeproducto', 'descripcion', 'producto', 'articulo']);
    var iQty = idx(['cantidad', 'cant']);
    var iCode = idx(['codigo', 'clave']);
    var iCat = idx(['categoria']);
    if (iDesc < 0 || iQty < 0) throw new Error('No se encontraron las columnas "Descripción de Producto" y "Cantidad". Usa el Excel generado por el sistema.');
    if (!catalogo().length) throw new Error('El Catálogo está vacío.');
    var items = {}, orden = [], errores = [], omitidas = 0;
    for (var i = 1; i < matriz.length; i++) {
      var f = matriz[i] || [];
      var desc = String(f[iDesc] == null ? '' : f[iDesc]).trim();
      var qtyTxt = String(f[iQty] == null ? '' : f[iQty]).trim();
      var code = iCode >= 0 ? String(f[iCode] == null ? '' : f[iCode]).trim() : '';
      var cat = iCat >= 0 ? String(f[iCat] == null ? '' : f[iCat]).trim() : '';
      if (!desc && !qtyTxt) continue;
      if (!qtyTxt) { omitidas++; continue; }
      var q = num(f[iQty]);
      if (!isFinite(q) || q < 0) { errores.push('Fila ' + (i + 1) + ': cantidad no válida ("' + qtyTxt + '").'); continue; }
      if (q === 0) { omitidas++; continue; }
      if (!desc) { errores.push('Fila ' + (i + 1) + ': falta la Descripción de Producto.'); continue; }
      var p = resolver(desc, code, cat);
      if (p && p.ambiguo) { errores.push('Fila ' + (i + 1) + ': "' + desc + '" existe en varias categorías; elígelo de la lista (incluye el código).'); continue; }
      if (!p) { errores.push('Fila ' + (i + 1) + ': "' + desc + '" no está en la lista de productos. Corrígelo con la lista desplegable.'); continue; }
      var key = String(p.code || '').trim() ? 'C:' + String(p.code).trim().toUpperCase() : 'D:' + norm(p.desc) + '|' + norm(p.cat);
      if (items[key]) { items[key].qty += q; items[key].filas.push(i + 1); }
      else { items[key] = { code: String(p.code || '').trim(), cat: String(p.cat || 'SIN CATEGORÍA').trim(), desc: String(p.desc || '').trim(), unit: String(p.unit || '').trim(), qty: q, filas: [i + 1] }; orden.push(key); }
    }
    return { items: orden.map(function (k) { return items[k]; }), errores: errores, omitidas: omitidas };
  }

  async function cargarExcel(ev) {
    var input = ev.target, file = input.files && input.files[0];
    if (!file) return;
    try {
      if (!puedeEditar()) throw new Error('Solo ADMIN y ALMACEN pueden sumar entradas al inventario.');
      if (!window.XLSX) throw new Error('No está disponible el lector de Excel.');
      var API = window.SistemaAlmacenInventarios;
      if (!API || typeof API.addEntries !== 'function') throw new Error('El módulo de Inventarios no está disponible.');
      await API.refresh();
      var g = API.getGeneral();
      if (!g || !g.loadedAt) throw new Error('Primero crea la carga inicial del Inventario General.');
      var wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
      var nombreHoja = wb.SheetNames.indexOf('Captura') >= 0 ? 'Captura' : wb.SheetNames[0];
      var matriz = XLSX.utils.sheet_to_json(wb.Sheets[nombreHoja], { header: 1, defval: '' });
      var r = parsear(matriz);
      if (r.errores.length) {
        modal('eoCargarModal', 'Hay filas por corregir en el Excel',
          '<p class="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">No se sumó nada. Corrige estas filas en el Excel (hoja "' + esc(nombreHoja) + '") y vuelve a cargarlo:</p><ul class="list-disc space-y-1 pl-5 text-xs text-slate-700">' + r.errores.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>',
          pieCerrar('eoCargarModal'), 'max-w-3xl');
        enlazarCerrar($('eoCargarModal'));
        return;
      }
      if (!r.items.length) throw new Error('No hay filas con cantidad mayor a 0 para sumar.');
      var actuales = {};
      try { (API.calculateGeneral() || []).forEach(function (row) { actuales[String(row.code || '').trim().toUpperCase() || ('D:' + norm(row.desc))] = row.current; }); } catch (e) { /* noop */ }
      pendiente = { items: r.items, archivo: file.name };
      var m = modal('eoCargarModal', 'Sumar entradas al Inventario General',
        '<p class="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">Se <strong>sumarán</strong> estas cantidades a la existencia actual de cada producto (fecha de entrada: ' + esc(new Date().toLocaleString('es-MX')) + '). Archivo: ' + esc(file.name) + '. Productos: ' + r.items.length + (r.omitidas ? '. Filas sin cantidad omitidas: ' + r.omitidas : '') + '.</p>' +
        '<div class="max-h-[50vh] overflow-auto rounded-xl border border-slate-200"><table class="w-full text-left text-xs"><thead class="sticky top-0 bg-slate-100 text-[10px] uppercase text-slate-600"><tr><th class="p-2">Categoría</th><th class="p-2">Descripción</th><th class="p-2">Unidad</th><th class="p-2 text-right">Existencia actual</th><th class="p-2 text-right">Entrada</th><th class="p-2 text-right">Quedará</th></tr></thead><tbody>' +
        r.items.map(function (it) {
          var act = actuales[it.code.toUpperCase() || ('D:' + norm(it.desc))];
          var a = Number(act || 0);
          return '<tr class="border-t border-slate-100"><td class="p-2">' + esc(it.cat) + '</td><td class="p-2 font-semibold">' + esc(it.desc) + (it.filas.length > 1 ? ' <span class="text-[10px] text-slate-400">(filas ' + it.filas.join(', ') + ')</span>' : '') + '</td><td class="p-2">' + esc(it.unit || '—') + '</td><td class="p-2 text-right">' + fmt(a) + '</td><td class="p-2 text-right font-bold text-emerald-800">+' + fmt(it.qty) + '</td><td class="p-2 text-right font-black">' + fmt(a + it.qty) + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<label class="block text-xs font-bold text-slate-600">Observaciones (opcional)<input id="eoNota" class="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Factura, proveedor…"></label>',
        pieCerrar('eoCargarModal', 'Cancelar') + '<button type="button" id="eoConfirmar" class="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white"><i class="fas fa-plus mr-1"></i>Sumar al inventario</button>', 'max-w-5xl');
      enlazarCerrar(m);
      $('eoConfirmar').onclick = confirmar;
    } catch (e) {
      alert(e.message || 'No se pudo procesar el Excel.');
    } finally { input.value = ''; }
  }

  async function confirmar() {
    if (!pendiente) return;
    var b = $('eoConfirmar'); b.disabled = true;
    try {
      var nota = ($('eoNota') || {}).value || '';
      var res = await window.SistemaAlmacenInventarios.addEntries(pendiente.items, { source: 'excel-entradas', sourceFile: pendiente.archivo, note: nota });
      cerrar('eoCargarModal');
      auditar('Sumó entradas al Inventario General desde Excel', pendiente.archivo + '; ' + res.count + ' producto(s).');
      var st = $('inventoryGlobalStatus');
      if (st) st.textContent = 'Entradas del Excel sumadas al Inventario General (' + res.count + ' producto(s))' + (res.synced ? ' y sincronizadas.' : '; falta sincronizar con BASE_DATOS.');
      alert('Se sumaron las entradas de ' + res.count + ' producto(s) al Inventario General.');
      pendiente = null;
    } catch (e) { alert(e.message || 'No se pudo guardar.'); }
    finally { b.disabled = false; }
  }

  /* ================================================================ */
  /* Botones en Inventarios → Inventario General                       */
  /* ================================================================ */
  function asegurarBarra() {
    var panel = $('inventoryPanelGeneral');
    if (!panel || $('eoBarra')) return;
    var barra = document.createElement('div');
    barra.id = 'eoBarra';
    barra.setAttribute('data-inventory-write', '');
    barra.className = 'flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 p-3';
    barra.innerHTML = '<button type="button" id="eoBtnGenerar" class="rounded-lg bg-indigo-700 px-3 py-2 text-xs font-bold text-white"><i class="fas fa-file-invoice mr-1"></i>Generar Excel desde factura (OCR)</button>' +
      '<button type="button" id="eoBtnCargar" class="rounded-lg bg-emerald-700 px-3 py-2 text-xs font-bold text-white"><i class="fas fa-file-excel mr-1"></i>Cargar Excel de entradas (suma)</button>' +
      '<input id="eoExcelInput" type="file" accept=".xlsx,.xls" class="hidden">' +
      '<span class="text-[10px] text-indigo-900">Lee la factura, descarga un Excel con la lista de todos los productos para corregir nombres y después lo carga sumando las cantidades.</span>';
    var cab = panel.firstElementChild;
    if (cab && cab.nextSibling) panel.insertBefore(barra, cab.nextSibling); else panel.appendChild(barra);
    $('eoBtnGenerar').onclick = abrirGenerador;
    $('eoBtnCargar').onclick = function () { if (!puedeEditar()) { alert('Solo ADMIN y ALMACEN pueden sumar entradas.'); return; } $('eoExcelInput').click(); };
    $('eoExcelInput').onchange = cargarExcel;
    visibilidad();
  }
  function visibilidad() { var b = $('eoBarra'); if (b) b.classList.toggle('hidden', !puedeEditar()); }

  var anterior = window.switchDbSection;
  if (typeof anterior === 'function') {
    window.switchDbSection = function (section) {
      var r = anterior.apply(this, arguments);
      if (section === 'inventarios') { asegurarBarra(); visibilidad(); }
      return r;
    };
  }
  asegurarBarra();
  document.addEventListener('DOMContentLoaded', asegurarBarra);

  window.SistemaAlmacenExcelEntradas = { _construir: construirXlsx, _parsear: parsear, _leer: leerFacturas, generar: abrirGenerador };
})();
