# Reporte de revisión del sistema original

Archivo revisado: `Sistema_Almacen_Administracion_Inventarios_Ajustes_Conteo_Aguas.html` (9 714 líneas).

**Corrección aplicada (solo B1) y cambio pedido en el Historial.** Esta versión del HTML difiere del original únicamente en lo siguiente (se comprobó con `diff`):
1. `inventoryRenderCatalogProductSummary,` dentro del `Object.assign(window, {…})`: corrige el hallazgo B1.
2. `<script src="addons/admin-addons.js"></script>` justo antes de `</body>`: carga los complementos (Visor de rangos y Minijuegos).
3. **Historial → Editar: añadir partidas** (petición del usuario): 3 líneas de CSS, una barra con los botones «Añadir partida» / «+5 filas» dentro de la ventana de edición, un botón «Añadir partida» en la barra superior de esa ventana y la función `addHistorialEditorRow()`, que reutiliza la función original `addRow()`. No se modificó ninguna función existente.

Los números de línea de los hallazgos valen para el HTML original; el HTML entregado tiene 38 líneas añadidas y ninguna modificada ni borrada, así que los números del original se desplazan unas líneas. El resto de los hallazgos (B2, B3, R1, R2) **no se tocó**, porque no son errores que afecten el uso actual o requieren una decisión tuya.

## Qué se revisó y cómo

| Revisión | Resultado |
|---|---|
| Sintaxis de los 5 scripts en línea (`node --check`) | Sin errores |
| IDs duplicados en el HTML | Ninguno |
| Funciones declaradas dos veces en el mismo script | Ninguna |
| 163 funciones distintas usadas en `onclick`/`oninput`/`onchange`… | todas existen como globales salvo **1** (hallazgo B1) |
| 207 `getElementById('…')` con texto fijo | 203 apuntan a un elemento existente; 4 no (hallazgos B2 y B3) |
| Errores de consola al abrir la página (CDN simulados) | Ninguno propio de la aplicación |

Limitaciones de la revisión:
- No se auditaron una por una las 102 asignaciones a `innerHTML` para ver si escapan el texto del usuario.
- Solo se probó en ejecución lo descrito arriba, no cada flujo de cada rol.

## Hallazgos

### B1 · Media · **CORREGIDO** · Función no accesible desde un `oninput` (error real, reproducido)
- **Dónde:** línea 8811 (el HTML del modal de actualización de inventario llama a `inventoryRenderCatalogProductSummary(...)` en `oninput` y `onchange`). La función está en la línea 8957, dentro del bloque `(function () { … })();` que va de la 8613 a la 9711. Ese bloque solo expone al `window` las funciones listadas en `Object.assign(window, {…})` (línea 9625), y esta no está en la lista.
- **Efecto:** al escribir o elegir algo en el campo «Descripción de Producto (autocompletado)», el navegador lanza `ReferenceError: inventoryRenderCatalogProductSummary is not defined`. El resumen «Categoría · Unidad» que va debajo del campo no se actualiza mientras se escribe. Solo se calcula una vez al abrir el modal, porque esa llamada interna (línea 8954) sí funciona.
- **Reproducido:** sí, en el navegador, con el mismo código del `oninput`.
- **Corrección aplicada (1 línea).** En la línea 9625 se añadió la función a la lista:
  ```js
  Object.assign(window, {
      inventoryRenderCatalogProductSummary,   // ← añadir
      inventorySetView,
      …
  ```
  Verificado en el navegador: el campo de autocompletado ya no lanza el `ReferenceError` y el resumen «Categoría · Unidad» se actualiza al escribir.

### B2 · Baja · Código sin uso que apunta a elementos que no existen
- **Dónde:** `modalCargarCarpeta()` (línea 1722) y `modalAceptarCarpeta()` (línea 1760) usan los IDs `modalFolderPath` y `modalAcceptBtn`, que no existen en el HTML.
- **Efecto:** ninguno hoy, porque nada llama a estas funciones. Si alguien las reactivara, fallarían con `TypeError` al leer `.value` / `.disabled` de `null`.
- **Corrección propuesta:** borrarlas, o dejarlas como están mientras nadie las use.

### B3 · Informativo · Referencias a botones inexistentes, ya protegidas
- **Dónde:** líneas 4312–4313 buscan `dbPrintHtmlBtn` y `dbPrintBtnWrapper`, que no están en el HTML.
- **Efecto:** ninguno. El código ya comprueba `if (printBtn)` antes de usarlos.
- **Corrección propuesta:** ninguna necesaria.

## Riesgos de diseño (no son errores de código)

