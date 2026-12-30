@echo off
chcp 65001 >nul
setlocal EnableExtensions EnableDelayedExpansion
title Setup OpenCode Desktop + Duopi session
cd /d "%~dp0"

set "HERE=%~dp0"
if "%HERE:~-1%"=="\" set "HERE=%HERE:~0,-1%"
set "SETUP=%TEMP%\opencode-setup"
set "FINDER=%TEMP%\oc-find-desktop.ps1"
set "FOUND=%TEMP%\oc-found.txt"
set "DESKTOP_URL=https://opencode.ai/update/api/latest/desktop/opencode/opencode-desktop-win-x64.exe"
set "CLI_URL=https://github.com/anomalyco/opencode/releases/latest/download/opencode-windows-x64.zip"
set "SESSION_FILE=%HERE%\duopi-session.json"

echo ==========================================================
echo  OpenCode Desktop + импорт сессии Duopi
echo  Папка: %HERE%
echo ==========================================================
echo.

if not exist "%SESSION_FILE%" (
  echo [ОШИБКА] Не найден файл сессии:
  echo          %SESSION_FILE%
  goto :fail
)

echo [1/4] Проверка OpenCode Desktop...
call :write_finder
call :find_desktop
if defined DESKTOP_EXE (
  echo        Уже установлен: !DESKTOP_EXE!
  goto :cli
)

echo        Скачивание установщика (около 166 МБ)...
if not exist "%SETUP%" mkdir "%SETUP%"
call :download "%DESKTOP_URL%" "%SETUP%\opencode-desktop.exe"
if errorlevel 1 (
  echo [ОШИБКА] Не удалось скачать установщик Desktop.
  echo          Проверьте интернет и запустите файл снова.
  goto :fail
)

echo        Тихая установка: opencode-desktop.exe /S
start "" /wait "%SETUP%\opencode-desktop.exe" /S

echo        Ожидание установки (до 2 минут)...
set /a TRY=0
:wait_desktop
set /a TRY+=1
call :find_desktop
if defined DESKTOP_EXE goto :desktop_ok
if !TRY! GEQ 40 (
  echo [ОШИБКА] Тихая установка не дала результата.
  echo          Запускаю установщик вручную: нажмите Install,
  echo          дождитесь окончания и запустите этот файл снова.
  start "" "%SETUP%\opencode-desktop.exe"
  goto :fail
)
timeout /t 3 /nobreak >nul
goto :wait_desktop

:desktop_ok
echo        Готово: !DESKTOP_EXE!

:cli
echo.
echo [2/4] Проверка opencode CLI...
set "OC="
if exist "%HERE%\opencode.exe" set "OC=%HERE%\opencode.exe"
if not defined OC (
  where opencode.exe >nul 2>nul
  if not errorlevel 1 set "OC=opencode.exe"
)
if not defined OC (
  echo        Скачивание opencode CLI (около 131 МБ)...
  call :download "%CLI_URL%" "%SETUP%\opencode-cli.zip"
  if errorlevel 1 (
    echo [ОШИБКА] Не удалось скачать opencode CLI.
    goto :fail
  )
  echo        Распаковка opencode.exe рядом со скриптом...
  powershell -NoProfile -Command "Expand-Archive -Force -Path '%SETUP%\opencode-cli.zip' -DestinationPath '%HERE%'"
  if not exist "%HERE%\opencode.exe" (
    echo [ОШИБКА] opencode.exe не появился после распаковки.
    goto :fail
  )
  set "OC=%HERE%\opencode.exe"
)
echo        CLI: !OC!

echo.
echo [3/4] Импорт сессии Duopi...
echo        Файл: %SESSION_FILE%
echo        Папка проекта: %HERE%
"%OC%" --standalone session import "%SESSION_FILE%" --directory "%HERE%"
if errorlevel 1 (
  echo        Повтор без --standalone...
  "%OC%" session import "%SESSION_FILE%" --directory "%HERE%"
)
if errorlevel 1 (
  echo [ОШИБКА] Импорт не прошёл. Когда OpenCode запущен, выполните
  echo          из папки %HERE% команду:
  echo          opencode.exe session import duopi-session.json --directory "%HERE%"
  goto :fail
)

echo.
echo [4/4] Запуск OpenCode Desktop...
if exist "!DESKTOP_EXE!" (
  start "" "!DESKTOP_EXE!" "%HERE%"
) else (
  echo        Приложение уже установлено - откройте его из меню "Пуск"
  echo        и выберите папку %HERE%
)

