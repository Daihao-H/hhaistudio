@echo off
setlocal
set "PATH=%~dp0tools\ffmpeg\bin;%~dp0tools\node;%PATH%"
set "OPENFILM_HOME=%USERPROFILE%\.hhai-studio"
set "OPENFILM_SHARED_HOME=%USERPROFILE%\.hhai-studio"
set "OPENFILM_LIBRARY=%USERPROFILE%\.hhai-studio\projects"
set "OPENFILM_STUDIO_PORT=4748"
"%~dp0tools\node\node.exe" "%~dp0packages\openfilm\bin\openfilm.mjs" open