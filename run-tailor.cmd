@echo off
setlocal
pushd "%~dp0" || exit /b 1

where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo Node.js 22+ and npm are required. Add them to PATH and retry. 1>&2
    goto :failed
)

cd backend || goto :failed
if not exist ".venv\Scripts\python.exe" (
    where uv.exe >nul 2>&1
    if errorlevel 1 (
        echo uv is required to create the backend environment. Add it to PATH and retry. 1>&2
        goto :failed
    )
    uv sync --locked || goto :failed
)

cd ..\frontend || goto :failed
echo Building the Tailor frontend...
if not exist "node_modules\.bin\vite.cmd" (
    call npm.cmd ci || goto :failed
)
call npm.cmd run build || goto :failed

cd ..\extension || goto :failed
echo Building the Tailor browser extension...
if not exist "node_modules\.bin\esbuild.cmd" (
    call npm.cmd ci || goto :failed
)
call npm.cmd run build || goto :failed

echo.
echo Unpacked extension: "%CD%\dist"
echo Load it once in Chrome or Edge Extensions with Developer mode enabled.
echo If it is already installed, reload it from its Extensions card.
echo.
echo Starting Tailor. Use the URL shown below. Press Ctrl+C to stop.
cd ..\backend || goto :failed
".venv\Scripts\python.exe" -B -m app.main
if errorlevel 1 goto :failed
popd
exit /b 0

:failed
echo Tailor could not be started. See the error above. 1>&2
popd
exit /b 1
