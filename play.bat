@echo off
chcp 65001 >nul
rem 더블클릭으로 로컬 플레이: 필요하면 npm install·썸네일을 준비하고 런처 창(tools\launcher.ps1)을 연다.
rem 런처가 개발 서버를 켜고, 게임 카드를 누르면 그 게임을 연다. 런처 창을 닫으면 서버도 꺼진다.
setlocal
cd /d "%~dp0"
title RuonEngine 로컬 플레이

where node >nul 2>nul
if errorlevel 1 goto no_node
node -e "process.exit(process.features.typescript ? 0 : 1)" >nul 2>nul
if errorlevel 1 goto old_node

if exist node_modules\ goto installed
echo 처음 실행이라 필요한 파일을 내려받습니다. 1~2분 걸릴 수 있습니다...
call npm ci
if errorlevel 1 goto fail
:installed

if exist dist\thumbs\*.png goto thumbs_ready
echo 게임 목록 썸네일을 만드는 중입니다. 처음 한 번만 합니다...
call npm run build >nul 2>nul && call npm run thumbs >nul 2>nul
if errorlevel 1 echo 썸네일을 만들지 못했습니다. 그림 없이 목록만 보입니다.
:thumbs_ready

start "" powershell -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "%~dp0tools\launcher.ps1"
exit /b 0

:no_node
echo Node.js 가 설치되어 있지 않습니다.
echo https://nodejs.org 에서 LTS 버전을 설치한 뒤 play.bat 을 다시 더블클릭하세요.
start "" https://nodejs.org/
pause
exit /b 1

:old_node
echo Node.js 버전이 낮습니다. https://nodejs.org 에서 최신 LTS 버전으로 업데이트한 뒤 다시 실행하세요.
start "" https://nodejs.org/
pause
exit /b 1

:fail
echo.
echo 실행 중 오류가 났습니다. 위 메시지를 확인하세요.
pause
exit /b 1
