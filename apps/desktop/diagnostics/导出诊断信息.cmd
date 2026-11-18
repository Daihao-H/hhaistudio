@echo off
rem ------------------------------------------------------------------
rem  HHAIStudio - export diagnostics for support (one click).
rem
rem  It collects what support needs to help you: the app version and
rem  where it is installed, the shape of the Studio home (names only),
rem  the recent logs (with secrets scrubbed), which ports are in use,
rem  the operating system and the graphics card, and a short form to
rem  fill in. The result is a zip on your Desktop.
rem
rem  It never collects your key, your account, your projects, your
rem  videos or your documents.
rem
rem  Read the README (导出诊断信息.md) in this folder for the details.
rem ------------------------------------------------------------------
setlocal
chcp 65001 > nul
set "HERE=%~dp0"
set "APPHOME=%HERE%..\.."

rem the app's own program runs as Node (the build keeps that fuse on):
rem no extra runtime has to be installed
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
"%APPEXE%" "%HERE%collect-diagnostics.mjs" %*
goto :done

:checkout
"%HERE%..\..\..\tools\node\node.exe" "%HERE%collect-diagnostics.mjs" %*
goto :done

:path
node "%HERE%collect-diagnostics.mjs" %*
goto :done

:done
set "CODE=%ERRORLEVEL%"
echo.
if not "%CODE%"=="0" goto :failed
echo   [HHAIStudio] Diagnostics exported. Fill in the steps form in the
echo   zip, then send the zip to support.
goto :end

:failed
echo   [HHAIStudio] The export did not finish - exit code %CODE%.
echo   Nothing on this computer was changed. You can run this file again.

:end
pause
exit /b %CODE%
