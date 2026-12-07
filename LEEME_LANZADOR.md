# Lanzador "Sistema Almacén" y cambios de esta versión

## Versión 1.12

* **Contraseña maestra fuera del código.** El código ya no contiene la contraseña.
  * Se verifica contra una huella protegida (SHA-256 con sal, 20 000 repeticiones) guardada en `BASE_DATOS/seguridad.json`, que solo existe en Google Drive. La actualización trae ese archivo con la misma contraseña de siempre.
  * Aplica a todo lo que la pedía: descuento automático y registros de paradores, eliminar registros, editor de diseño, decoración festiva, eliminar cuentas, registro y emergencia de ADMIN, Corregir Folios y Papelería Marly DAF.
  * **ADMIN puede cambiarla** desde Base de Datos → Historial → "Contraseña maestra". Las demás PC la toman en unos minutos.
  * Si falta `seguridad.json`, el sistema lo avisa y un ADMIN con sesión iniciada puede crearla desde ese mismo botón.
* **Modo app** (`addons/modo-app.js`): en la app (APK o página publicada) solo puede iniciar sesión un usuario **ADMIN**. En las PC no cambia nada.
* Repositorio de código: ver README.md del repositorio (sin datos; los Minijuegos se quedan solo en las PC).

## Versión 1.11 (lanzador 1.3.0)

1. **Entradas → Inventario (interruptor, sin retroactividad).** El interruptor está en Historial → Entradas y se guarda en `BASE_DATOS/ENTRADAS/entradas.json`, compartido por las 3 PC.
   * Solo se suman al Inventario General las notas de entrada **nuevas** que se guardan con el interruptor encendido. Las anteriores nunca se suman.
   * Cada entrada queda marcada: "✓ En inventario", "No se sumó" o "registrada antes del interruptor". Eso evita duplicados.
   * Si se edita una entrada ya sumada, los aumentos se suman y las disminuciones se avisan para corregirlas a mano.
2. **"Agregar desde entradas"** (botón junto a "Añadir partida" en la Nota de Salida).
   * El modal tiene arriba "Cargar a la salida", y en cada fila una casilla y el botón Ver (PDF + nota de entrada).
   * Carga lo **disponible** de cada entrada y lo **acumula**: no borra lo capturado a mano; si el producto ya está en la nota, suma la cantidad.
3. **Observación en la Nota de Salida.** Solo si se usó "Cargar a la salida", aparece "Los productos fueron sacados de las entradas: ING-0001, ING-0002". Sale en pantalla e impresión, en el archivo de `SALIDA_DIGITAL` y en el Historial.
4. **Trazabilidad en las Notas de Entrada.** Al guardar la salida se registran los retiros y la observación "Los productos fueron retirados de los folios de las siguientes salidas: 0109, …" (en la nota de entrada y en su .html).
   * Lo cargado desde el modal va a su entrada.
   * Lo capturado a mano va a las entradas que tienen ese producto disponible, de la más antigua a la más reciente.
   * Volver a guardar la misma salida reemplaza sus retiros (no duplica).
5. **Buscar por folio:** el cuadro se limpia en cuanto se ejecuta la búsqueda.
6. **Proveedores duplicados** (botón en Base de Datos → Catálogo).
   * Agrupa variantes por mayúsculas, acentos, espacios, puntuación, razón social (S.A. DE C.V., SA DE CV…), abreviaturas (CIA, HNOS, DIST…) y similitud de texto.
   * En cada grupo se elige el nombre a conservar (u "Otro nombre"), y se corrigen en bloque el Catálogo y las Notas de Entrada.
7. **Archivo bimestral con ZIP** (botón "Archivo bimestral" en Historial).
   * Crea `ARCHIVO_BIMESTRAL/<año>/ARCHIVO_BIMESTRE N (MES 1 - MES 2)` y su `.zip` al lado, en la carpeta del sistema. Contiene:
     * `BASE_DATOS` completa: inventarios, aguas, paradores, proveedores/catálogo, papelería Marly DAF, ENTRADAS.
     * `LISTA_CATALOGO`.
     * `EXTRACTOS_BIMESTRE`: salidas y entradas del bimestre.
     * Los documentos del bimestre de `SALIDA_DIGITAL`, `SALIDA_MANUAL` y `ENTRADAS_ALMACEN`.
   * La copia y el ZIP los hace el lanzador en un hilo aparte: el sistema sigue funcionando y no se borra nada. Funciona aunque haya pocos registros o carpetas vacías.
   * **Automático desde el 1 de enero de 2027:** al iniciar cada bimestre se archiva el anterior. Lo hace la primera PC de ADMIN o ALMACEN abierta; las demás lo ven como hecho. Se puede apagar. Registro: `BASE_DATOS/archivo_bimestral.json`.

