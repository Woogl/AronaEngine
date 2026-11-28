# 로컬 플레이 런처 창 (play.bat 이 띄운다): 개발 서버(npm run dev)를 숨겨서 켜고, 게임 카드를 누르면 그 게임을 연다. 창을 닫으면 서버도 끈다.
# Windows PowerShell 5.1 이 한글을 읽도록 이 파일은 UTF-8 BOM 으로 저장한다.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$ProgressPreference = "SilentlyContinue" # 5.1 의 Invoke-WebRequest 진행 표시가 느리다

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$base = "http://localhost:8000"
$probe = "http://127.0.0.1:8000/" # PowerShell 5.1 은 localhost 를 IPv6 부터 시도해 느리다
$log = Join-Path $root "dist\dev-server.log"

function Test-Server {
  try { $null = Invoke-WebRequest $probe -UseBasicParsing -TimeoutSec 1; return $true } catch { return $false }
}

# 게임 목록: games/<id>/main.ts 가 있는 폴더의 game.json 제목·설명
try {
  $games = foreach ($dir in Get-ChildItem (Join-Path $root "games") -Directory) {
    if (-not (Test-Path (Join-Path $dir.FullName "main.ts"))) { continue }
    $def = Get-Content (Join-Path $dir.FullName "game.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    [pscustomobject]@{ Id = $dir.Name; Title = $def.title; Description = $def.description }
  }
} catch {
  [System.Windows.Forms.MessageBox]::Show("게임 목록을 읽지 못했어요.`n$($_.Exception.Message)", "RuonEngine 런처") | Out-Null
  exit 1
}

# 서버: 이미 떠 있으면(다른 런처) 그것을 쓰고, 아니면 숨겨서 켠다
$server = $null
if (-not (Test-Server)) {
  New-Item -ItemType Directory -Force (Join-Path $root "dist") | Out-Null
  $server = Start-Process cmd.exe -ArgumentList "/c", "npm run dev > `"$log`" 2>&1" -WindowStyle Hidden -PassThru
}

# 게임 창: Edge 가 있으면 주소창 없는 앱 창으로, 없으면 기본 브라우저로
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
function Open-Game([string]$url) {
  if ($edge) { Start-Process $edge -ArgumentList "--app=$url" } else { Start-Process $url }
}

$bg = [System.Drawing.ColorTranslator]::FromHtml("#020617")
$card = [System.Drawing.ColorTranslator]::FromHtml("#0f172a")
$fg = [System.Drawing.ColorTranslator]::FromHtml("#e2e8f0")
$muted = [System.Drawing.ColorTranslator]::FromHtml("#94a3b8")
$accent = [System.Drawing.ColorTranslator]::FromHtml("#38bdf8")
$font = "Malgun Gothic"

$form = New-Object System.Windows.Forms.Form
$form.Text = "RuonEngine 런처"
$form.ClientSize = New-Object System.Drawing.Size(800, 700)
$form.MinimumSize = New-Object System.Drawing.Size(420, 400)
$form.StartPosition = "CenterScreen"
$form.BackColor = $bg
$form.ForeColor = $fg
$form.Font = New-Object System.Drawing.Font($font, 10)

$header = New-Object System.Windows.Forms.Panel
$header.Dock = "Top"; $header.Height = 78
$title = New-Object System.Windows.Forms.Label
$title.Text = "RuonEngine Games"; $title.Font = New-Object System.Drawing.Font($font, 16, [System.Drawing.FontStyle]::Bold)
$title.AutoSize = $true; $title.Location = New-Object System.Drawing.Point(20, 8)
$status = New-Object System.Windows.Forms.Label
$status.Text = "서버를 켜는 중..."; $status.ForeColor = $muted; $status.AutoSize = $true
$status.Location = New-Object System.Drawing.Point(22, 48)
$header.Controls.AddRange(@($title, $status))

$list = New-Object System.Windows.Forms.FlowLayoutPanel
$list.Dock = "Fill"; $list.AutoScroll = $true; $list.Padding = New-Object System.Windows.Forms.Padding(12, 0, 12, 12)

$cards = @()
foreach ($g in $games) {
  $p = New-Object System.Windows.Forms.Panel
  $p.Size = New-Object System.Drawing.Size(350, 330); $p.Margin = New-Object System.Windows.Forms.Padding(8)
  $p.BackColor = $card; $p.Cursor = "Hand"; $p.Tag = $g.Id; $p.Enabled = $false

  $pic = New-Object System.Windows.Forms.PictureBox
  $pic.Location = New-Object System.Drawing.Point(12, 12); $pic.Size = New-Object System.Drawing.Size(326, 204)
  $pic.SizeMode = "Zoom"; $pic.BackColor = [System.Drawing.Color]::Black
  $thumb = Join-Path $root "dist\thumbs\$($g.Id).png"
  if (Test-Path $thumb) { $pic.Image = [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream(, [System.IO.File]::ReadAllBytes($thumb)))) }

  $name = New-Object System.Windows.Forms.Label
  $name.Text = $g.Title; $name.ForeColor = $accent; $name.Font = New-Object System.Drawing.Font($font, 13, [System.Drawing.FontStyle]::Bold)
  $name.Location = New-Object System.Drawing.Point(12, 222); $name.Size = New-Object System.Drawing.Size(326, 28)

  $desc = New-Object System.Windows.Forms.Label
  $desc.Text = $g.Description; $desc.ForeColor = $muted; $desc.Font = New-Object System.Drawing.Font($font, 9)
  $desc.Location = New-Object System.Drawing.Point(12, 252); $desc.Size = New-Object System.Drawing.Size(326, 70)

  $p.Controls.AddRange(@($pic, $name, $desc))
  $open = { Open-Game "$base/$($this.Tag).html" }
  foreach ($c in @($p, $pic, $name, $desc)) { $c.Tag = $g.Id; $c.Add_Click($open) }
  $list.Controls.Add($p)
  $cards += $p
}

$footer = New-Object System.Windows.Forms.LinkLabel
$footer.Text = "브라우저로 게임 목록 열기"; $footer.Dock = "Bottom"; $footer.Height = 30
$footer.TextAlign = "MiddleCenter"; $footer.LinkColor = $accent; $footer.Enabled = $false
$footer.Add_LinkClicked({ Start-Process "$base/" })

$form.Controls.Add($list)
$form.Controls.Add($footer)
$form.Controls.Add($header)

# 서버가 응답하면 카드를 켠다. 서버가 먼저 꺼지면 로그 위치를 알린다
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 700
$timer.Add_Tick({
  if (Test-Server) {
    $timer.Stop()
    $status.Text = if ($server) { "준비됐어요. 게임을 눌러 실행하세요. 이 창을 닫으면 서버도 꺼져요." } else { "준비됐어요. 이미 켜져 있던 서버를 써요 (이 창을 닫아도 그 서버는 계속 돌아요)." }
    foreach ($c in $cards) { $c.Enabled = $true }
    $footer.Enabled = $true
  } elseif ($server -and $server.HasExited) {
    $timer.Stop()
    $status.Text = "서버를 켜지 못했어요. 로그: dist\dev-server.log"
    $status.ForeColor = [System.Drawing.Color]::Salmon
    [System.Windows.Forms.MessageBox]::Show("개발 서버를 켜지 못했어요.`n로그 파일: $log`n(8000 포트를 다른 프로그램이 쓰고 있으면 그 프로그램을 끄고 다시 실행하세요.)", "RuonEngine 런처") | Out-Null
  }
})
$timer.Start()

$form.Add_FormClosed({
  $timer.Stop()
  if ($server -and -not $server.HasExited) { & taskkill.exe /PID $server.Id /T /F | Out-Null }
})
[System.Windows.Forms.Application]::Run($form)
