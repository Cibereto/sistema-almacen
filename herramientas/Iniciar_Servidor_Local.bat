@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Servidor local - Emulador (PSP)
where py >nul 2>nul && ( py -3 Iniciar_Servidor_Local.py & goto fin )
where python >nul 2>nul && ( python Iniciar_Servidor_Local.py & goto fin )
where node >nul 2>nul && ( node Iniciar_Servidor_Local.js & goto fin )
echo No encontre Python ni Node.js en este equipo.
echo Instala Python desde https://www.python.org/downloads/ (marca "Add python.exe to PATH") y vuelve a abrir este archivo.
:fin
pause
