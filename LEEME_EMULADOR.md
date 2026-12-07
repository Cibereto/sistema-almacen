# Emulador retro (4.º minijuego)

Disponible para **ADMIN** y **ALMACEN**, dentro de *Minijuegos*. Funciona abriendo el HTML con doble clic (sin internet) y por servidor.

## Novedades de esta versión

1. **Motor estable más reciente: EmulatorJS 4.2.3** (antes 4.0.8), con **28 núcleos** y la variante multihilo de los pesados (N64, PS1, DS, PSP) dentro del paquete. Se probó que **los 28 núcleos y las 4 variantes multihilo arrancan**.
2. **N64: núcleo estable.** Se quitó `parallel_n64` (experimental, el que daba los fallos). La ficha ofrece solo **mupen64plus_next** (GLideN64), el núcleo de N64 mantenido y el que EmulatorJS usa por defecto. El archivo de `parallel_n64` sigue disponible en el paquete opcional de núcleos extra, sin aparecer en pantalla.
3. **Filtros de imagen para todas las consolas y núcleos: 30** (14 del motor + 16 de libretro/glsl-shaders): bilineal nítido, xBRZ, ScaleFX, FSR y FXAA (para 3D), CRT (varios), líneas de barrido, LCD de Game Boy / GBC / GBA / DS con color real y más. Funcionan igual con núcleos 2D y 3D (se comprobó que compilan en WebGL1 y WebGL2) y los extra se cargan solo cuando eliges uno. Hay un modo **Automático** que elige el filtro según la consola y la calidad.
4. **Tres perfiles de calidad:** *Ahorro* (resolución nativa, salto automático de cuadros), *Equilibrado* (recomendado) y *Calidad* (mayor resolución interna, antialiasing, color real). Cambian opciones reales de cada núcleo (comprobado en N64: 320×240 en *Ahorro*, 960×720 en *Calidad*). Se elige en la ficha del juego o en ☰ Menú → Imagen y sonido.
5. **PSP** (núcleo PPSSPP) añadida a la lista. **Necesita abrir el sistema con `herramientas/Iniciar_Servidor_Local`** (ver abajo).
6. **PlayStation 2, Xbox (la primera) y Dreamcast:** se **identifican** (nombre oficial, región, código de serie) pero **no se pueden ejecutar**: no existe un núcleo de estas consolas que funcione dentro de un navegador. La ficha lo dice y recomienda **PCSX2** (PC) o **NetherSX2** (Android), **xemu** (Xbox) y **Flycast** (Dreamcast).
7. **Juegos de cualquier región.** Se reconoce cada juego contra los catálogos oficiales **No-Intro y Redump (63 475 entradas)** por suma CRC32, por código de serie del disco (SLUS, SLES, SLPS, ULUS, ULES, ULJM, SCUS, MS-…) o por la cabecera; se muestran el nombre oficial y la región, y el motor recibe esa región (60 Hz NTSC o 50 Hz PAL, BIOS/idioma del núcleo). Se puede **forzar la región** en la ficha. Discos aceptados: `.iso`, `.cso`, `.chd`, `.pbp`, `.cue` + `.bin`, y `.zip`.
8. **Trucos.** Menú ☰ → pestaña **Trucos**: **21 788 juegos y 1,29 millones de códigos** del catálogo de libretro, buscados por título y región (marca «tu versión» u «otra región»), con buscador, lista de activos, y entrada de **códigos propios** (Game Genie, Action Replay, GameShark…). Se guardan por usuario y juego y se aplican solos al volver a abrir el juego.
9. **BIOS opcionales** (pantalla principal → «BIOS (opcional)»): subes las tuyas, se **verifican** contra el catálogo oficial (tamaño + CRC32), se renombran al nombre exacto que busca el núcleo y se usan solo en las consolas que las aprovechan. **No se incluye ninguna BIOS.**
10. **Menos recursos:** el juego se **pausa solo al cambiar de pestaña** (se puede desactivar), los datos y filtros se cargan solo cuando hacen falta, perfil *Ahorro*, y un aviso sugiere ese perfil si el juego va por debajo de ~42 FPS de forma sostenida.

## Consolas

Se reconoce el juego por su cabecera o catálogo, no solo por la extensión; acepta archivos sueltos o `.zip`. Para PlayStation con varias pistas, elige el `.cue` y todos los `.bin` a la vez.

