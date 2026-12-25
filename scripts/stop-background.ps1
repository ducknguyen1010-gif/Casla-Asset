$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$PidFile = Join-Path $Root 'logs\backend.pid'

if (-not (Test-Path $PidFile)) {
  Write-Host "Không tìm thấy PID file ($PidFile). Backend có thể chưa chạy."
  exit 0
}

$targetPid = (Get-Content $PidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
if ($targetPid -and ($targetPid -match '^\d+$')) {
  $proc = Get-Process -Id ([int]$targetPid) -ErrorAction SilentlyContinue
  if ($proc) {
    # Kill the process tree (npm -> tsx -> node)
    & taskkill /PID $targetPid /T /F | Out-Null
    Write-Host "Đã dừng backend (PID $targetPid)."
  } else {
    Write-Host "Tiến trình PID $targetPid không còn chạy."
  }
}

Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
