$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $Root 'backend'
$EnvFile = Join-Path $BackendDir '.env'
$LogsDir = Join-Path $Root 'logs'
$PidFile = Join-Path $LogsDir 'backend.pid'
$OutLog = Join-Path $LogsDir 'backend.log'
$ErrLog = Join-Path $LogsDir 'backend.err.log'

if (-not (Test-Path $EnvFile)) {
  Write-Error "Chưa có file $EnvFile. Hãy copy backend\.env.example thành backend\.env và điền SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY."
  exit 1
}

if (-not (Test-Path $LogsDir)) {
  New-Item -ItemType Directory -Path $LogsDir -Force | Out-Null
}

# Stop existing process if still running
if (Test-Path $PidFile) {
  $oldPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
  if ($oldPid -and (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
    Write-Host "Backend đang chạy rồi (PID $oldPid). Chạy stop-background.ps1 trước nếu muốn khởi động lại."
    exit 0
  }
  Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}

# Resolve port from backend/.env (default 8787)
$Port = 8787
$portLine = Get-Content $EnvFile | Where-Object { $_ -match '^PORT=(\d+)' } | Select-Object -First 1
if ($portLine -match '^PORT=(\d+)') {
  $Port = [int]$Matches[1]
}

$npmCmd = (Get-Command npm.cmd -ErrorAction Stop).Source
$proc = Start-Process -FilePath $npmCmd `
  -ArgumentList 'run', 'start' `
  -WorkingDirectory $BackendDir `
  -WindowStyle Hidden `
  -RedirectStandardOutput $OutLog `
  -RedirectStandardError $ErrLog `
  -PassThru

Set-Content -Path $PidFile -Value $proc.Id -Encoding ascii

$HealthUrl = "http://127.0.0.1:$Port/health"
$Ready = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Milliseconds 500
  if ($proc.HasExited) {
    break
  }
  try {
    $res = Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 2
    if ($res.ok -eq $true) {
      $Ready = $true
      break
    }
  } catch {
    # Wait for server boot
  }
}

if (-not $Ready) {
  Write-Host "Không khởi động được backend. Xem log lỗi tại: $ErrLog"
  if (Test-Path $ErrLog) {
    Get-Content $ErrLog -Tail 30
  }
  exit 1
}

Write-Host "Backend đã chạy nền thành công (PID $($proc.Id))."
Write-Host "  Local : http://127.0.0.1:$Port/health"
Write-Host "  Web   : http://127.0.0.1:$Port/web/"
Write-Host "  Log   : $OutLog"

$ips = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.PrefixOrigin -ne 'WellKnown' } |
  Select-Object -ExpandProperty IPAddress -Unique
foreach ($ip in $ips) {
  Write-Host "  LAN   : http://$($ip):$Port"
}
