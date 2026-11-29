@echo off
chcp 65001 >nul
rem 더블클릭으로 로컬 플레이: package-lock.json 이 바뀌었으면 npm ci, 개발 서버(npm run dev)를 띄우고 브라우저로 게임 목록을 연다.
rem 게임 탭을 모두 닫거나, 이 창을 닫거나, Ctrl+C 를 누르면 서버가 꺼진다.
setlocal
cd /d "%~dp0"
title AronaEngine 로컬 플레이

where node >nul 2>nul
if errorlevel 1 goto no_node
node -e "process.exit(process.features.typescript ? 0 : 1)" >nul 2>nul
if errorlevel 1 goto old_node

rem 다른 창의 서버가 켜져 있으면 그 서버가 node_modules 파일을 잡고 있어 설치가 깨진다: 먼저 끄게 한다
node -e "require('net').connect(8000,'127.0.0.1').on('connect',()=>process.exit(0)).on('error',()=>process.exit(1))"
if %errorlevel% equ 0 goto busy

rem package-lock.json 이 마지막 설치 때와 같고 package.json 의 패키지가 다 있으면 건너뛴다 (pull 로 바뀌었거나 설치가 깨졌으면 다시 설치)
node -e "const f=require('fs'),p=JSON.parse(f.readFileSync('package.json','utf8')),h=require('crypto').createHash('sha1').update(f.readFileSync('package-lock.json')).digest('hex');let o='';try{o=f.readFileSync('node_modules/.play-lock','utf8')}catch{}const all=Object.keys({...p.dependencies,...p.devDependencies}).every(n=>f.existsSync('node_modules/'+n+'/package.json'));process.exit(o===h?(all?0:1):1)"
if %errorlevel% equ 0 goto installed
echo 필요한 파일을 내려받습니다 (처음이거나 업데이트 뒤 한 번). 1~2분 걸릴 수 있습니다...
rem npm 은 음수 코드(-4048 등)로도 실패하므로 errorlevel 1 이 아니라 0 과 다른지 본다
call npm ci
if %errorlevel% neq 0 goto fail
node -e "const f=require('fs');f.writeFileSync('node_modules/.play-lock',require('crypto').createHash('sha1').update(f.readFileSync('package-lock.json')).digest('hex'))"
:installed

if exist dist\thumbs\*.png goto thumbs_ready
echo 게임 목록 썸네일을 만드는 중입니다. 처음 한 번만 합니다...
call npm run build >nul 2>nul && call npm run thumbs >nul 2>nul
if %errorlevel% neq 0 echo 썸네일을 만들지 못했습니다. 그림 없이 목록만 보입니다.
:thumbs_ready

rem 서버가 응답하면 기본 브라우저로 연다 (최대 약 4분 기다림)
start "" /b powershell -NoProfile -Command "for($i=0;$i -lt 100;$i++){try{$null=Invoke-WebRequest http://127.0.0.1:8000/ -UseBasicParsing -TimeoutSec 2;Start-Process http://localhost:8000/;break}catch{Start-Sleep -Milliseconds 500}}"
echo.
echo 게임 목록: http://localhost:8000  (브라우저가 곧 열립니다)
echo 브라우저의 게임 탭을 모두 닫으면 이 창도 닫힙니다 (Ctrl+C 로도 끌 수 있어요).
echo.
rem 브라우저에서 게임 페이지를 모두 닫으면 서버가 스스로 꺼지고 이 창도 닫힌다
set ARONA_EXIT_WHEN_CLOSED=1
call npm run dev
if %errorlevel% neq 0 goto fail
exit /b 0

:busy
echo 8000 포트를 이미 쓰고 있습니다 (다른 run_arona.bat 창이나 다른 프로그램).
echo 그 창이나 프로그램을 닫은 뒤 run_arona.bat 을 다시 실행하세요.
pause
exit /b 1

:no_node
echo Node.js 가 설치되어 있지 않습니다.
echo https://nodejs.org 에서 LTS 버전을 설치한 뒤 run_arona.bat 을 다시 더블클릭하세요.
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
echo (설치가 실패했으면 다른 run_arona.bat 창을 모두 닫고 다시 실행하세요.)
pause
exit /b 1
