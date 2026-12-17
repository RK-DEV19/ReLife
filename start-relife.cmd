@echo off
setlocal EnableExtensions

REM ReLife does not require npm packages. This launcher runs server.js directly.
set "APP_DIR=%~dp0"
set "NODE_EXE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"

"%NODE_EXE%" --version >nul 2>&1
if errorlevel 1 goto :no_node

REM No bracketed blocks here: inside one, cmd reads the exit code before node has even run.
"%NODE_EXE%" "%APP_DIR%server.js"
set "EXIT_CODE=%errorlevel%"
if not "%EXIT_CODE%"=="0" pause
exit /b %EXIT_CODE%

:no_node
echo.
echo ReLife could not find Node.js.
echo Install Node.js 20 or newer from https://nodejs.org/, then open this file again.
echo.
pause
exit /b 1
