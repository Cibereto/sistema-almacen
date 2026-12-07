@echo off
chcp 65001 >nul
title Sistema Almacén - Quitar acceso directo
powershell -NoProfile -ExecutionPolicy Bypass -Command ". ([ScriptBlock]::Create([IO.File]::ReadAllText('%~dp0Quitar_Lanzador.ps1', [Text.Encoding]::UTF8)))"
echo.
pause
