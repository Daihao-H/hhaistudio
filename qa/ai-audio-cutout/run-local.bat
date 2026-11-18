@echo off
rem Reproduce the "local model run" child exactly as studio/server/providers/local.mjs spawns it.
rem   usage: run-local.bat <exe> <label> <script> <arg1> <arg2> ...
setlocal
set "EXE=%~1"
set "LABEL=%~2"
set "Q=D:\HHAiStudio\qa\ai-audio-cutout"
shift
shift
set "ARGS="
:loop
if "%~1"=="" goto run
set "ARGS=%ARGS% %1"
shift
goto loop
:run
set "ELECTRON_RUN_AS_NODE=1"
set "OPENFILM_HOME=C:\Users\USER\.hhai-studio-dev"
echo === %LABEL% ===
echo cmd: "%EXE%" %ARGS%
"%EXE%" %ARGS% > "%Q%\.localrun-%LABEL%.out" 2> "%Q%\.localrun-%LABEL%.err"
echo exit code = %ERRORLEVEL%
