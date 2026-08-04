@echo off
title REALPECADO - Servidor

cd /d "%~dp0"

:start
cls
echo.
echo  ===================================
echo   REALPECADO - Servidor
echo   Hospedagem de Bots Discord
echo  ===================================
echo.

if not exist "%~dp0.env" (
    echo  [ERRO] Arquivo .env nao encontrado!
    echo  Execute install.bat primeiro.
    echo.
    pause
    exit /b 1
)

if not exist "%~dp0node_modules" (
    echo  [ERRO] Dependencias nao instaladas!
    echo  Execute install.bat primeiro.
    echo.
    pause
    exit /b 1
)

echo  Liberando porta 3000...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3000 "') do (
    taskkill /f /pid %%a >nul 2>&1
)
timeout /t 1 /nobreak >nul

echo  Iniciando servidor...
echo  Acesse: http://localhost:3000
echo.
echo  Pressione CTRL+C para parar
echo  ===================================
echo.

node "%~dp0server.js"

echo.
echo  Servidor encerrado.
echo.
choice /c SR /m "S=Reiniciar  R=Sair: "
if %errorlevel%==1 goto start

echo.
pause
