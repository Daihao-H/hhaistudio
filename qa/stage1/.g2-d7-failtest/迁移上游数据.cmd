@echo off
rem ------------------------------------------------------------------
rem  HHAIStudio - import the upstream OpenFilm's data (one click).
rem  Run it once, after installing HHAIStudio. Read the .md file in this
rem  folder for what it does and what it changes.
rem
rem  It only copies: the upstream's own folders are never deleted.
rem  Nothing is written without your confirmation.
rem ------------------------------------------------------------------
setlocal
chcp 65001 > nul
set "HERE=%~dp0"

rem the app's own program runs as Node (the build keeps that fuse on):
rem no extra runtime has to be installed
set "APPHOME=C:\Users\USER\AppData\Local\Programs\HHAIStudio"
if exist "%APPHOME%\HHAIStudio.exe" goto :app_main
if exist "%APPHOME%\HHAIStudio Preview.exe" goto :app_preview
if exist "%APPHOME%\HHAIStudio Dev.exe" goto :app_dev

rem the checkout's own node, when this runs from the repository
if exist "%HERE%..\..\..\tools\node\node.exe" goto :checkout
where node > nul 2>&1
if not errorlevel 1 goto :path

echo.
echo   [HHAIStudio] No Node runtime was found next to this file.
echo   Keep this folder inside the installed HHAIStudio, and try again.
echo.
pause
exit /b 1

:app_main
set "APPEXE=%APPHOME%\HHAIStudio.exe"
goto :app

:app_preview
set "APPEXE=%APPHOME%\HHAIStudio Preview.exe"
goto :app

:app_dev
set "APPEXE=%APPHOME%\HHAIStudio Dev.exe"
goto :app

:app
set "ELECTRON_RUN_AS_NODE=1"
"%APPEXE%" "%HERE%migrate-t1.mjs" %*
goto :done

:checkout
"%HERE%..\..\..\tools\node\node.exe" "%HERE%migrate-t1.mjs" %*
goto :done

:path
node "%HERE%migrate-t1.mjs" %*
goto :done

:done
set "CODE=%ERRORLEVEL%"
echo.
if not "%CODE%"=="0" goto :failed
echo   [HHAIStudio] Done. See the summary above, and the README in this folder.
goto :end

:failed
echo   [HHAIStudio] The migration did not finish - exit code %CODE%. The reason is printed above.
echo   Nothing was deleted, and the upstream app still works. You can run this file again.

:end
pause
exit /b %CODE%