**Después de copiar esta actualización, ejecuta una vez `INSTALAR_ACCESO_DIRECTO.bat` en cada PC**, porque el archivo bimestral necesita el lanzador nuevo (1.3.0).

**Límites:**
* Cancelar o eliminar una salida no quita sus retiros de las entradas.
* La asignación de lo capturado a mano es por antigüedad de la entrada.

## Versión 1.10 (lanzador 1.2.0)

* **Corrección definitiva del congelamiento al cargar PDF.**
  * **Causa** (confirmada en el Administrador de tareas): la ventana "Abrir" de Windows que usan Edge y Chrome corre en el proceso **"Utilidad: Utilidades de Windows"**, que se quedaba en "No responde". Esa ventana carga extensiones del Explorador (vista previa y miniaturas de PDF de Acrobat, Google Drive) y alguna se traba. Al finalizar el proceso, el navegador ya no dejaba cargar nada.
  * **Solución:** los botones que cargan PDF **ya no abren la ventana de Windows**. El lanzador (PowerShell) lista carpetas y PDF directamente con .NET (sin extensiones, sin miniaturas y sin descargar archivos de Google Drive al listar), y el sistema muestra su **propio explorador**.
    * **Lugares:** Descargas, Escritorio, Documentos, Carpeta del sistema, Google Drive, carpeta personal y unidades.
    * **Navegación:** subir de carpeta, escribir una ruta y filtrar por nombre. Doble clic abre el PDF.
    * **Recuerda** la última carpeta usada.
  * **Botones cubiertos:** Salida manual (PDF), Leer factura (Catálogo), Generar Excel desde factura (Inventarios) y Nueva nota de entrada (Historial → Entradas). Arrastrar y soltar sigue funcionando en las zonas marcadas.
  * Nuevas rutas del lanzador: `explorar-lugares`, `explorar` y `leer-pdf`. Esta última solo lee archivos .pdf de hasta 100 MB.
* **Entradas:** cargan notas de entrada **ADMIN y ALMACEN**; el resto de los rangos solo consulta lo ya cargado y ve el aviso "Solo consulta". La verificación de rango ya no distingue mayúsculas ni espacios.

**Importante: en cada una de las 3 PC hay que ejecutar UNA VEZ `INSTALAR_ACCESO_DIRECTO.bat`** (en la carpeta del sistema) después de copiar esta actualización. El lanzador se copia solo, pero el que ya está abierto sigue siendo el anterior hasta que se reinicia; el instalador lo detiene y abre el nuevo. Si una PC todavía tiene el lanzador anterior, el explorador de PDF lo indica con ese mismo aviso.

## Versión 1.9

* **Corrección: la ventana ya no se congela al elegir un PDF para OCR** (Leer factura del Catálogo, Excel desde factura y Notas de Entrada).
  * El selector de archivos normal se abría en la última carpeta usada, normalmente `G:\Mi unidad`. Ahí Google Drive descarga cada PDF para generar su vista previa y la ventana completa quedaba congelada.
  * Ahora el selector **siempre abre en Descargas**; desde ahí se puede ir a cualquier carpeta.
  * También se puede **arrastrar el PDF** a la zona marcada sin abrir ningún selector.
  * Si aun así una carpeta de Google Drive se tarda, conviene copiar la factura a Descargas o al Escritorio.
