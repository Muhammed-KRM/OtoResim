@echo off
setlocal
cd /d "%~dp0"
echo ========================================================
echo       OtoResim Sistemi Durduruluyor...
echo ========================================================
echo.

set "NOPAUSE=0"
set "TEMIZLE=0"
for %%A in (%*) do (
    if /I "%%A"=="--no-pause" set "NOPAUSE=1"
    if /I "%%A"=="--temizle" set "TEMIZLE=1"
)

echo [1/2] YALNIZCA OtoResim pencereleri ve portlari (8010, 5175) kapatiliyor...
echo       (OtoEdit, Wbtoon, VideoOzet ve diger python/node sureclerine dokunulmaz)
taskkill /FI "WINDOWTITLE eq OtoResim-*" /F /T > nul 2>&1
powershell -NoProfile -Command "foreach($p in 8010,5175){ Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } }" > nul 2>&1

if "%TEMIZLE%"=="1" (
    echo.
    echo [UYARI] --temizle parametresi verildi.
    echo Bu islem OtoResim veritabani verilerini kalici olarak silecek ^(docker compose down -v^)!
    set /p ONAY="Devam etmek istiyor musunuz? (E/H): "
    if /I "%ONAY%"=="E" (
        echo [2/2] OtoResim Docker servisleri ve birimleri ^(volumes^) siliniyor...
        docker compose -f "%~dp0docker-compose.yml" down -v
    ) else (
        echo Islem iptal edildi, yalnizca servisler durduruluyor...
        docker compose -f "%~dp0docker-compose.yml" stop
    )
) else (
    echo [2/2] OtoResim Docker servisleri durduruluyor ^(veriler korunur^)...
    docker compose -f "%~dp0docker-compose.yml" stop
)

echo.
echo OtoResim servisleri guvenle durduruldu.
if "%NOPAUSE%"=="0" pause
endlocal
