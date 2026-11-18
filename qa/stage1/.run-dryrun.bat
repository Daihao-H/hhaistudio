@echo off
rem Run the packaged app as Node to execute the bundled migration entry with --dry-run.
rem (ASCII-only on purpose: a UTF-8 CJK comment line makes cmd.exe mis-parse the batch.)
setlocal
set "ELECTRON_RUN_AS_NODE=1"
set "TARGET=%LOCALAPPDATA%\Programs\HHAIStudio"
set "MIG=%TARGET%\tools\migrate"
set "Q=D:\HHAiStudio\qa\stage1"
cd /d "%MIG%"
"%TARGET%\HHAIStudio.exe" migrate-t1.mjs --dry-run < nul > "%Q%\.dry-run-out.txt" 2> "%Q%\.dry-run-err.txt"
exit /b %ERRORLEVEL%