* **Historial con dos segmentos:**
  * **Salidas:** el historial de siempre, sin cambios.
  * **Entradas (nuevo).** Para crear una Nota de Entrada:
    * Se carga el PDF de la factura o remisión. El lector + OCR detecta proveedor (y RFC), fecha, folio del documento (ignora el "folio fiscal") y los productos.
    * Cada producto se compara con el Catálogo: con 60 % o más de parecido se asigna solo, y si no, se muestran botones con los productos parecidos.
    * Todo es editable: proveedor, fecha, factura, **cómo entra** (compra con factura, remisión, reposición, devolución, donación, transferencia u otro), observaciones, descripción, cantidad y unidad. Con "Añadir partida" se agregan productos que el OCR no detectó, con autorrellenado del Catálogo.
    * Al guardar recibe un folio **ING-0001, ING-0002…** y se guardan:
      * `ENTRADAS_ALMACEN/ING-0001 - <nombre del PDF>.pdf` (copia del PDF).
      * `ENTRADAS_ALMACEN/ING-0001.html` (la nota imprimible). La nota imita el diseño de la Nota de Salida, incluido el diseño publicado por ADMIN, sin firmas.
      * `BASE_DATOS/ENTRADAS/entradas.json` (la base de datos ENTRADAS).
    * La lista se busca por **proveedor, producto o folio** (ING o de factura) y se ordena por fecha de ingreso, fecha del documento o folio, ascendente o descendente.
    * "Ver" muestra el **PDF**, la **nota de entrada** y la **información de ingreso en el sistema** (quién, cuándo, archivos, última edición). Las notas se pueden editar, abrir el PDF e imprimir.
    * Es **solo registro de ingreso**: no modifica el inventario.
  * Crean y editan ADMIN y ALMACEN.
* **Inventarios:**
  * Las tablas están **siempre en orden alfabético**, tanto en el Inventario General como en la vista por categoría. Papelería de Marly DAF también.
  * El Inventario General tiene **buscador** (nombre, código o categoría).
  * Nuevo botón **"Añadir producto (suma)"**: la cantidad que llegó se **suma** a la existencia actual. Por ejemplo, hay 2 jaboneras y llegan 5: quedan 7. Antes de guardar muestra existencia actual + llegada = cómo quedará. Los garrafones llenos se siguen sumando en Aguas.
* Revisión general: se probaron todas las secciones de Base de Datos, el lector de facturas, el Excel OCR, la Papelería de Marly DAF, los paradores, el diseño compartido y las notas de entrada, sin errores.

## Versión 1.8

* **Diseño de la Nota de Salida compartido para todos los usuarios, en tiempo real.**
  * El editor de diseño sigue siendo **exclusivo de ADMIN**: el botón solo aparece para ADMIN y pide la contraseña.
  * Cuando el ADMIN guarda el diseño, se publica en `BASE_DATOS/diseno_nota_salida.json`. Cada equipo revisa ese archivo cada 4 segundos y aplica el diseño nuevo al instante (pantalla, impresión y notas que se guardan en `SALIDA_DIGITAL`). Aparece el aviso "Se aplicó el diseño de la Nota de Salida actualizado por ADMIN".
  * "Restaurar diseño de fábrica" también se publica para todos.
  * Al abrir el sistema, cada equipo toma el último diseño publicado.
  * Las notas ya guardadas en `SALIDA_DIGITAL` no se modifican.
  * El diseño que ya tenga guardado el equipo del ADMIN **no se publica solo**: hay que abrir el editor y guardar una vez.

## Versión 1.7

* **Garrafones de agua:** en el Inventario General (y por categoría, impresiones y aviso de la Nota de Salida), la existencia del producto garrafón de agua ahora es **el total de garrafones LLENOS de la sección Aguas**. Antes salía con su propio cálculo y podía quedar en negativo. Las columnas de salidas y el detalle "Ver salidas" se conservan. Se aplica cuando en el Catálogo hay un solo producto "garrafón" que no sea "vacío".

## Versión 1.6

* **Sarricida y Tilex se tratan como el mismo producto en el inventario.** Al descontar una Nota de Salida del Inventario General:
  * Si **los dos** tienen existencia (o ninguno tiene), cada uno se descuenta normal.
  * Si **solo uno** tiene existencia, la salida de cualquiera de los dos nombres se descuenta de ese. Por ejemplo, si Tilex está en 0 y Sarricida tiene 11, una nota con "Tilex" descuenta de Sarricida.
  * La nota de salida conserva el nombre que se escribió. En el detalle de salidas del inventario aparece como "Sarricida Desincrustol (anotado como Tilex)".
  * Aplica también a las notas ya guardadas, porque el inventario se recalcula con esta regla. El grupo se reconoce por las palabras "Sarricida" y "Tilex" en la descripción (`addons/productos-equivalentes.js`).
* **Aviso "En 0 en inventario" en la Nota de Salida.**
  * Si el producto de una partida está en 0 (o menos) en el Inventario General, aparece un globo rojo sobre la cantidad.
  * Al entrar a la cantidad o pasar el mouse, el globo muestra el aviso completo: "… está en 0 en el inventario. Es posible que en Stock tampoco haya existencia."
  * También avisa cuando las partidas anteriores de la misma nota ya se acabaron lo que había.
  * El globo no sale en la impresión ni impide guardar.

