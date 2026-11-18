@echo off
setlocal
set "PATH=%~dp0tools\ffmpeg\bin;%~dp0tools\node;C:\Program Files\nodejs;%APPDATA%\npm;%PATH%"
set "OPENFILM_HOME=%USERPROFILE%\.hhai-studio-dev"
set "OPENFILM_SHARED_HOME=%USERPROFILE%\.hhai-studio-dev"
set "OPENFILM_LIBRARY=%USERPROFILE%\.hhai-studio\projects"
set "OPENFILM_STUDIO_PORT=4757"
cd /d "%~dp0"
call pnpm dev