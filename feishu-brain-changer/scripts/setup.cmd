@echo off
setlocal EnableExtensions DisableDelayedExpansion
if /i not "%~1"=="--local" set "HONGTUN_SKILL_HOST=codex"
set "NODE_OPTIONS="
set "NODE_PATH="
set "runtime="
for %%N in (node.exe) do set "runtime=%%~$PATH:N"
if not defined runtime goto portable
"%runtime%" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)" >nul 2>&1
if not errorlevel 1 goto launch
:portable
set "cpu="
if /i "%PROCESSOR_ARCHITECTURE%"=="AMD64" set "cpu=x64"
if /i "%PROCESSOR_ARCHITEW6432%"=="AMD64" set "cpu=x64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "cpu=arm64"
if /i "%PROCESSOR_ARCHITEW6432%"=="ARM64" set "cpu=arm64"
if not defined cpu exit /b 2
if not defined LOCALAPPDATA exit /b 2
set "sha=48d1892809ac34d21aed7b21b3fbf6d6a4273b34a6637215e02f2d8fcefcb38e"
if "%cpu%"=="arm64" set "sha=d195496fd982b3eb399836039a4e94a110c887aa500d33ac3e4c0a4f347de096"
set "cache=%LOCALAPPDATA%\Hongtun\runtime\v24.24.0-%cpu%"
if not exist "%cache%\" mkdir "%cache%" || exit /b 3
set "runtime=%cache%\node.exe"
if exist "%runtime%" goto verify
set "download=%cache%\node-%RANDOM%-%RANDOM%.part"
echo Preparing Node.js 24.24.0 for the current user...
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest -UseBasicParsing -Uri ('https://nodejs.org/dist/v24.24.0/win-'+$env:cpu+'/node.exe') -TimeoutSec 100 -OutFile $env:download" || "%SystemRoot%\System32\curl.exe" --fail --silent --show-error --max-time 120 -o "%download%" "https://nodejs.org/dist/v24.24.0/win-%cpu%/node.exe" || exit /b 4
"%SystemRoot%\System32\certutil.exe" -hashfile "%download%" SHA256 | "%SystemRoot%\System32\findstr.exe" /i /x "%sha%" >nul || exit /b 5
move /y "%download%" "%runtime%" >nul || exit /b 3
:verify
"%SystemRoot%\System32\certutil.exe" -hashfile "%runtime%" SHA256 | "%SystemRoot%\System32\findstr.exe" /i /x "%sha%" >nul || exit /b 5
:launch
if /i "%~1"=="--local" goto localuse
"%runtime%" "%~dp0install.mjs"
exit /b %errorlevel%
:localuse
"%runtime%" "%~dp0client.mjs" first-use
exit /b %errorlevel%