### R1 · Contraseña fija dentro del archivo
La contraseña `921010` está escrita en el código y la puede leer cualquiera que abra el archivo. Aparece en:
- Línea 2208: confirmar el descuento automático de salidas.
- Línea 2466: constante de la sección de festividades.
- Línea 3660: borrar bases de datos.
- Línea 4974: constante del editor de diseño de notas.
- Línea 5637: borrar registros del Excel.
- Línea 6492: contraseña inicial de la cuenta ADMIN.

El inicio de sesión sí guarda las contraseñas con PBKDF2 (línea 6494, 210 000 iteraciones). Las demás son comprobaciones en el navegador, útiles para evitar clics accidentales pero no como seguridad real. Recomendación: cambiar la contraseña de ADMIN tras el primer ingreso y no considerar esas confirmaciones como protección frente a un usuario con conocimientos técnicos.

### R2 · Necesita internet para verse y exportar bien
Las líneas 10–13 cargan desde internet Tailwind (estilos), SheetJS (leer y escribir Excel), Font Awesome (iconos) y Google Fonts. Sin conexión la pantalla pierde casi todo el estilo y no se puede importar ni exportar Excel. Recomendación: guardar copias locales de esas librerías junto al HTML.

## Qué hacen los complementos con esto

Los complementos solo leen lo que ya existe (no tocan datos, usuarios ni archivos del sistema) y no cambian B2, B3, R1 ni R2. El visor de rangos bloquea toda escritura. Los minijuegos solo guardan sus propios datos (récords, partidas, colección del emulador) por usuario, con claves propias.

## Errores de los propios complementos, hallados y corregidos durante las pruebas

Se anotan para que quede constancia; todos están corregidos en esta entrega.

| # | Dónde | Error | Corrección |
|---|---|---|---|
| A1 | Pinball | Si se soltaba **Espacio** justo en un fotograma en que la bola «flotaba» un píxel sobre el émbolo, no se lanzaba y el émbolo seguía cargando solo. Pasaba en ~1 de cada 2 lanzamientos con carga parcial. | La bola ahora sigue al émbolo al bajar y el lanzamiento localiza la bola con tolerancia. 400 lanzamientos aleatorios de prueba: 0 fallos. |
| A2 | Crónicas | Con el 40 % de las salas, una zona perdía su salida de vuelta al lugar principal (dos direcciones se pisaban). | Las zonas enlazadas usan direcciones libres. |
| A3 | Crónicas | Los obstáculos «sociales» (multitud, patrulla, peaje…) daban monedas como solución, pero «usa las monedas» respondía «no hay un modo lógico». | El obstáculo pasa a aceptar monedas. |
| A4 | Crónicas | «dame la llave» se entendía como *darle* la llave al personaje. | Con «me» se interpreta como *pedirla*. |
| A5 | Crónicas | Órdenes largas como «usa la cuerda en el puente que se balancea» se confundían con «¿qué sé?» (cuaderno) por la frase «que se». | Las frases hechas no se aplican si la orden empieza por un verbo de acción con objeto. |

Comprobación automática de Crónicas tras las correcciones: 154 puzles generados en 7 temas, 152 resueltos escribiendo órdenes reales; los 2 restantes fallaron solo porque la mochila (6 objetos) estaba llena, que es una regla del juego.

## Segunda ronda: cambios pedidos y errores encontrados al probarlos

### Corrección de lo que se dijo antes sobre el emulador
En la entrega anterior el emulador se había probado **solo contra un motor simulado**, y así se avisó. Al usar los núcleos reales salieron los problemas que el usuario vio («no funciona a pesar de integrar los núcleos»). En esta ronda se probó con el **motor real (EmulatorJS 4.0.8, 34 núcleos + 8 multihilo)** y ROMs de prueba hechas a mano; el resultado está en `LEEME_EMULADOR.md`.

| # | Dónde | Error | Corrección |
|---|---|---|---|
| E1 | Emulador (doble clic) | Con `file://` el navegador no deja leer `.data`/`.wasm`, así que los núcleos puestos a mano nunca llegaban a cargar. | Núcleos y herramientas empaquetados como `.js` (base64), cargados por `<script>`. |
| E2 | Emulador (doble clic) | Dentro del marco del emulador, `navigator.getGamepads()` lanzaba una excepción por la política de permisos y el arranque se quedaba en «Preparando el núcleo». Solo se vio al probar la aplicación completa con doble clic. | El reproductor protege la llamada y el marco declara los permisos para cualquier origen (`gamepad *`…). |
| E3 | Emulador | La versión 4.0.8 intenta consultar su versión en un servidor externo y fallaba en `localhost`/sin internet. | La consulta se responde localmente. |
| E4 | Emulador | Los datos del motor se guardaban en su propio almacenamiento (se mezclaban entre usuarios). | Se neutraliza y las partidas viven en el almacén de la aplicación, por usuario y por juego; probado que un juego no hereda la memoria de otro. |
| E5 | Emulador (N64) | Un archivo que no era de N64 hacía **caer toda la pestaña** con el núcleo mupen64plus. | Se comprueba la firma del archivo antes de arrancar y se muestra un mensaje claro. |
| E6 | Emulador (Mega Drive) | Los botones del teclado/mando no coincidían con el núcleo (A/B/C). | Esquema de controles corregido y verificado con una ROM que lee A/B/C. |
| E7 | Emulador | La guía anterior prometía filtros (SABR, bicúbico, CRT ligero) que la versión 4.0.8 no tiene, y un interruptor de *Super Nintendo Mouse* que no funciona en esa versión. | La lista de filtros sale de lo que trae el motor; el interruptor del mouse solo aparece si el motor lo admite. |
| E8 | Emulador | `mednafen_psx_hw` no genera imagen sin BIOS. | Se quitó de las opciones de PlayStation (el archivo sigue en la carpeta). |

