@echo off
echo ========================================
echo   RAG Consultant - Node.js Backend
echo ========================================
echo.

cd /d "%~dp0backend-node"

echo Current directory: %CD%
echo.

echo Checking if node_modules exists...
if not exist "node_modules\" (
    echo Installing dependencies...
    call npm install
    echo.
)

echo Starting server...
echo.
node server.js

pause
