# Sistema Almacén · código

Código del Sistema Almacén (Almacén Central). **Este repositorio contiene solo el código**:
los datos (BASE_DATOS, salidas, entradas, catálogo) viven únicamente en Google Drive y
nunca deben subirse aquí (ver `.gitignore`).

- `Sistema_Almacen_Offline.html` · sistema principal.
- `addons/` · complementos (no incluye los Minijuegos: emulador y juegos se quedan solo en las PC).
- `recursos/` · librerías locales (estilos, iconos, Excel, PDF).
- `herramientas/lanzador/` · lanzador PowerShell de las PC.
- `index.html` · abre el sistema (para la versión app/web).

## Modos
- **PC** (lanzador `http://127.0.0.1` o archivo directo): todo igual que siempre, todos los rangos.
- **App** (APK o página publicada `https://`): solo puede iniciar sesión un usuario **ADMIN** (`addons/modo-app.js`).

## Actualizar
Cada actualización (.zip) se copia a la carpeta de Google Drive **y** sus archivos se suben a este
repositorio con GitHub Desktop (Commit → Push). La app toma el código nuevo al abrirse.

> Repositorio **privado**: el código aún contiene la contraseña maestra; no hacerlo público
> hasta que se mueva a Google Drive (siguiente fase).
