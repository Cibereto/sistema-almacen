<#
  Instala el lanzador del Sistema de Almacén en ESTA computadora (sin permisos de administrador):
    - Copia el lanzador a %LOCALAPPDATA%\SistemaAlmacen (así funciona aunque Google Drive
      todavía no haya montado la unidad G: al encender).
    - Crea el acceso directo "Sistema Almacén" en el escritorio.
    - Opcional: inicio automático al encender (solo prepara el servidor, sin abrir ventana).
  Se ejecuta con Instalar_Lanzador.bat (en esta misma carpeta). Repetirlo no hace daño.
#>
$ErrorActionPreference = 'Stop'
$UTF8 = New-Object System.Text.UTF8Encoding($false)

function Escribir([string]$t, [string]$color = 'Gray') { Write-Host $t -ForegroundColor $color }

$origenLanzador = [string]$env:ALMACEN_INSTALADOR_DIR
if (-not $origenLanzador) { $origenLanzador = Split-Path -Parent $MyInvocation.MyCommand.Path }
$origenLanzador = $origenLanzador.TrimEnd('\')
$raiz = Split-Path -Parent (Split-Path -Parent $origenLanzador)   # ...\herramientas\lanzador -> raíz

$appDir = Join-Path $env:LOCALAPPDATA 'SistemaAlmacen'
if (-not (Test-Path -LiteralPath $appDir)) { New-Item -ItemType Directory -Path $appDir -Force | Out-Null }

Escribir ''
Escribir '  Sistema de Almacén · Instalación del acceso directo' 'Cyan'
Escribir '  ---------------------------------------------------' 'Cyan'
Escribir ('  Carpeta del sistema: ' + $raiz)

# Si hay un lanzador anterior en marcha, se detiene para que arranque la versión nueva.
try {
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like '*Lanzador_Almacen.ps1*' -and $_.ProcessId -ne $PID } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Escribir '  Se detuvo el lanzador anterior (se abrirá la versión nueva).' 'Yellow' }
} catch { }

$fuente = Join-Path $origenLanzador 'Lanzador_Almacen.ps1'
if (-not (Test-Path -LiteralPath $fuente)) { throw ('No se encontró ' + $fuente) }
Copy-Item -LiteralPath $fuente -Destination (Join-Path $appDir 'Lanzador_Almacen.ps1') -Force

$icono = Join-Path $appDir 'sistema_almacen.ico'
$icoFuente = Join-Path $raiz 'BASE_DATOS\Favicon_Almacen_Central_Cultur.ico'
if (Test-Path -LiteralPath $icoFuente) { Copy-Item -LiteralPath $icoFuente -Destination $icono -Force }

# Configuración: se conserva lo que ya exista y se anota la carpeta de origen.
$configPath = Join-Path $appDir 'config.json'
$cfg = [ordered]@{ puerto = 47811; archivoHtml = 'Sistema_Almacen_Offline.html'; rutasPreferidas = @('G:\Mi unidad', 'G:\My Drive'); raiz = ''; origen = ''; navegador = 'auto' }
if (Test-Path -LiteralPath $configPath) {
    try {
        $previo = [System.IO.File]::ReadAllText($configPath, $UTF8) | ConvertFrom-Json
        foreach ($p in $previo.PSObject.Properties) { $cfg[$p.Name] = $p.Value }
    } catch { }
}
$cfg.origen = $raiz
if (Test-Path -LiteralPath (Join-Path $raiz 'llave_sistema.dat')) { $cfg.raiz = $raiz }
($cfg | ConvertTo-Json -Depth 4) | ForEach-Object { [System.IO.File]::WriteAllText($configPath, $_, $UTF8) }

# Comando del acceso directo: se lee el script como texto para no depender de la
# política de ejecución de scripts del equipo.
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$scriptLocal = (Join-Path $appDir 'Lanzador_Almacen.ps1').Replace("'", "''")
function Get-Argumentos([string]$modo) {
    return "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command `"`$env:ALMACEN_MODO='$modo'; . ([ScriptBlock]::Create([IO.File]::ReadAllText('$scriptLocal', [Text.Encoding]::UTF8)))`""
}

$shell = New-Object -ComObject WScript.Shell
function New-Acceso([string]$ruta, [string]$modo, [string]$descripcion) {
    $lnk = $shell.CreateShortcut($ruta)
    $lnk.TargetPath = $ps
    $lnk.Arguments = (Get-Argumentos $modo)
    $lnk.WorkingDirectory = $appDir
    $lnk.WindowStyle = 7
    $lnk.Description = $descripcion
    if (Test-Path -LiteralPath $icono) { $lnk.IconLocation = $icono + ',0' }
    $lnk.Save()
}

$escritorio = [Environment]::GetFolderPath('Desktop')
$accesoEscritorio = Join-Path $escritorio 'Sistema Almacén.lnk'
New-Acceso $accesoEscritorio 'ventana' 'Abre el Sistema de Almacén con enlace automático a Google Drive'
Escribir ('  Acceso directo creado: ' + $accesoEscritorio) 'Green'

$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Sistema Almacén.lnk'
try { New-Acceso $menu 'ventana' 'Abre el Sistema de Almacén'; Escribir '  También quedó en el menú Inicio.' 'Green' } catch { }

$inicio = Join-Path ([Environment]::GetFolderPath('Startup')) 'Sistema Almacén (preparar).lnk'
Escribir ''
$resp = Read-Host '  ¿Preparar el sistema automáticamente al encender la computadora? (S/N)'
if ($resp -match '^[sS]') {
    New-Acceso $inicio 'inicio' 'Prepara el Sistema de Almacén al iniciar Windows (espera a Google Drive)'
    Escribir '  Inicio automático activado (prepara el enlace; la ventana se abre con el acceso directo).' 'Green'
} elseif (Test-Path -LiteralPath $inicio) {
    Remove-Item -LiteralPath $inicio -Force
    Escribir '  Inicio automático desactivado.' 'Yellow'
}

Escribir ''
Escribir '  Listo. Usa siempre el acceso directo "Sistema Almacén" del escritorio.' 'Cyan'
Escribir '  Recomendación: en Google Drive marca la carpeta del sistema como "Disponible sin conexión".' 'Cyan'
Escribir ''
$abrir = Read-Host '  ¿Abrir el sistema ahora? (S/N)'
if ($abrir -match '^[sS]') { Start-Process -FilePath $ps -ArgumentList (Get-Argumentos 'ventana') -WindowStyle Hidden }
