# 温故 · 局域网数据仓「开机自启」开关
#
# 用法（普通 PowerShell 窗口即可，不用管理员）：
#   powershell -ExecutionPolicy Bypass -File tools\autostart-hub.ps1            # 注册并立刻启动
#   powershell -ExecutionPolicy Bypass -File tools\autostart-hub.ps1 -Remove    # 取消开机自启并停止
#
# 注册后每次登录这台 Win10 会在后台自动开数据仓（不弹黑窗口），
# 想停掉就直接跑 -Remove。

param([switch]$Remove, [int]$Port = 8766)

$ErrorActionPreference = 'Stop'
$task = 'WenGuHub'

if ($Remove) {
  schtasks /delete /tn $task /f 2>$null | Out-Null
  $p = (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).OwningProcess
  if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
  Write-Host "已取消开机自启，并停掉端口 $Port 上的数据仓。" -ForegroundColor Yellow
  exit 0
}

$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node -ErrorAction Stop).Source
$script = Join-Path $root 'tools\wengu-hub.js'

if (-not (Test-Path -LiteralPath $script)) { throw "找不到 $script" }

# 已经有一个在跑就先收掉，避免端口占用
$p = (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).OwningProcess
if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue; Start-Sleep 1 }

$action = "`"$node`" `"$script`" $Port"
schtasks /create /tn $task /tr $action /sc onlogon /f | Out-Null
schtasks /run /tn $task | Out-Null
Start-Sleep 2

try {
  $info = Invoke-RestMethod "http://127.0.0.1:$Port/api/info" -TimeoutSec 5
  Write-Host "数据仓已在后台运行：" -ForegroundColor Green
  Write-Host "  文件   $($info.file)"
  Write-Host "  版本   rev $($info.rev) · 备份 $($info.backups) 份 · $($info.bytes) 字节"
  $lan = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -like '192.168.*' -or $_.IPAddress -like '10.*' } | Select-Object -First 1).IPAddress
  if ($lan) { Write-Host "  局域网 http://${lan}:$Port/index.html" -ForegroundColor Cyan }
  Write-Host "以后每次登录 Windows 都会自动开；取消用 -Remove。"
} catch {
  Write-Host "注册成功，但端口 $Port 没响应，稍等再试或看 data\hub.log。" -ForegroundColor Yellow
}
