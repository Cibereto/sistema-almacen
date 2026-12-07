> **Nueva versión:** enlace automático con la carpeta (lanzador "Sistema Almacén"), Buscar por folio, impresión de inventarios, folio compartido entre equipos, tamaño de texto, unidad al cargar Excel, lector de facturas PDF, Corregir Folios, Actividad más ligera, edición de salidas manuales, Papelería de Marly DAF, Excel de entradas desde factura descuentos por adelanto en la Relación de Paradores, Sarricida/Tilex equivalentes y aviso de existencia en 0, diseño compartido, Historial de Entradas (ING-), inventarios alfabéticos con buscador y suma de producto. Instrucciones en `LEEME_LANZADOR.md`.

# Complementos del sistema de almacén (v2)

Copia **todo el contenido de esta carpeta junta**: el HTML y la carpeta `addons/` deben quedar en el mismo lugar (el emulador ya trae sus núcleos dentro de `addons/emulatorjs/`, unos 64 MB, y sus catálogos en `addons/games/retro/db/`, unos 22 MB). Respecto al original, el HTML solo añade: la carga de `addons/admin-addons.js`, la corrección del error B1 (ver `REPORTE_BUGS.md`) y el botón «Añadir partida» de la ventana de edición del Historial (cambio 2 de abajo). Todo lo demás del sistema funciona igual.

## Cambios de esta versión

1. **ALMACEN y Minijuegos, también en el Visor de rangos.** En la copia que muestra el visor para el rol ALMACEN ahora aparece el botón **Minijuegos** (el rol ALMACEN ya lo tenía al iniciar sesión). El visor sigue siendo solo lectura y los demás roles no cambian.
2. **Base de datos → Historial → Editar: añadir partidas.** La ventana de edición de una salida ya tiene los botones **«Añadir partida»** y **«+5 filas»** (también junto a las acciones de la barra superior). Las filas nuevas se guardan con la salida, se pueden quitar y salen en la impresión; las filas vacías no se guardan ni se imprimen.
3. **Emulador renovado (EmulatorJS 4.2.3, estable).** 28 núcleos dentro del paquete, N64 con el núcleo estable (se quitó el experimental), **30 filtros de imagen** y **3 perfiles de calidad** para todas las consolas, **PSP** (necesita `herramientas/Iniciar_Servidor_Local`), reconocimiento de juegos de **cualquier región** con catálogos oficiales, **trucos** por juego y región (1,29 millones de códigos), **BIOS opcionales** verificadas, y menos consumo (pausa al cambiar de pestaña). PS2, Xbox y Dreamcast se identifican pero no se pueden ejecutar en un navegador. Detalles, lo que se probó y lo que no: `LEEME_EMULADOR.md`.

## Quién ve qué

| Rol | Visor de rangos | Minijuegos |
|---|---|---|
| ADMIN | sí | sí |
| ALMACEN | no | **sí** (nuevo) |
| Cualquier otro rol | no | no |

Los botones aparecen en la barra de herramientas tras iniciar sesión. Cada usuario guarda sus propios récords, partidas y colección (los datos de uno no los ve otro).

## Minijuegos

Menú principal con 4 tarjetas, tema día/noche, sonido y mando (control) en todos.

1. **Dino del almacén** – corredor infinito con 6 zonas y clima, 15 patrones de obstáculos, potenciadores, combos, misiones, pieles desbloqueables, fantasma de tu mejor carrera y desafío diario.
2. **Pinball** – 3 mesas (Almacén, Puerto, Neón) con física propia, flippers, bumpers, spinners, misiones, multibola, tiro de precisión, sacudidas y TILT. Mantén `Espacio` para cargar el émbolo y suéltalo para lanzar; `Z` / `X` = flippers.
3. **Crónicas** – aventura de ficción interactiva. Eliges tema (puede consultar fuentes en internet), la IA planifica la historia y la ilustra con arte pixelado propio. Cada capítulo es una pequeña sala con 3 zonas que explorar **escribiendo órdenes en español** («examina el cuadro», «coge la llave», «habla con Marcos sobre el faro», «abre la puerta con la llave», «ve al norte»…), con minimapa, objetivos, cuaderno de pistas, oscuridad/luz, puzles (llave, código, cuerda, palanca, monedas), memoria de los personajes y reloj de exploración. También puedes jugar solo con los botones. Aprende de cada partida (temas, datos, valoraciones) y entrega una historia distinta cada vez. Escribe `ayuda` dentro del juego para ver los comandos.
4. **Emulador retro** – NES, Game Boy/Color/Advance, SNES, N64, PlayStation, PSP, DS, Mega Drive, Master System, Game Gear, 32X, PC Engine, Atari, Neo Geo Pocket, WonderSwan y Virtual Boy; ver `LEEME_EMULADOR.md`.

## Límites (sin letra pequeña)

* **Crónicas no es un modelo de lenguaje.** Es un motor de reglas y plantillas con comprensión de órdenes en español (verbos, sinónimos, erratas, pronombres, varias órdenes en una frase). Entiende mucho, pero una frase muy fuera de lo previsto recibirá un «no sé cómo hacer eso». Los datos «investigados» requieren internet; sin conexión usa lo aprendido antes.
* **Emulador:** probado con el motor real y ROMs/discos de prueba hechos a mano (NES, GB, GBC, GBA, SNES, Mega Drive, N64 con mupen64plus y PS1), con los 30 filtros, los perfiles de calidad, los trucos (código propio en NES, comprobado en el núcleo) y dentro de la aplicación por doble clic y por servidor. Del resto de consolas solo se comprobó que el núcleo arranca. **No se probó con juegos comerciales ni con mandos físicos**, y **no pude ejecutar un juego de PSP** en el entorno de pruebas (necesita el servidor local `herramientas/Iniciar_Servidor_Local`, y al usarlo los datos del navegador quedan en otra dirección que con doble clic). **PS2, Xbox y Dreamcast** solo se identifican. No incluye ROMs ni BIOS comerciales. El rendimiento depende del equipo.
* El Visor de rangos y los minijuegos necesitan los mismos CDN que el sistema original (iconos, estilos); sin internet el aspecto se degrada igual que en el original.

## Archivos

* `addons/admin-addons.js` – núcleo, permisos y botones.
* `addons/visor-roles.js` – Visor de rangos (solo lectura).
* `addons/minijuegos.js` y `addons/games/**` – minijuegos (`kit.js`, `dino*`, `pinball/`, `historia/`, `retro/`).
* `addons/emulatorjs/` – motor y núcleos del emulador (`pack/` para doble clic, `data/` para servidor, `manifest.js`, `cores.json`, licencia).
* `herramientas/` – `Iniciar_Servidor_Local.bat/.py/.js/.sh` (servidor local para PSP) y las herramientas opcionales que regeneran el motor (`build_ejs.py`), los filtros (`build_shaders.py`) y los catálogos (`build_gamedb.py`, `build_bios.py`).
* `addons/games/retro/db/` – catálogos de juegos, trucos y BIOS conocidas (libretro-database, CC BY-SA 4.0).
