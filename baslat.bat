@echo off
setlocal
cd /d "%~dp0"
cls
echo ========================================================
echo       OtoResim Sistemi Baslatiliyor...
echo ========================================================
echo.

set "NOPAUSE=0"
set "NOBROWSER=0"
for %%A in (%*) do (
    if /I "%%A"=="--no-pause" set "NOPAUSE=1"
    if /I "%%A"=="--no-browser" set "NOBROWSER=1"
)

set "OTORESIM_API_PORT=8010"
set "OTORESIM_UI_PORT=5175"

echo [1/5] Eski acik OtoResim pencereleri temizleniyor (Diger projelere dokunulmaz)...
taskkill /FI "WINDOWTITLE eq OtoResim-*" /F /T > nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\port-guard.ps1" -Ports "%OTORESIM_API_PORT%,%OTORESIM_UI_PORT%" -Repo "%~dp0." -FailOnForeign -DbPort 5439 -DbContainer otoresim-dev-postgres
if %errorlevel% equ 3 (
    echo.
    echo [HATA] OtoResim'in portlarindan biri baska bir uygulama tarafindan kullaniliyor.
    echo        Diger projelere dokunmamak icin baslatma DURDURULDU.
    echo        Yukaridaki uyariya bakin; o uygulamayi kapatin veya portu degistirin.
    if "%NOPAUSE%"=="0" pause
    exit /b 3
)

if not exist "%~dp0.env" (
    if exist "%~dp0.env.example" (
        echo [.env] .env bulunamadi, .env.example dosyasindan kopyalaniyor...
        copy "%~dp0.env.example" "%~dp0.env" > nul
    )
)

if not exist "%~dp0apps\api\.venv\Scripts\python.exe" (
    echo [HATA] Python sanal ortami bulunamadi: apps\api\.venv
    echo        Kurulum icin DURUM_VE_DEVIR.md dosyasindaki "Kurulum" bolumune bakin.
    if "%NOPAUSE%"=="0" pause
    exit /b 1
)

echo.
echo [2/5] Docker PostgreSQL 16 baslatiliyor (127.0.0.1:5439)...
docker compose -f "%~dp0docker-compose.yml" up -d --wait
if %errorlevel% neq 0 (
    echo [HATA] Docker servisleri baslatilamadi! Docker Desktop calisiyor mu?
    if "%NOPAUSE%"=="0" pause
    exit /b %errorlevel%
)

echo.
echo [3/5] Veritabani semasi guncelleniyor (alembic upgrade head)...
set "PYTHONPATH=apps"
".\apps\api\.venv\Scripts\alembic.exe" -c "apps\api\alembic.ini" upgrade head
if %errorlevel% neq 0 (
    echo [HATA] Veritabani gocu basarisiz oldu!
    if "%NOPAUSE%"=="0" pause
    exit /b %errorlevel%
)

if not exist "%~dp0node_modules" (
    echo.
    echo [UI] Node bagimliliklari yukleniyor ^(npm install^)...
    call npm.cmd install --no-audit --no-fund
)

echo.
echo [4/5] OtoResim servisleri baslatiliyor...
start "OtoResim-API" cmd /k "cd /d "%~dp0" && set PYTHONPATH=apps&& .\apps\api\.venv\Scripts\uvicorn.exe api.main:app --host 127.0.0.1 --port %OTORESIM_API_PORT% --reload"
start "OtoResim-UI" cmd /k "cd /d "%~dp0" && npm.cmd run dev:web"

echo.
echo [5/5] Servislerin hazir olmasi bekleniyor (en fazla 90 sn)...
powershell -NoProfile -Command "$ok=$false; for($i=0;$i -lt 90;$i++){ try{ $a=Invoke-WebRequest -UseBasicParsing http://127.0.0.1:%OTORESIM_API_PORT%/api/health -TimeoutSec 2; $b=Invoke-WebRequest -UseBasicParsing http://127.0.0.1:%OTORESIM_UI_PORT% -TimeoutSec 2; if($a.Content -match 'dbConnected' -and $b.Content -match 'OtoResim'){$ok=$true;break} }catch{}; Start-Sleep -Seconds 1 }; if($ok){exit 0}else{exit 1}"
if %errorlevel% neq 0 (
    echo [UYARI] Servisler 90 saniyede hazir olmadi. OtoResim-API / OtoResim-UI pencerelerindeki hata mesajlarina bakin.
) else (
    echo [OK] API ve Arayuz hazir.
)

echo.
echo ========================================================
echo OtoResim Sistemi Hazir!
echo Arayuz:      http://127.0.0.1:%OTORESIM_UI_PORT%
echo API Docs:    http://127.0.0.1:%OTORESIM_API_PORT%/docs
echo PostgreSQL:  127.0.0.1:5439
echo Durdurmak icin: durdur.bat
echo ========================================================

if "%NOBROWSER%"=="0" start "" "http://127.0.0.1:%OTORESIM_UI_PORT%"

if "%NOPAUSE%"=="0" (
    echo Bu pencereyi kapatabilirsiniz.
    pause
)
endlocal
