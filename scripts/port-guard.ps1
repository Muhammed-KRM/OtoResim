#requires -Version 5.1
<#
  OtoResim port koruyucusu.
  - Verilen portlari dinleyen islem OtoResim klasorunden (veya onun bir alt sureci olarak)
    baslatilmissa kapatir.
  - Baska bir uygulamaya ait ise ASLA dokunmaz; sadece bildirir.
  Cikis kodu: 0 = temiz, 3 = baska uygulama portu kullaniyor (-FailOnForeign verildiyse).
#>
param(
    [Parameter(Mandatory = $true)][string]$Ports,
    [Parameter(Mandatory = $true)][string]$Repo,
    [switch]$FailOnForeign,
    [int]$DbPort = 0,
    [string]$DbContainer = ''
)

$ErrorActionPreference = 'SilentlyContinue'
$repoNorm = ([System.IO.Path]::GetFullPath($Repo)).TrimEnd('\').ToLowerInvariant()
$foreign = $false

function Test-OwnedByOtoResim([int]$ProcId) {
    # 1) Surecin kendisi: calistirilabilir dosyasi veya komut satiri OtoResim klasorunu icermeli.
    # 2) Ust surecler: SADECE calistirilabilir dosya yoluna bakilir (komut satirina degil);
    #    boylece terminal/arac komut satirinda OtoResim yolu gecmesi yanlis eslesme uretmez.
    $self = Get-CimInstance Win32_Process -Filter "ProcessId=$ProcId"
    if (-not $self) { return $false }
    $selfText = ("$($self.CommandLine) $($self.ExecutablePath)").ToLowerInvariant()
    if ($selfText.Contains($repoNorm)) { return $true }

    $cur = [int]$self.ParentProcessId
    for ($depth = 0; $depth -lt 6 -and $cur; $depth++) {
        $p = Get-CimInstance Win32_Process -Filter "ProcessId=$cur"
        if (-not $p) { break }
        $exe = "$($p.ExecutablePath)".ToLowerInvariant()
        if ($exe -and $exe.StartsWith($repoNorm + '\')) { return $true }
        $cur = [int]$p.ParentProcessId
    }
    return $false
}

function Get-Listeners([int]$Port) {
    Get-NetTCPConnection -LocalPort $Port -State Listen |
        Select-Object -ExpandProperty OwningProcess -Unique
}

foreach ($portText in ($Ports -split ',')) {
    $port = [int]$portText.Trim()
    foreach ($procId in @(Get-Listeners $port)) {
        $proc = Get-Process -Id $procId
        $name = if ($proc) { $proc.ProcessName } else { 'bilinmiyor' }
        if (Test-OwnedByOtoResim $procId) {
            & taskkill.exe /F /T /PID $procId *> $null
            Write-Host "[Temizlendi] Port ${port}: eski OtoResim sureci kapatildi ($name, PID $procId)."
        }
        else {
            $foreign = $true
            Write-Host "[UYARI] Port ${port} BASKA bir uygulama tarafindan kullaniliyor: $name (PID $procId)."
            Write-Host "        OtoResim'e ait degil, DOKUNULMADI."
        }
    }
}

if ($DbPort -gt 0) {
    $dbListeners = @(Get-Listeners $DbPort)
    if ($dbListeners.Count -gt 0) {
        $running = ''
        if ($DbContainer) {
            $running = (& docker.exe ps -q --filter "name=^/$DbContainer$" --filter "status=running") 2>$null
        }
        if (-not $running) {
            $foreign = $true
            $owner = Get-Process -Id $dbListeners[0]
            Write-Host "[UYARI] Veritabani portu ${DbPort} BASKA bir uygulama tarafindan kullaniliyor: $($owner.ProcessName) (PID $($dbListeners[0]))."
            Write-Host "        ($DbContainer calismiyor; bu port OtoResim'e ait degil.)"
        }
    }
}

Start-Sleep -Milliseconds 700

if ($foreign -and $FailOnForeign) { exit 3 }
exit 0
