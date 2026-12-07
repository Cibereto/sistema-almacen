<#
  Quita el lanzador de ESTA computadora: accesos directos y copia local.
  No toca la carpeta del sistema ni Google Drive.
#>
$ErrorActionPreference = 'Continue'
$appDir = Join-Path $env:LOCALAPPDATA 'SistemaAlmacen'
$rutas = @(
    (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Sistema Almacén.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Programs')) 'Sistema Almacén.lnk'),
    (Join-Path ([Environment]::GetFolderPath('Startup')) 'Sistema Almacén (preparar).lnk')
)
foreach ($r in $rutas) { if (Test-Path -LiteralPath $r) { Remove-Item -LiteralPath $r -Force; Write-Host ('  Eliminado: ' + $r) } }
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*Lanzador_Almacen.ps1*' -and $_.ProcessId -ne $PID } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host '  Lanzador en ejecución detenido.' }
if (Test-Path -LiteralPath $appDir) { Remove-Item -LiteralPath $appDir -Recurse -Force; Write-Host ('  Eliminado: ' + $appDir) }
Write-Host ''
Write-Host '  Listo. La carpeta del sistema y sus datos no se modificaron.' -ForegroundColor Cyan
