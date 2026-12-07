@echo off
chcp 65001 >nul
title Sistema Almacén - Instalar acceso directo
set "ALMACEN_INSTALADOR_DIR=%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ". ([ScriptBlock]::Create([IO.File]::ReadAllText('%~dp0Instalar_Lanzador.ps1', [Text.Encoding]::UTF8)))"
if errorlevel 1 (
  echo.
  echo  Hubo un problema durante la instalacion. Revisa el mensaje de arriba.
)
echo.
pause
