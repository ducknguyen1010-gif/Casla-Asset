param(
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'

$TaskName = 'CaslaAssetLocalBackend'
$StartScript = Join-Path $PSScriptRoot 'start-background.ps1'

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "Đã gỡ tác vụ tự khởi động '$TaskName'."
  exit 0
}

$action = New-ScheduledTaskAction `
  -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$StartScript`""
$trigger = New-ScheduledTaskTrigger -AtLogOn
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "Đã đăng ký tự chạy nền backend khi đăng nhập Windows (Task: '$TaskName')."
Write-Host "Để gỡ: powershell -File `"$PSScriptRoot\install-startup.ps1`" -Uninstall"