## Versión 1.5

* **Relación de Paradores: "Descuentos por Adelanto de la Quincena Anterior"** (automático y exclusivo de la Relación de Paradores).
  * Al cargar una **nueva relación** con "Cargar Excel" (no con los anexos), antes de reemplazarla se calcula el restante de la relación anterior, igual que "Mostrar restante": salidas de su quincena y registros manuales.
  * Las cantidades que quedaron en **-1 o menos** (por ejemplo, -3) se registran en la nueva relación como el **primer descuento** de cada parador, con el nombre **"Descuentos por Adelanto de la Quincena Anterior"**. En el ejemplo, a ese producto se le restan 3 en la nueva quincena.
  * Al terminar aparece un aviso con lo que se descontó por parador y con lo que no se pudo aplicar: el parador o el producto no viene en la nueva relación, o esa celda está vacía.
  * El registro se ve en "Mostrar restante" (con el descuento automático encendido) y aparece primero en "Registros de entrega" del parador, con su botón Visualizar e Imprimir. La tabla original del Excel no se modifica.
  * Si en la nueva quincena vuelve a quedar en negativo, pasa de nuevo a la siguiente relación.
  * Se guarda en `BASE_DATOS/historial_paradores.json`, dentro del registro de la nueva relación.

## Versión 1.4

* **Base de Datos → "Papelería de Marly DAF"** (nueva pestaña). Es un apartado de papelería separado, con su propio inventario. ADMIN y ALMACEN lo editan, JEF COMPRAS solo lo consulta y COMPRAS no lo ve.
  * **Crear inventario:** escribe el nombre o el código y el autorrellenado toma el producto del Catálogo (categoría, código y unidad). Luego indica la cantidad y guarda.
  * **Nueva nota de salida:** es una nota interna con folio `MD-0001`, `MD-0002`… Descuenta solo de este inventario, no deja sacar más de lo que hay, **no se registra en el Historial** y **no genera archivos** en `SALIDA_DIGITAL`. Al guardar se imprime. "Salidas del ciclo" permite reimprimirlas, imprimir la relación o cancelarlas con la contraseña de eliminación; al cancelar, la cantidad regresa.
  * **Actualizar información:**
    * **Añadir más producto:** suma cantidades o agrega productos nuevos del Catálogo.
    * **Reiniciar cantidad:** reemplaza la existencia por la que indiques.
    * **Actualización global:** primero muestra en pantalla **cuánto producto sobró** y cuáles pasarán al inventario. Los productos con **1 o más** se **suman** al Inventario General en su categoría; los de 0 o menos no se toman en cuenta. El sobrante también se puede imprimir. Con la contraseña de eliminación se captura el inventario nuevo. Al guardar, el ciclo anterior queda archivado con sus entradas, sus salidas y el sobrante en `BASE_DATOS/PAPELERIA_MARLY_DAF/ARCHIVO` (un .json y un .html imprimible; se consultan en "Ciclos archivados"), y el ciclo nuevo **empieza sin salidas**.
  * Los datos están en `BASE_DATOS/PAPELERIA_MARLY_DAF/marly_daf.json`. Antes de cada cambio se relee de la carpeta, para que las 3 computadoras no se pisen.
* **Inventarios → Inventario General: Excel de entradas desde factura (OCR).**
  * **"Generar Excel desde factura (OCR)":** lee uno o varios PDF (con texto, o escaneados mediante el OCR del lanzador) y descarga un Excel para revisar. **No suma nada todavía.** El Excel trae:
    * Hoja **Captura:** la columna "Descripción de Producto" tiene una **lista desplegable con autorrellenado de toda la base de productos**: escribe parte del nombre y elige. También trae la cantidad, el código, la categoría y la unidad (se llenan solos), y un Estado (OK / CORREGIR NOMBRE en rojo / FALTA CANTIDAD en amarillo). Además muestra el texto que leyó el OCR y el producto más parecido.
    * Hoja **Productos**, con la base completa, y hoja **Instrucciones**.
    * Si el nombre leído se parece al menos un 60 % a un producto, ya viene corregido con el nombre del Catálogo.
  * **"Cargar Excel de entradas (suma)":** carga el Excel ya corregido. Si alguna fila tiene un nombre que no existe, no suma nada y dice qué filas corregir. Si todo está bien, muestra la existencia actual, la entrada y cómo quedará, y al confirmar **suma** las cantidades al Inventario General como entrada. Los productos repetidos se suman y las filas sin cantidad se ignoran.
  * También se puede descargar el Excel vacío (solo con la lista de productos) para capturar a mano.

