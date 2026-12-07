@echo off
rem Abre el sistema con el lanzador sin instalar nada (requiere que G: ya esté disponible).
rem Para el uso diario conviene el acceso directo que crea INSTALAR_ACCESO_DIRECTO.bat.
set "ALMACEN_MODO=ventana"
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command ". ([ScriptBlock]::Create([IO.File]::ReadAllText('%~dp0herramientas\lanzador\Lanzador_Almacen.ps1', [Text.Encoding]::UTF8)))"
