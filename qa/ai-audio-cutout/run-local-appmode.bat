@echo off
rem Same child as run-local.bat, but WITHOUT ELECTRON_RUN_AS_NODE (exactly how providers/local.mjs spawns it).
setlocal
set "Q=D:\HHAiStudio\qa\ai-audio-cutout"
set "OPENFILM_HOME=C:\Users\USER\.hhai-studio-dev"
set "EXE=%~1"
set "SCRIPT=%~2"
set "SRC=%~3"
set "OUT=%~4"
echo === appmode (no ELECTRON_RUN_AS_NODE) ===
"%EXE%" "%SCRIPT%" cutout birefnet-lite "%SRC%" "%OUT%" > "%Q%\.localrun-appmode.out" 2> "%Q%\.localrun-appmode.err"
echo exit code = %ERRORLEVEL%
