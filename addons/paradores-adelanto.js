/*
 * Sistema Almacén · v1.5 · Relación de Paradores: Descuentos por Adelanto de la Quincena Anterior
 * ------------------------------------------------------------------
 * Exclusivo y automático. Cuando se carga una NUEVA relación de paradores (Excel
 * principal, no los anexos):
 *   1. Antes de reemplazarla, se calcula el restante de la relación anterior con el
 *      mismo cálculo de "Mostrar restante" (salidas de su quincena y registros
 *      manuales, incluido su propio adelanto si lo tuvo).
 *   2. Las celdas que quedaron en -1 o menos (adelantos entregados de más) se
 *      registran en la relación nueva como el PRIMER descuento de cada parador, con
 *      el nombre "Descuentos por Adelanto de la Quincena Anterior".
 *   3. Se guardan como registros de descuento de la nueva relación (historial de
 *      paradores), así "Mostrar restante" los resta y "Registros de entrega" los
 *      muestra primero.
 * No cambia la tabla original del Excel ni ninguna función existente: solo envuelve
 * handleRelacionParadoresExcel y renderParadoresDeliveryRecordsList.
 */
(function () {
  'use strict';

  var NOMBRE = 'Descuentos por Adelanto de la Quincena Anterior';
  var TIPO = 'adelanto_quincena_anterior';

  function disponible() {
    return typeof getRelacionParadoresData === 'function' && typeof buildRelacionParadoresRemainingData === 'function'
      && typeof getHistorialParadoresData === 'function' && typeof saveHistorialParadoresData === 'function'
      && typeof parseParadoresQuantity === 'function' && typeof normalizeParadoresMatch === 'function'
      && typeof findParadoresProductRowIndex === 'function' && typeof getRelacionParadoresPeriod === 'function';
  }
  function marca(d) { return d ? String(d.importedAt || '') + '|' + String(d.sourceFile || '') : ''; }
  function fmt(n) { return typeof formatParadoresQuantity === 'function' ? formatParadoresQuantity(n) : String(n); }

  // Restante de la relación vigente, calculado siempre sobre la relación vigente
  // (aunque en pantalla se esté consultando un registro del historial).
  function restanteVigente(dataset) {
    var guardado;
    try { guardado = relacionParadoresHistoryIndex; relacionParadoresHistoryIndex = null; } catch (e) { /* noop */ }
    try { return buildRelacionParadoresRemainingData(dataset); }
    finally { try { relacionParadoresHistoryIndex = guardado; } catch (e) { /* noop */ } }
  }

  // Celdas en -1 o menos: { parador, producto, cantidad (positiva a descontar), saldo }
  function negativos(restante) {
    var out = [];
    if (!restante || !Array.isArray(restante.rows) || !Array.isArray(restante.headers)) return out;
    restante.rows.forEach(function (row) {
      var producto = String((row || [])[0] == null ? '' : row[0]).trim();
      if (!producto) return;
      for (var c = 1; c < restante.headers.length; c++) {
        var v = parseParadoresQuantity((row || [])[c]);
        if (Number.isFinite(v) && v <= -1) out.push({ parador: String(restante.headers[c] || '').trim(), producto: producto, cantidad: -v, saldo: v });
      }
    });
    return out;
  }

  function fechaInicio(period) {
    var d = period.start;
    return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
  }

  async function aplicar(anterior, lista, nuevo) {
    var history = getHistorialParadoresData();
    var idx = history.findIndex(function (h) { var s = h && (h.dataset || h.snapshot); return s && marca(s) === marca(nuevo); });
    if (idx < 0) throw new Error('No se encontró el registro de la nueva relación en el Historial de Paradores.');
    var registro = history[idx];
    if (Array.isArray(registro.manualEntries) && registro.manualEntries.some(function (e) { return e && e.tipo === TIPO; })) return null; // ya aplicado

    var period = getRelacionParadoresPeriod(nuevo);
    var columnas = new Map();
    nuevo.headers.forEach(function (h, i) { if (i > 0) { var k = normalizeParadoresMatch(h); if (k && !columnas.has(k)) columnas.set(k, i); } });
    var filas = new Map();
    nuevo.rows.forEach(function (r, i) { var k = normalizeParadoresMatch((r || [])[0]); if (k && !filas.has(k)) filas.set(k, i); });

    var porParador = new Map(), noAplicados = [];
    lista.forEach(function (it) {
      var col = columnas.get(normalizeParadoresMatch(it.parador));
      var fila = findParadoresProductRowIndex(normalizeParadoresMatch(it.producto), filas);
      var motivo = '';
      if (col === undefined) motivo = 'el parador no está en la nueva relación';
      else if (fila === undefined) motivo = 'el producto no está en la nueva relación';
      else if (!Number.isFinite(parseParadoresQuantity(nuevo.rows[fila][col]))) motivo = 'la nueva relación no tiene cantidad para ese parador';
      if (motivo) { noAplicados.push(Object.assign({ motivo: motivo }, it)); return; }
      var nombreParador = String(nuevo.headers[col] || it.parador).trim();
      if (!porParador.has(nombreParador)) porParador.set(nombreParador, []);
      porParador.get(nombreParador).push({ desc: String(nuevo.rows[fila][0] || it.producto).trim(), cant: fmt(it.cantidad), saldoAnterior: fmt(it.saldo) });
    });

    var ahora = new Date().toISOString();
    var entradas = [];
    porParador.forEach(function (partidas, parador) {
      entradas.push({
        id: 'rpadel_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
        tipo: TIPO, nombre: NOMBRE, folio: NOMBRE, fecha: fechaInicio(period), cargueseA: parador, entregadoA: '',
        partidas: partidas, createdAt: ahora,
        origen: { sourceFile: anterior.sourceFile || '', importedAt: anterior.importedAt || '', quincena: getRelacionParadoresPeriod(anterior).periodLabel }
      });
    });
    if (!Array.isArray(registro.manualEntries)) registro.manualEntries = [];
    // Primer descuento de la relación: va al inicio de los registros.
    registro.manualEntries = entradas.concat(registro.manualEntries);
    registro.descuentoAdelanto = {
      nombre: NOMBRE, aplicadoEn: ahora, desde: getRelacionParadoresPeriod(anterior).periodLabel,
      paradores: entradas.length, partidas: entradas.reduce(function (s, e) { return s + e.partidas.length; }, 0), noAplicados: noAplicados
    };
    var guardado = await saveHistorialParadoresData(history);
    return { entradas: entradas, noAplicados: noAplicados, guardado: guardado, desde: registro.descuentoAdelanto.desde };
  }

  function mensaje(r) {
    if (!r) return '';
    var t = NOMBRE + '\n\nSe registraron como primer descuento de la nueva relación los productos que quedaron en negativo en la ' + r.desde + ':\n';
    if (!r.entradas.length) t += '\n(ninguno se pudo aplicar)';
    r.entradas.forEach(function (e) {
      t += '\n• ' + e.cargueseA + ': ' + e.partidas.map(function (p) { return p.desc + ' −' + p.cant; }).join('; ');
    });
    if (r.noAplicados.length) {
      t += '\n\nNo se pudieron aplicar (' + r.noAplicados.length + '):';
      r.noAplicados.slice(0, 15).forEach(function (n) { t += '\n• ' + n.parador + ' · ' + n.producto + ' (' + fmt(n.saldo) + '): ' + n.motivo; });
      if (r.noAplicados.length > 15) t += '\n…';
    }
    t += '\n\nSe ven en "Mostrar restante" (con el descuento automático encendido) y en "Registros de entrega".';
    if (!r.guardado) t += '\n\nAviso: quedó guardado en este navegador, pero no se pudo sincronizar historial_paradores.json.';
    return t;
  }

  /* ---------------- Envoltura de la carga de una nueva relación ---------------- */
  var cargaOriginal = window.handleRelacionParadoresExcel;
  if (typeof cargaOriginal === 'function') {
    window.handleRelacionParadoresExcel = async function () {
      var anterior = null, lista = [];
      try {
        if (disponible()) {
          anterior = getRelacionParadoresData();
          if (anterior && Array.isArray(anterior.rows)) {
            anterior = JSON.parse(JSON.stringify(anterior));
            lista = negativos(restanteVigente(anterior));
          }
        }
      } catch (e) { console.warn('Adelanto de quincena: no se pudo calcular el restante anterior', e); }

      var resultado = await cargaOriginal.apply(this, arguments);

      try {
        if (!anterior || !lista.length || !disponible()) return resultado;
        var nuevo = getRelacionParadoresData();
        if (!nuevo || marca(nuevo) === marca(anterior)) return resultado; // se canceló la carga
        var r = await aplicar(anterior, lista, nuevo);
        if (r) {
          try { if (typeof renderRelacionParadoresTable === 'function') renderRelacionParadoresTable(); } catch (e) { /* noop */ }
          try { if (typeof currentDbSection !== 'undefined' && currentDbSection === 'historialParadores' && typeof renderHistorialParadoresTable === 'function') renderHistorialParadoresTable(); } catch (e) { /* noop */ }
          try { if (typeof window.auditRecord === 'function') window.auditRecord('basedatos', NOMBRE, r.entradas.length + ' parador(es); ' + r.entradas.reduce(function (s, e) { return s + e.partidas.length; }, 0) + ' producto(s); desde ' + r.desde); } catch (e) { /* noop */ }
          alert(mensaje(r));
        }
      } catch (e) {
        console.error(e);
        alert('La relación se cargó, pero no se pudieron registrar los "' + NOMBRE + '":\n\n' + (e.message || e));
      }
      return resultado;
    };
  }

  /* ---------------- Registros de entrega: nombre y orden ---------------- */
  var listaOriginal = window.renderParadoresDeliveryRecordsList;
  if (typeof listaOriginal === 'function') {
    window.renderParadoresDeliveryRecordsList = function (paradorName) {
      var r = listaOriginal.apply(this, arguments);
      try {
        var cont = document.getElementById('paradoresDeliveryRecordsList');
        if (!cont) return r;
        var primeros = [];
        Array.prototype.forEach.call(cont.children, function (row) {
          var h = row.querySelector('p.text-xs.font-bold');
          if (!h || h.textContent.indexOf(NOMBRE) < 0) return;
          h.textContent = NOMBRE;
          h.className = 'text-xs font-bold text-rose-800';
          var d = h.nextElementSibling;
          var entrada = (typeof getParadoresManualEntries === 'function' ? getParadoresManualEntries() : []).filter(function (e) {
            return e && e.tipo === TIPO && normalizeParadoresMatch(e.cargueseA) === normalizeParadoresMatch(paradorName);
          })[0];
          if (d && entrada) d.textContent = 'Primer descuento · ' + entrada.partidas.length + ' producto(s) en negativo de la ' + ((entrada.origen && entrada.origen.quincena) || 'quincena anterior');
          row.className = row.className.replace('border-violet-100', 'border-rose-200');
          primeros.push(row);
        });
        primeros.reverse().forEach(function (row) { cont.insertBefore(row, cont.firstChild); });
      } catch (e) { /* noop */ }
      return r;
    };
  }

  // Ventana "Visualizar" de estos registros con su nombre propio.
  var verOriginal = window.viewParadoresManualEntry;
  if (typeof verOriginal === 'function') {
    window.viewParadoresManualEntry = function (entry) {
      if (!entry || entry.tipo !== TIPO) return verOriginal.apply(this, arguments);
      var lineas = (entry.partidas || []).map(function (p) { return p.desc + ': ' + p.cant + (p.saldoAnterior ? '  (saldo anterior ' + p.saldoAnterior + ')' : ''); }).join('\n');
      alert(NOMBRE.toUpperCase() + '\nParador: ' + entry.cargueseA + '\nOrigen: ' + ((entry.origen && entry.origen.quincena) || 'quincena anterior') + '\nAplicado: ' + entry.fecha + '\n\n' + lineas);
    };
  }

  var imprimirOriginal = window.printParadoresManualEntry;
  if (typeof imprimirOriginal === 'function') {
    window.printParadoresManualEntry = function (entry) {
      if (!entry || entry.tipo !== TIPO) return imprimirOriginal.apply(this, arguments);
      var e = function (v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
      var win = window.open('', '_blank');
      if (!win) { alert('Permita las ventanas emergentes para imprimir.'); return; }
      var filas = (entry.partidas || []).map(function (p) { return '<tr><td>' + e(p.desc) + '</td><td>' + e(p.saldoAnterior || '') + '</td><td><b>' + e(p.cant) + '</b></td></tr>'; }).join('');
      win.document.write('<html><head><title>' + e(NOMBRE) + '</title><style>@page{size:letter;margin:0.5in}body{font:12px Arial}table{width:100%;border-collapse:collapse}td,th{border:1px solid #555;padding:6px;text-align:left}</style></head><body>' +
        '<h2>' + e(NOMBRE) + '</h2><p>Parador: <b>' + e(entry.cargueseA) + '</b><br>Origen: ' + e((entry.origen && entry.origen.quincena) || 'quincena anterior') + '<br>Aplicado como primer descuento: ' + e(entry.fecha) + '</p>' +
        '<table><thead><tr><th>Producto</th><th>Saldo anterior</th><th>Cantidad a descontar</th></tr></thead><tbody>' + filas + '</tbody></table></body></html>');
      win.document.close(); win.focus(); win.print();
    };
  }

  window.SistemaAlmacenParadoresAdelanto = { nombre: NOMBRE, _negativos: function () { return disponible() ? negativos(restanteVigente(getRelacionParadoresData())) : []; } };
})();