Solo cambian archivos del sistema (`Sistema_Almacen_Offline.html`, `addons/`): no hace falta volver a instalar el lanzador.

## Versión 1.3

* **Actividad (ADMIN) más ligera y rápida.**
  * Solo se registran: **salidas** (con su folio, también las manuales), **información añadida o cambiada en la Base de Datos** (directa o por una salida: productos, relaciones, cancelaciones, eliminaciones, transcripciones), **inventarios**, **impresiones** (qué se imprimió) y **minijuegos**. Ya no se registran inicios de sesión, secciones abiertas, filtros ni mensajes.
  * La ventana muestra el día de hoy completo (antes solo de 08:00 a 19:00, por eso a veces salía vacía) y carga otros días solo cuando se piden ("Ver Registros pasados" o Desde/Hasta).
  * Cada día anterior se resume en un solo archivo (`RESUMEN_DIA.json`) la primera vez que se consulta. Después abre al instante.
  * **"Compactar días anteriores"** borra los miles de archivos sueltos de días pasados que ya quedaron resumidos, para aligerar Google Drive. Es opcional y pide confirmación.
* **Salidas manuales (PDF): botón "Editar"** en el Historial (ADMIN y ALMACEN). Abre una ventana con el PDF arriba y una salida de almacén abajo para transcribir los productos, con búsqueda en el Catálogo que rellena el código, la categoría y la unidad. Se guarda en la misma salida manual (mismo folio FM y misma fecha): **no crea una salida nueva ni cambia el folio**. Con eso la salida manual **se descuenta del inventario**. El detalle del Historial muestra los productos transcritos y el Historial indica "PDF · N art.".
  * Solo se descuentan los productos que existen en el Catálogo; los demás se marcan con un aviso.
  * Para el inventario cuenta la fecha en que se registró el PDF en el sistema.

## Versión 1.2

* **El folio también baja.** Si se elimina la última nota guardada, el folio de las 3 computadoras regresa a ese número, aunque estén llenando una nota. En la computadora que elimina es inmediato; en las demás, en unos 8 segundos (se confirma en dos revisiones para no reaccionar a un momento de sincronización de Drive). Si se elimina una nota de en medio, el folio no cambia.
* **Eliminar registro (Historial) también quita el archivo** de esa nota de `SALIDA_DIGITAL`, para que el folio se recalcule bien. No se destruye: queda una copia en `SALIDA_DIGITAL/_ELIMINADAS`, por si fue un error.
* **Botón "Corregir Folios"** (Base de datos → Historial, ADMIN y ALMACEN). Analiza los archivos de `SALIDA_DIGITAL` y muestra:
  * **Folios repetidos.** Distingue si son versiones de la misma nota editada (se pueden apartar a `_VERSIONES_ANTERIORES`) o notas distintas (se puede asignar el siguiente folio libre a la que no está en el Historial).
  * **Notas sin registro en el Historial** (se pueden registrar, registrar como canceladas o eliminar).
  * **Registros sin archivo** (mantener, marcar como cancelados o eliminar el registro).
  * **Folios faltantes** en la secuencia (mantener o registrarlos como cancelados).
  * **Folio interno distinto** al del nombre del archivo, y **nombres no válidos**.
  Cada caso tiene "Verificar" para abrir el archivo y una lista para decidir: mantener, corregir, cancelar o eliminar. Nada cambia hasta pulsar "Aplicar" con la contraseña de eliminación. Lo eliminado o renumerado se guarda en `_ELIMINADAS` o `_VERSIONES_ANTERIORES`.

Solo cambian archivos del sistema (`Sistema_Almacen_Offline.html`, `addons/`): no hace falta volver a instalar el lanzador.

## Versión 1.1.1

* Corregido el salto de 2 folios en el equipo que guarda. Mientras se guardaba, la revisión automática veía el archivo recién escrito y subía el folio, y luego el guardado le sumaba otro. Ahora la revisión espera a que termine el guardado y el siguiente folio es exactamente el guardado + 1. Los otros equipos solo suben de folio cuando detectan una nota guardada, aunque estén llenando la suya. Solo cambia `addons/folio-compartido.js`; no hace falta volver a instalar el lanzador.

## Versión 1.1 (novedades)