echo.
echo ==========================================================
echo  Готово! Сессия "Плеер музыки Duopi на Electron" импортирована.
echo.
echo  Если приложение не открылось само - запустите OpenCode Desktop
echo  и откройте папку:
echo    %HERE%
echo  Сессия появится в списке сессий этой папки.
echo ==========================================================
pause
exit /b 0

:fail
echo.
echo Установка или импорт завершились с ошибкой. Сообщения выше.
pause
exit /b 1

REM ========== подпрограммы ==========

:download
set "DL_URL=%~1"
set "DL_OUT=%~2"
where curl.exe >nul 2>nul
if not errorlevel 1 (
  curl.exe -L --retry 3 --connect-timeout 20 -o "%DL_OUT%" "%DL_URL%"
  if errorlevel 1 exit /b 1
) else (
  powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri '%DL_URL%' -OutFile '%DL_OUT%'"
  if errorlevel 1 exit /b 1
)
if not exist "%DL_OUT%" exit /b 1
for %%A in ("%DL_OUT%") do if %%~zA LSS 1000000 exit /b 1
exit /b 0

:write_finder
> "%FINDER%" echo $ErrorActionPreference = 'SilentlyContinue'
>> "%FINDER%" echo $paths = @(
>> "%FINDER%" echo   "$env:LOCALAPPDATA\Programs\opencode\opencode.exe"
>> "%FINDER%" echo   "$env:LOCALAPPDATA\Programs\OpenCode\opencode.exe"
>> "%FINDER%" echo   "$env:LOCALAPPDATA\Anomaly\OpenCode\opencode.exe"
>> "%FINDER%" echo   "$env:ProgramFiles\OpenCode\opencode.exe"
>> "%FINDER%" echo   "${env:ProgramFiles(x86)}\OpenCode\opencode.exe"
>> "%FINDER%" echo )
>> "%FINDER%" echo foreach ($p in $paths) { if (Test-Path $p) { Write-Output $p; exit 0 } }
>> "%FINDER%" echo $sm = [Environment]::GetFolderPath('Programs')
>> "%FINDER%" echo foreach ($l in (Get-ChildItem -Path $sm -Filter '*.lnk' -Recurse)) {
>> "%FINDER%" echo   if ($l.Name -like '*opencode*') {
>> "%FINDER%" echo     $sh = (New-Object -ComObject WScript.Shell).CreateShortcut($l.FullName)
>> "%FINDER%" echo     if ($sh.TargetPath -and (Test-Path $sh.TargetPath)) { Write-Output $sh.TargetPath; exit 0 }
>> "%FINDER%" echo   }
>> "%FINDER%" echo }
>> "%FINDER%" echo $keys = @(
>> "%FINDER%" echo   'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
>> "%FINDER%" echo   'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*'
>> "%FINDER%" echo   'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
>> "%FINDER%" echo )
>> "%FINDER%" echo foreach ($k in $keys) {
>> "%FINDER%" echo   foreach ($a in (Get-ItemProperty $k)) {
>> "%FINDER%" echo     if ($a.DisplayName -like '*OpenCode*') {
>> "%FINDER%" echo       if ($a.InstallLocation) { $c = Join-Path $a.InstallLocation 'opencode.exe'; if (Test-Path $c) { Write-Output $c; exit 0 } }
>> "%FINDER%" echo       if ($a.DisplayIcon) { $c = ($a.DisplayIcon -split ',')[0]; if (Test-Path $c) { Write-Output $c; exit 0 } }
>> "%FINDER%" echo       Write-Output 'INSTALLED'
>> "%FINDER%" echo       exit 0
>> "%FINDER%" echo     }
>> "%FINDER%" echo   }
>> "%FINDER%" echo }
>> "%FINDER%" echo $roots = @("$env:LOCALAPPDATA\Programs", "$env:ProgramFiles", "${env:ProgramFiles(x86)}")
>> "%FINDER%" echo foreach ($r in $roots) {
>> "%FINDER%" echo   foreach ($h in (Get-ChildItem -Path $r -Filter 'opencode*.exe' -Recurse)) {
>> "%FINDER%" echo     Write-Output $h.FullName
>> "%FINDER%" echo     exit 0
>> "%FINDER%" echo   }
>> "%FINDER%" echo }
>> "%FINDER%" echo exit 1
exit /b 0

:find_desktop
set "DESKTOP_EXE="
if not exist "%FINDER%" call :write_finder
powershell -NoProfile -ExecutionPolicy Bypass -File "%FINDER%" > "%FOUND%" 2>nul
if errorlevel 1 exit /b 0
for /f "usebackq delims=" %%A in ("%FOUND%") do set "DESKTOP_EXE=%%A"
exit /b 0
