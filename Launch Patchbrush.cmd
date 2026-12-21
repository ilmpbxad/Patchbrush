@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
    echo Node.js is required to launch Patchbrush.
    pause
    exit /b 1
)
if not defined PATCHBRUSH_PORT set "PATCHBRUSH_PORT=7870"
if /i "%~1"=="--choose-forge" (
    node.exe forge-start.mjs --choose-forge
) else (
    node.exe forge-start.mjs
)
if not "%PATCHBRUSH_NO_BROWSER%"=="1" start "" /b powershell.exe -NoProfile -Command "$url='http://127.0.0.1:'+ $env:PATCHBRUSH_PORT; for ($i=0; $i -lt 20; $i++) { try { $reply=Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 1; if ($reply.Content -match '<title>Patchbrush</title>') { Start-Process $url; exit } } catch {}; Start-Sleep -Milliseconds 250 }"
node.exe server.mjs
if errorlevel 1 pause