* **Folio compartido entre las 3 computadoras.** Cada 4 segundos el sistema revisa `SALIDA_DIGITAL` y `historial.json`. Si otra computadora guarda una Nota de Salida, el folio de las demás se actualiza solo y aparece un aviso ("Otra computadora guardó la nota 0107. El folio de esta nota cambió a 0108"). Justo antes de guardar se vuelve a comprobar.
* **Ya no se pierden notas entre equipos.** Antes, cada computadora reescribía `historial.json` con su propia copia, y podía borrar la nota que otra acababa de guardar. Ahora, antes de guardar, se leen el historial y las relaciones más recientes de la carpeta.
* **Aviso de folio duplicado.** Si dos equipos guardan en el mismo instante (antes de que Drive alcance a sincronizar), durante 3 minutos se vigila y aparece un aviso rojo para corregirlo.
* **Tamaño del texto (A− 100% A+)** en la barra superior. Solo cambia lo que se ve en pantalla. No afecta las impresiones, los archivos de `SALIDA_DIGITAL` ni los reportes. Cada computadora recuerda su tamaño.
* **Carga de Excel al Catálogo: ahora detecta la unidad.** La columna `UNIDAD_MEDIDA` (o cualquier columna "Unidad"/"Medida") se toma de cada fila. Si una celda está vacía queda en PZA, como antes.
* **Leer factura (PDF)** en Base de datos → Catálogo (ADMIN y ALMACEN). Detecta la descripción, la unidad, la cantidad y el proveedor de cada concepto. Antes de añadir nada muestra una ventana para revisar y editar cada producto, con sus coincidencias en el Catálogo y su porcentaje de parecido. Si el parecido es de 85 % o más, el producto no se marca para añadir. El PDF solo se lee: no se guarda en ningún lado.
  * Facturas electrónicas (CFDI) con texto: la lectura es exacta (pdf.js, incluido en `recursos/pdfjs`).
  * Facturas escaneadas (imagen): se usa el OCR integrado de Windows a través del lanzador 1.1. Necesita el idioma Español instalado en Windows, que normalmente ya viene.
  * El proveedor se reconoce primero contra los proveedores que ya están en el Catálogo. Si no hay coincidencia, se toma de "Emisor", del nombre junto al RFC o del encabezado de la factura.
  * Las claves de unidad del SAT se convierten a las abreviaturas del Catálogo (H87 → PZA, LTR → LTS, MTR → MTS, XBX → CJA, KGM → KG, E48 → SERV, SET → JGO…). Se pueden corregir.
  * Si la tabla de una factura no se reconoce, "Ver texto detectado" permite agregar cualquier línea como producto con el botón **+**.

**Para actualizar:** copia el paquete en la carpeta del sistema y ejecuta **`INSTALAR_ACCESO_DIRECTO.bat` una vez en cada PC**. Detiene el lanzador anterior y deja instalado el 1.1, que se necesita para el OCR de facturas escaneadas. Todo lo demás funciona incluso antes de ese paso.

## Versión 1.0: qué se corrigió y qué se añadió

1. **Enlace con la carpeta raíz sin selector ni permisos.** El sistema ya no depende del permiso que el navegador olvida al apagar la computadora. Un lanzador hecho en PowerShell (ya viene en Windows, no se instala nada ni pide administrador) detecta la carpeta, espera a Google Drive si todavía no montó `G:` y abre el sistema en su propia ventana.
2. **Inicio de sesión con comprobación de enlace.** La pantalla de acceso muestra si encontró la carpeta raíz, `llave_sistema.dat`, `BASE_DATOS`, si puede escribir, si Google Drive está en ejecución y si hay copias en conflicto. Tiene botón **Reintentar**. Si el enlace falla, el inicio de sesión lo explica en lugar de fallar sin aviso.
3. **Cuentas compartidas entre las 3 PC.** Las cuentas se leen de `BASE_DATOS/usuarios.json` (que Drive ya sincroniza). Registro, recuperación, restablecimiento de emergencia de ADMIN y "Volver a registrar ADMIN" ya no piden elegir carpeta: muestran "Detectada automáticamente".
4. **Nota de Salida:** "Añadir partida" pasó debajo de la tabla (solo agrega filas). En su lugar, arriba, está **Buscar por folio**: muestra la nota guardada en solo lectura, con **Autorizar edición** y **Guardar cambios**. Al guardar se conservan el folio, la fecha original y la quincena asignada.
5. **Inventarios → Imprimir inventario:** General, por categoría o Aguas. Aguas imprime **un bloque por cada actualización** (carga, entrada o conteo) con los departamentos/paradores que pidieron garrafones, sus totales, una gráfica y las fechas desde esa actualización hasta la siguiente (la última, hasta el día de impresión), más un resumen del periodo completo.

