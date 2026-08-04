@echo off
title REALPECADO - Instalacao

echo.
echo  ===================================
echo   REALPECADO - Instalador
echo  ===================================
echo.

cd /d "%~dp0"

echo  Verificando Node.js...
node --version >nul 2>&1
if %errorlevel% neq 0 (
    echo  [ERRO] Node.js nao encontrado!
    echo  Baixe em: https://nodejs.org
    echo.
    pause
    exit /b 1
)
echo  [OK] Node.js encontrado!

echo.
echo  Instalando dependencias...
echo  Aguarde...
echo.

call npm install

echo.
echo  Criando arquivo .env...
if not exist "%~dp0.env" (
    copy "%~dp0.env.example" "%~dp0.env" >nul
    echo  [OK] Arquivo .env criado!
    echo.
    echo  ===================================================
    echo   Abra o arquivo .env e preencha:
    echo.
    echo   DISCORD_CLIENT_ID     = ID do app Discord
    echo   DISCORD_CLIENT_SECRET = Secret do app Discord
    echo   DISCORD_REDIRECT_URI  = http://localhost:3000/auth/callback
    echo   SESSION_SECRET        = qualquer texto longo
    echo   ADMIN_DISCORD_ID      = seu ID do Discord
    echo.
    echo   discord.com/developers/applications
    echo  ===================================================
    echo.
    notepad "%~dp0.env"
) else (
    echo  [OK] .env ja existe!
)

echo.
echo  ===================================
echo   PRONTO! Execute o start.bat
echo  ===================================
echo.
pause
