# 温故 · 局域网数据仓「开机自启」开关
#
# 用法（普通 PowerShell 窗口即可，不用管理员）：
#   powershell -ExecutionPolicy Bypass -File tools\autostart-hub.ps1            # 注册并立刻启动
#   powershell -ExecutionPolicy Bypass -File tools\autostart-hub.ps1 -Remove    # 取消开机自启并停止
#
# 注册后每次登录这台 Win10 会在后台自动开数据仓（不弹黑窗口），
# 想停掉就直接跑 -Remove。

param([switch]$Remove, [int]$Port = 8766, [ValidateSet('node', 'python')][string]$Backend = 'node')

$ErrorActionPreference = 'Stop'
$task = 'WenGuHub'

# 找系统里真正的 node.exe（不要用豆包沙箱里的那个，换台机器就失效了）
function Find-Node {
  $cands = New-Object System.Collections.ArrayList
  $reg = (Get-ItemProperty 'HKLM:\SOFTWARE\Node.js' -ErrorAction SilentlyContinue).InstallPath
  if ($reg) { [void]$cands.Add((Join-Path $reg 'node.exe')) }
  [void]$cands.Add('D:\Programs\nodejs\node.exe')
  [void]$cands.Add('C:\Program Files\nodejs\node.exe')
  $which = @(where.exe node 2>$null)
  foreach ($w in $which) { if ($w -and $w -notmatch 'sandbox_runtime') { [void]$cands.Add($w) } }
  foreach ($c in $cands) { if ($c -and (Test-Path -LiteralPath $c)) { return $c } }
  throw '找不到 node.exe，请先装 Node.js（https://nodejs.org）'
}

# 同理找系统的 python.exe（商店那个占位符不算）
function Find-Python {
  $cands = New-Object System.Collections.ArrayList
  foreach ($s in @('D:\Programs\python3.15.2\python.exe', 'C:\Program Files\Python313\python.exe')) { [void]$cands.Add($s) }
  $regRoot = Get-ChildItem 'HKLM:\SOFTWARE\Python\PythonCore' -ErrorAction SilentlyContinue
  foreach ($r in $regRoot) {
    $ip = (Get-ItemProperty (Join-Path $r.PSPath 'InstallPath') -ErrorAction SilentlyContinue).'(default)'
    if ($ip) { [void]$cands.Add((Join-Path $ip 'python.exe')) }
  }
  $which = @(where.exe python 2>$null)
  foreach ($w in $which) { if ($w -and $w -notmatch 'sandbox_runtime|WindowsApps') { [void]$cands.Add($w) } }
  foreach ($c in $cands) { if ($c -and (Test-Path -LiteralPath $c)) { return $c } }
  throw '找不到 python.exe，请先装 Python 3（https://www.python.org）'
}

if ($Remove) {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  $p = (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).OwningProcess
  if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue }
  Write-Host "已取消开机自启，并停掉端口 $Port 上的数据仓。" -ForegroundColor Yellow
  exit 0
}

$root = Split-Path -Parent $PSScriptRoot
if ($Backend -eq 'python') {
  $exe = Find-Python
  $script = Join-Path $root 'tools\wengu-hub.py'
} else {
  $exe = Find-Node
  $script = Join-Path $root 'tools\wengu-hub.js'
}
if (-not (Test-Path -LiteralPath $script)) { throw "找不到 $script" }

# 已经有一个在跑就先收掉，避免端口占用
$p = (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).OwningProcess
if ($p) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue; Start-Sleep 1 }

$action = New-ScheduledTaskAction -Execute $exe -Argument ('"' + $script + '" ' + $Port)
$trigger = New-ScheduledTaskTrigger -AtLogOn -User ("$env:USERDOMAIN\$env:USERNAME")
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Description '温故 WenGu 局域网数据仓（关掉它就回到各设备各存各的）' -Force | Out-Null
Start-ScheduledTask -TaskName $task
Start-Sleep 3

try {
  $info = Invoke-RestMethod "http://127.0.0.1:$Port/api/info" -TimeoutSec 5
  Write-Host "数据仓已在后台运行：" -ForegroundColor Green
  Write-Host "  后端   $Backend · $exe"
  Write-Host "  文件   $($info.file)"
  Write-Host "  版本   rev $($info.rev) · 备份 $($info.backups) 份 · $($info.bytes) 字节"
  $lan = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -like '192.168.*' -or $_.IPAddress -like '10.*' } | Select-Object -First 1).IPAddress
  if ($lan) { Write-Host "  局域网 http://${lan}:$Port/index.html" -ForegroundColor Cyan }
  Write-Host "以后每次登录 Windows 都会自动开；取消用 -Remove。"
} catch {
  Write-Host "注册成功，但端口 $Port 没响应：稍等几秒再试，或双击 tools\start-hub.bat 看窗口里的报错。" -ForegroundColor Yellow
}