Si el HTML se abre con doble clic, todo funciona como antes (con el selector de carpeta). El enlace automático se activa al abrirlo con el lanzador.

## Instalación (una vez en cada una de las 3 PC)

1. Copia el contenido de este paquete dentro de la carpeta del sistema en Google Drive (`G:\Mi unidad\…`), reemplazando los archivos. **No contiene `BASE_DATOS`**, así que tus datos no se tocan.
2. Espera a que Drive termine de sincronizar en las otras PC.
3. En cada PC, abre **`INSTALAR_ACCESO_DIRECTO.bat`** (en la carpeta del sistema). Crea el acceso directo **"Sistema Almacén"** en el escritorio y en el menú Inicio, y pregunta si quieres que el sistema se prepare solo al encender.
4. Desde ahora abre el sistema **siempre con ese acceso directo**.

Recomendado: en Google Drive, clic derecho sobre la carpeta del sistema → **Disponible sin conexión**.

Para quitarlo de una PC: `herramientas\lanzador\Quitar_Lanzador.bat` (no borra datos).

## Cómo funciona

* El acceso directo ejecuta una copia local del lanzador (`%LOCALAPPDATA%\SistemaAlmacen`), así funciona aunque `G:` todavía no exista al encender.
* Busca la carpeta en este orden: la última ubicación válida, `G:\Mi unidad` (y subcarpetas hasta 2 niveles), `G:\My Drive`, la carpeta desde donde se instaló, cualquier otra letra con "Mi unidad"/"My Drive". Es válida si contiene `llave_sistema.dat`, `BASE_DATOS` y `Sistema_Almacen_Offline.html` (así nunca confunde `SALIDA_DIGITAL`).
* Sirve el sistema en `http://127.0.0.1:47811/` **solo para ese equipo** (no abre puertos a la red, no dispara el firewall) y abre la ventana en modo aplicación de Edge (o Chrome).
* Escribe los archivos de forma segura (temporal + reemplazo) para que un JSON nunca quede a medias, y avisa si Drive crea copias en conflicto tipo `historial (1).json`.
* Si se publica una versión nueva del lanzador en la carpeta sincronizada, cada PC actualiza su copia local sola (aplica al siguiente inicio).
* Registro de diagnóstico: `%LOCALAPPDATA%\SistemaAlmacen\lanzador.log`. Configuración: `config.json` en esa misma carpeta (puerto, ruta preferida, navegador).

## Lista de verificación en cada PC

| # | Prueba | Resultado esperado |
|---|---|---|
| 1 | Ejecutar `INSTALAR_ACCESO_DIRECTO.bat` | Aparece "Sistema Almacén" en el escritorio |
| 2 | Abrir el acceso directo | Ventana sin pestañas; el acceso muestra "Estado del enlace: conectado" con la ruta `G:\Mi unidad\…` |
| 3 | Iniciar sesión con una cuenta existente | Entra sin pedir carpeta; arriba dice "Sincronizacion Realizada" y el folio es el siguiente al último de `SALIDA_DIGITAL` |
| 4 | Apagar y encender la PC, abrir enseguida el acceso directo | Si Drive no está listo muestra "Esperando Google Drive…" y entra solo cuando aparece `G:` |
| 5 | Crear una cuenta en la PC 1 y entrar con ella en la PC 2 | Funciona sin registrarla otra vez (espera a que Drive sincronice `usuarios.json`) |
| 6 | Buscar por folio una nota, autorizar, cambiar algo y guardar | Se conservan folio, fecha y quincena; el Historial muestra el cambio |
| 7 | Inventarios → Imprimir inventario → Aguas | Un bloque por actualización, con tabla, gráfica y fechas |
| 8 | Llenar una nota en la PC 2 mientras la PC 1 guarda otra | En unos segundos el folio de la PC 2 sube solo y aparece el aviso |
| 9 | Catálogo → Leer factura (PDF) con una factura real | Aparecen sus conceptos con unidad, proveedor y coincidencias |
| 10 | Cerrar Drive con el sistema abierto | Aparece un aviso rojo; al volver Drive, "Reintentar" restablece el enlace |

Primera vez con el lanzador: el navegador usa otra dirección (127.0.0.1), así que no verá lo guardado con doble clic; todo se vuelve a cargar desde la carpeta al iniciar sesión, por eso no se pierde nada.