### Visor de rangos y Minijuegos para ALMACEN
La copia del visor no cargaba el botón de Minijuegos en el rol ALMACEN. Corregido (el visor también bloquea escritura en la copia, sin cambios). Probado con ALMACEN, COMPRAS y JEF COMPRAS: solo ADMIN ve el visor; ADMIN y ALMACEN ven Minijuegos (ALMACEN también dentro de la copia del visor); el resto no ve ninguno.

### Historial → Editar
Probado en navegador: se añaden una o varias partidas a una salida existente, se guardan, quedan en el archivo `SALIDA_DIGITAL`, se imprimen y las filas vacías se descartan.

## Tercera ronda: motor 4.2.3, calidad, trucos, catálogos y BIOS

Errores encontrados **al probar con el motor real** (no son del HTML original) y corregidos:

| # | Dónde | Error | Corrección |
|---|---|---|---|
| F1 | Emulador (N64) | `parallel_n64` (experimental) daba pantalla negra y fallos. | Se quitó de la lista; queda `mupen64plus_next`. |
| F2 | Filtros | 11 de 21 filtros candidatos se compilaban mal y dejaban una imagen «de paso» idéntica (líneas `#version 110/120/130` y arreglos de GLSL 3.00 que WebGL no admite). | Se reescribieron los compatibles y se descartaron los 5 que no tenían arreglo; los 30 filtros finales se comprobaron uno a uno. |
| F3 | Emulador (menú) | Con el juego en **pausa** (menú abierto) la captura del motor 4.2.3 no terminaba nunca: los estados se guardaban **sin vista previa** y `F2` fallaba. | Se reanuda el juego un instante para capturar y se vuelve a pausar. |
| F4 | Emulador | La captura podía devolverse a medio escribir (PNG corrupto). | Se valida el final del PNG y se relee. |
| F5 | Emulador | El motor pedía «mantener pantalla encendida» y el navegador lo negaba sin que nadie lo recogiera (error en consola). | Se recoge la negativa y el marco declara el permiso. |
| F6 | Ficha | Mostraba «Dentro del .zip» para archivos sueltos (.iso, .cso…). | Solo aparece si de verdad venía en un .zip. |
| F7 | Trucos | La región que muestra la aplicación (español: «EE.UU.», «Mundial») no se entendía al buscar trucos; los juegos «World» marcaban todo como «otra región». | El reconocimiento de región acepta español e inglés y «Mundial». |
| F8 | Calidad | El perfil *Equilibrado* coloreaba los juegos de Game Boy (paleta verde de Gambatte) y cambiaba su aspecto original. | Se quitó; la colorización queda solo en *Calidad*. |
| F9 | BIOS | Pasar la BIOS al motor como dirección `blob:` hacía que la escribiera **vacía**; pasarla como `File` colgaba la carga. | Se pasa el contenido directamente; comprobado que llega con el tamaño correcto. |
| F10 | Discos | Un `.pbp` suelto se interceptaba antes de tiempo; los títulos con «, The - » no coincidían con el catálogo. | Corregidos y cubiertos por pruebas. |

Pruebas vigentes de esta ronda (en el entorno de construcción): arranque de los 28 núcleos y 4 multihilo, ROMs completas, 30 filtros, perfiles en N64, trucos de punta a punta, catálogos, discos, BIOS y la aplicación completa con doble clic y por servidor, además de las de roles, visor, edición del Historial, Dino y Pinball. **Sigue sin probarse** un juego de PSP en ejecución, juegos comerciales, BIOS reales y mandos físicos.

### Pruebas que no se actualizaron
Quedaron en el entorno de construcción varias pruebas antiguas (Pinball y Dino de la primera versión y la del emulador con motor simulado) que apuntan a funciones que ya no existen; no son errores de la aplicación. Las pruebas vigentes de roles, visor, edición del Historial, Dino, Pinball, Crónicas y emulador pasan.