| Consola | Núcleo(s) | Estado |
|---|---|---|
| NES / Famicom | fceumm · nestopia | probado con ROM de prueba |
| Game Boy / Game Boy Color | gambatte · mgba | probado con ROM de prueba (incluye guardado de cartucho) |
| Game Boy Advance | mgba | probado con ROM de prueba |
| Super Nintendo | snes9x | probado con ROM de prueba |
| Nintendo 64 | **mupen64plus_next** | probado con ROM de prueba (perfiles y filtros WebGL2 incluidos) |
| PlayStation 1 | pcsx_rearmed | probado con disco de prueba, sin BIOS |
| Mega Drive / Genesis | genesis_plus_gx | probado con ROM de prueba |
| Master System · Game Gear | genesis_plus_gx | el núcleo arranca; sin ROM real probada |
| Sega 32X | picodrive | el núcleo arranca; sin ROM real probada |
| Nintendo DS | melonds · desmume · desmume2015 | el núcleo arranca; sin ROM real probada |
| PC Engine / TurboGrafx-16 | mednafen_pce | el núcleo arranca; sin ROM real probada |
| Atari 2600 · 7800 · Lynx · Jaguar | stella2014 · prosystem · handy · virtualjaguar | el núcleo arranca; sin ROM real probada |
| Neo Geo Pocket · WonderSwan · Virtual Boy | mednafen_ngp · mednafen_wswan · beetle_vb | el núcleo arranca; sin ROM real probada |
| **PSP** | ppsspp (multihilo) | el núcleo arranca con aislamiento; **no se pudo ejecutar un juego en el entorno de pruebas** (ver límites) |
| PlayStation 2 · Xbox · Dreamcast | — | solo se identifican; **no se ejecutan** |

### ¿Y la BIOS?
* **PlayStation 1:** con la BIOS original (`scph5501.bin` EE.UU., `scph5500.bin` Japón, `scph5502.bin` Europa) mejora la compatibilidad de algunos juegos. El núcleo más estable disponible en navegador sigue siendo **pcsx_rearmed**; `mednafen_psx_hw` (más exacto, por hardware) exige BIOS y sin ella no genera imagen, por eso no se ofrece.
* **GBA:** `gba_bios.bin` (opcional). **Nintendo DS:** `bios7.bin` + `bios9.bin` + `firmware.bin` hacen que melonDS arranque como la consola real. **GB/GBC:** `gb_bios.bin`/`gbc_bios.bin` (logotipo de arranque).
* Se copian al motor en la carpeta de sistema del núcleo **y** junto al juego (los dos sitios donde RetroArch las busca). Se comprobó que llegan al motor; **no pude comprobar con una BIOS real** que cada núcleo la use (no se incluye ninguna). Si no notas mejora, quítala.

## PSP: necesita el servidor local
PPSSPP y los núcleos multihilo exigen que el navegador active el modo «aislado» (cabeceras COOP/COEP), y **eso no es posible con doble clic**. Abre **`herramientas/Iniciar_Servidor_Local.bat`** (Windows; también hay `.py`, `.js` y `.sh`). Levanta un servidor **solo en tu equipo** (127.0.0.1) y abre el sistema en `http://127.0.0.1:8765/…`. Deja la ventana abierta mientras juegas.

**Importante:** el navegador guarda los datos **por dirección**. Lo que guardaste abriendo el HTML con doble clic (inventario, usuarios, partidas del emulador) **no aparece** en la dirección del servidor, y al revés. Por eso el puerto es fijo (8765) y se avisa si hubo que usar otro. Si te interesa usar la PSP, lo más cómodo es abrir el sistema siempre por el servidor desde ese momento, o usarlo solo para jugar y volver al doble clic para trabajar.

Sin servidor, la ficha de una PSP muestra el aviso y el botón *Jugar* queda desactivado (no se cuelga).

## Guardado
Todo se guarda en el navegador de este equipo, **por usuario**:
* **Memoria del cartucho** (la partida del propio juego): se guarda sola cada 6 s, al pausar, al salir y con «Guardar partida ahora»; se restaura al volver a abrir.
* **Estados** (instantánea exacta): 5 espacios por juego con vista previa. `F5` guardado rápido, `F9` carga rápida. Un estado de N64 pesa unos 17 MB.
* **Colección, BIOS y trucos**: el juego queda en «Mi colección» con carátula generada; las BIOS y los trucos activos también son por usuario.

## Controles
* **Teclado**: A=Z, B=X, Start=Enter, Select=V, cruceta=flechas (Mega Drive: A=S, B=X, C=Z; el panel muestra el reparto de cada consola). PSP: ✕ ○ □ △ y gatillos en el panel.
* **Control (mando)**: se detecta al pulsar un botón; distingue **Xbox, PlayStation, Nintendo y genérico**. PlayStation, PSP y N64 llevan disposición fija.
* **Menú ☰ (Esc) → Controles**: dibujo con cada botón y su tecla. Atajos: `Esc` menú · `F1` controles · `F2` captura · `F5` guardar · `F9` cargar.
* **Mouse**: sirve en los menús del motor.