## Límites conocidos

* El lanzador no se pudo ejecutar en Windows durante el desarrollo (se probó la misma lógica con un servidor gemelo y Chrome real). Si algo falla, revisa `lanzador.log`.
* Si la política del equipo bloquea PowerShell por completo (modo de lenguaje restringido), el lanzador no podrá iniciar; en ese caso el HTML sigue funcionando con doble clic como antes.
* Si dos PC guardan el mismo archivo casi al mismo tiempo, Drive puede crear una copia en conflicto; el sistema avisa, pero hay que elegir a mano cuál conservar.
* Al editar desde "Buscar por folio", si cambias "Cárguese a", el archivo anterior de esa nota se aparta (no se borra) en `SALIDA_DIGITAL/_VERSIONES_ANTERIORES`.
* Google Drive tarda de unos segundos a un minuto en llevar un archivo a las otras PC. El folio se actualiza en cuanto llega. Si dos equipos guardan dentro de ese margen, el sistema lo detecta y avisa, pero no puede impedirlo.
* El lector de facturas no se probó con facturas reales: se probó con facturas de prueba de 5 formatos distintos (CFDI con columnas, con encabezados en dos renglones, de 2 páginas, sin tabla y escaneada). Si algún proveedor usa un formato que no se reconoce bien, se puede agregar desde "Ver texto detectado".
* El reporte de Aguas cubre el ciclo vigente; los ciclos anteriores siguen en `BASE_DATOS/ARCHIVO_INVENTARIOS_AGUAS`.

## Archivos de esta versión

* `Sistema_Almacen_Offline.html` – 8 líneas cambiadas (botón movido y detección de columnas del Excel), 33 añadidas (barra inferior, buscador, estilos, una línea en el reloj y la carga de complementos).
* `addons/folio-compartido.js`, `addons/tamano-texto.js`, `addons/lector-facturas.js`, `addons/estilos-complementos.css` – novedades de la versión 1.1.
* `recursos/pdfjs/` – lector de PDF (Mozilla pdf.js, licencia Apache 2.0).
* `addons/enlace-carpeta.js` – enlace automático con la carpeta y panel de estado en el inicio de sesión.
* `addons/nota-folio.js` – Buscar por folio, autorización de edición y "Añadir partida" inferior.
* `addons/imprimir-inventarios.js` – impresión de inventarios.
* `addons/papeleria-marly.js` – Papelería de Marly DAF (v1.4).
* `addons/productos-equivalentes.js` – Sarricida/Tilex como equivalentes y aviso de existencia en la Nota de Salida (v1.6). El HTML solo añade la regla de equivalentes en el cálculo del Inventario General.
* `addons/diseno-compartido.js` – publica el diseño de la Nota de Salida del ADMIN para todos los equipos (v1.8).
* `addons/selector-pdf.js` – explorador de PDF propio (sin la ventana "Abrir" de Windows) para todos los botones que cargan PDF, y arrastrar/soltar (v1.10).
* `addons/entradas-almacen.js` – Historial de Entradas / Notas de Entrada ING- (v1.9).
* `addons/inventario-mejoras.js` – buscador del Inventario General y "Añadir producto (suma)" (v1.9). El HTML solo añade el orden alfabético en la tabla de inventarios.
* `addons/entradas-salidas.js` – Agregar desde entradas, observación en la salida y trazabilidad en las entradas (v1.11).
* `addons/proveedores-unificar.js` – detector y unificación de proveedores duplicados (v1.11).
* `addons/archivo-bimestral.js` – archivo bimestral con ZIP y modo automático (v1.11).
* `addons/seguridad.js` – contraseña maestra verificada contra BASE_DATOS/seguridad.json (v1.12).
* `addons/modo-app.js` – en la app solo inicia sesión ADMIN (v1.12).
* `addons/paradores-adelanto.js` – Descuentos por Adelanto de la Quincena Anterior en la Relación de Paradores (v1.5).
* `addons/excel-ocr-inventario.js` – Excel de entradas desde factura para el Inventario General (v1.4). El HTML solo añade una función para sumar entradas al módulo de Inventarios y la carga de estos dos complementos.
* `herramientas/lanzador/` – lanzador, instalador y desinstalador.
* `INSTALAR_ACCESO_DIRECTO.bat`, `Abrir_Sistema_Almacen.bat` – atajos en la carpeta raíz.