## Qué se probó (y qué no)
Con el motor real (no simulado), renderizado por software y **ROMs/discos de prueba hechos a mano** (sin contenido comercial):
* **Arranque de los 28 núcleos y de las 4 variantes multihilo** (la de PSP con aislamiento).
* **ROM de prueba completa** en NES (2 núcleos), Game Boy / Color (2 núcleos), GBA, SNES, Mega Drive, N64 y PS1: imagen esperada, teclado, FPS, estados con vista previa, filtros, memoria del cartucho, mapa de controles.
* **30 filtros** aplicados a una ROM de patrones (cambian la imagen y no la dejan en blanco/negro), y 7 de ellos en el núcleo de N64 (WebGL2) **sin errores de compilación**.
* **Perfiles de calidad** en N64: la resolución interna cambia de verdad.
* **Trucos de punta a punta**: el catálogo encuentra los de un juego por título, un código Game Genie propio **cambia el color del juego de prueba en el núcleo real**, se conserva al reabrir y se quita.
* **Catálogos:** identificación por CRC y por serie (PSP, PS2, Xbox, PS1, `.cso`, `.pbp`), regiones, y búsqueda de trucos por título/región.
* **BIOS:** una BIOS falsa se rechaza; un archivo con el CRC de una entrada del catálogo se reconoce, se renombra y llega al motor en las dos carpetas.
* **Dentro de la aplicación**, con doble clic y por servidor: ficha (calidad, filtro, región), jugar, menú, Trucos, estados, colección, fichas de PSP/PS2/Xbox con y sin aislamiento.

**No probado:** juegos comerciales reales; **ejecutar un juego de PSP** (en el entorno de pruebas la pestaña se cerraba al arrancar PPSSPP con renderizado por software; puede ser una limitación de ese entorno, no lo pude confirmar); que los trucos de cada núcleo (NDS, PSP, PS1, N64…) se apliquen: el mecanismo funciona en NES, el resto depende del núcleo; BIOS reales; mandos físicos; rendimiento en una tarjeta gráfica real; Master System, Game Gear, 32X, DS, PC Engine, Atari, NGP, WonderSwan y Virtual Boy más allá de que el núcleo arranca.

## Límites
* **PS2, Xbox y Dreamcast no se ejecutan** (no hay núcleo para navegador). EmulatorJS no trae núcleo de PS2 ni de Xbox, y los intentos de llevar un emulador de PS2 al navegador (p. ej. Play!) son experimentales y no se integran en este motor, así que no los ofrezco para no darte una mala experiencia.
* **PSP** pide servidor local, es el sistema más pesado en WebAssembly y su calidad *Calidad* (960×544) exige una buena tarjeta gráfica. Los valores del perfil de PSP salen de los nombres de opción que trae el propio núcleo, pero no se pudieron ver funcionando.
* **Trucos:** la compatibilidad de un código depende del núcleo y de la versión del juego; si el catálogo no tiene una versión de tu región se muestran las de otra y pueden no coincidir. Atari 2600/7800/Lynx, Dreamcast, PS2 y Xbox no tienen catálogo (códigos propios sí).
* **Rendimiento:** depende del equipo y del navegador. N64, PS1, DS y PSP son los más exigentes; usa la calidad *Ahorro*.
* **Tamaño:** `addons/emulatorjs/` pesa unos 64 MB y los catálogos 22 MB (los núcleos van en base64).
* **Licencias:** EmulatorJS y los núcleos son GPL (`addons/emulatorjs/LICENSE-EmulatorJS.txt`); los filtros son de libretro/glsl-shaders (cada autor conserva su licencia, ver `addons/emulatorjs/shaders/LEEME.txt`); los catálogos son de libretro-database, CC BY-SA 4.0 (`addons/games/retro/db/`).

## Actualizar o añadir núcleos
* **Núcleos extra (opcional, paquete aparte `Nucleos_Extra.zip`):** arcade (FinalBurn Neo, MAME 2003), Amiga, Commodore, Amstrad, DOS, ZX Spectrum, CD-i y `parallel_n64`. Están compilados para esta versión pero el emulador **no los ofrece en pantalla** (piden juegos o BIOS en formatos propios). Se instalan copiando su carpeta `pack/` dentro de `addons/emulatorjs/` y reemplazando `manifest.js` y `cores.json`.
* **Reconstruir el paquete con otra versión de EmulatorJS:** `herramientas/build_ejs.py RUTA/data SALIDA_PRINCIPAL SALIDA_EXTRA` (la carpeta que contiene `data/` debe traer `LICENSE`) y después `herramientas/build_shaders.py RUTA/glsl-shaders addons/emulatorjs` para volver a añadir los filtros extra. Los catálogos se regeneran con `build_gamedb.py` y `build_bios.py`.
