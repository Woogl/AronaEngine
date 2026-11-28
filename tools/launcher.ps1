# 로컬 플레이 런처 (play.bat 이 띄운다): 최대화 창에 게임 카드를 보여 주고, 누르면 그 게임을 연다. 개발 서버(npm run dev)는 숨겨서 켜고 런처를 닫으면 끈다.
# Windows PowerShell 5.1 이 한글을 읽도록 이 파일은 UTF-8 BOM 으로 저장한다.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Ruon -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[Ruon.Dpi]::SetProcessDPIAware() | Out-Null # 고해상도 화면에서 흐리지 않게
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

# 게임 창: Edge 가 있으면 주소창 없는 앱 창을 최대화해서, 없으면 기본 브라우저로
$edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
function Open-Game([string]$url) {
  if ($edge) { Start-Process $edge -ArgumentList "--app=$url", "--start-maximized" } else { Start-Process $url }
}

# ── 모양 ──────────────────────────────────────────────
$C = @{
  Bg = "#020617"; Card = "#0f172a"; CardHover = "#13203a"; Border = "#1e293b"; Accent = "#38bdf8"; Accent2 = "#a78bfa"
  Text = "#e2e8f0"; Muted = "#94a3b8"; Dim = "#64748b"; Danger = "#f87171"
}
foreach ($k in @($C.Keys)) { $C[$k] = [System.Drawing.ColorTranslator]::FromHtml($C[$k]) }
$font = "Malgun Gothic"
$dpi = [System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero).DpiX / 96
function Px([double]$v) { [int]($v * $dpi) }
function Set-DoubleBuffered($control) {
  [System.Windows.Forms.Control].GetProperty("DoubleBuffered", [System.Reflection.BindingFlags]"NonPublic,Instance").SetValue($control, $true)
}
function New-RoundRect([System.Drawing.RectangleF]$r, [float]$radius) {
  $d = $radius * 2; $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc($r.X, $r.Y, $d, $d, 180, 90); $path.AddArc($r.Right - $d, $r.Y, $d, $d, 270, 90)
  $path.AddArc($r.Right - $d, $r.Bottom - $d, $d, $d, 0, 90); $path.AddArc($r.X, $r.Bottom - $d, $d, $d, 90, 90)
  $path.CloseFigure(); return $path
}
$fTitle = New-Object System.Drawing.Font($font, 30, [System.Drawing.FontStyle]::Bold)
$fSub = New-Object System.Drawing.Font($font, 11)
$fCardTitle = New-Object System.Drawing.Font($font, 15, [System.Drawing.FontStyle]::Bold)
$fCardDesc = New-Object System.Drawing.Font($font, 10)
$fButton = New-Object System.Drawing.Font($font, 10, [System.Drawing.FontStyle]::Bold)
$gap = Px 32 # 카드 크기는 화면에 맞춰 정한다 (격자 Resize)
$script:ready = $false
$script:statusText = "서버를 켜는 중..."
$script:statusColor = $C.Muted

$form = New-Object System.Windows.Forms.Form
$form.Text = "RuonEngine 런처"
$form.WindowState = "Maximized"; $form.StartPosition = "CenterScreen"
$form.MinimumSize = New-Object System.Drawing.Size((Px 480), (Px 420))
$form.BackColor = $C.Bg; $form.ForeColor = $C.Text; $form.KeyPreview = $true
$form.Add_KeyDown({ if ($_.KeyCode -eq "Escape") { $form.Close() } })
Set-DoubleBuffered $form

# 머리: 제목 + 상태
$header = New-Object System.Windows.Forms.Panel
$header.Dock = "Top"; $header.Height = Px 150; $header.BackColor = $C.Bg
Set-DoubleBuffered $header
$header.Add_Paint({
  param($s, $e)
  $g = $e.Graphics; $g.SmoothingMode = "AntiAlias"; $g.TextRenderingHint = "ClearTypeGridFit"
  $glow = New-Object System.Drawing.Drawing2D.LinearGradientBrush((New-Object System.Drawing.Point(0, 0)), (New-Object System.Drawing.Point(0, ($s.Height + 1))), [System.Drawing.Color]::FromArgb(40, $C.Accent2), [System.Drawing.Color]::FromArgb(0, $C.Accent2))
  $g.FillRectangle($glow, 0, 0, $s.Width, $s.Height)
  $size = $g.MeasureString("RuonEngine", $fTitle)
  $x = [float](($s.Width - $size.Width) / 2); $y = [float](Px 34)
  $textBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush((New-Object System.Drawing.RectangleF($x, $y, $size.Width, $size.Height)), $C.Accent, $C.Accent2, [System.Drawing.Drawing2D.LinearGradientMode]::Horizontal)
  $g.DrawString("RuonEngine", $fTitle, $textBrush, $x, $y)
  $sub = $script:statusText; $subSize = $g.MeasureString($sub, $fSub)
  $subBrush = New-Object System.Drawing.SolidBrush($script:statusColor)
  $g.DrawString($sub, $fSub, $subBrush, [float](($s.Width - $subSize.Width) / 2), [float]($y + $size.Height + (Px 6)))
})
$header.Add_Resize({ $header.Invalidate() })

# 카드 격자: 화면 크기에 맞춰 카드 크기를 정하고 가로·세로 가운데에 둔다
$list = New-Object System.Windows.Forms.FlowLayoutPanel
$list.Dock = "Fill"; $list.AutoScroll = $true; $list.BackColor = $C.Bg
Set-DoubleBuffered $list
$list.Add_Resize({
  if ($cards.Count -eq 0) { return }
  $usable = $list.ClientSize.Width - [System.Windows.Forms.SystemInformation]::VerticalScrollBarWidth
  $cols = [Math]::Max(1, [Math]::Min($cards.Count, [Math]::Floor($usable / ((Px 340) + $gap))))
  $w = [int][Math]::Min((Px 480), [Math]::Floor($usable * 0.92 / $cols) - $gap)
  $h = [int]($w * 0.9)
  $list.SuspendLayout()
  foreach ($c in $cards) { $c.Size = New-Object System.Drawing.Size($w, $h) }
  $rows = [Math]::Ceiling($cards.Count / $cols)
  $side = [Math]::Max(0, [int](($usable - $cols * ($w + $gap)) / 2))
  $top = [Math]::Max((Px 8), [int](($list.ClientSize.Height - $rows * ($h + $gap)) / 2 - (Px 40)))
  $list.Padding = New-Object System.Windows.Forms.Padding($side, $top, 0, (Px 40))
  $list.ResumeLayout()
})

$cards = @()
foreach ($g in $games) {
  $thumb = Join-Path $root "dist\thumbs\$($g.Id).png"
  $img = if (Test-Path $thumb) { [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream(, [System.IO.File]::ReadAllBytes($thumb)))) } else { $null }
  $p = New-Object System.Windows.Forms.Panel
  $p.Margin = New-Object System.Windows.Forms.Padding([int]($gap / 2))
  $p.BackColor = $C.Bg; $p.Cursor = "Hand"
  $p.Tag = @{ Id = $g.Id; Title = $g.Title; Desc = $g.Description; Image = $img; Hover = $false }
  Set-DoubleBuffered $p
  $p.Add_Paint({
    param($s, $e)
    $t = $s.Tag; $gr = $e.Graphics; $gr.SmoothingMode = "AntiAlias"; $gr.InterpolationMode = "HighQualityBicubic"
    $hover = $t.Hover -and $script:ready
    $box = New-Object System.Drawing.RectangleF(1, 1, ($s.Width - 3), ($s.Height - 3))
    $path = New-RoundRect $box (Px 18)
    $gr.FillPath((New-Object System.Drawing.SolidBrush($(if ($hover) { $C.CardHover } else { $C.Card }))), $path)
    $gr.DrawPath((New-Object System.Drawing.Pen($(if ($hover) { $C.Accent } else { $C.Border }), $(if ($hover) { Px 2 } else { 1 }))), $path)
    # 썸네일: 둥근 칸 안에 비율 유지
    $pad = Px 14
    $tr = New-Object System.Drawing.RectangleF($pad, $pad, ($s.Width - 2 * $pad), (($s.Width - 2 * $pad) * 0.6))
    $clip = New-RoundRect $tr (Px 12)
    $gr.FillPath([System.Drawing.Brushes]::Black, $clip)
    if ($t.Image) {
      $gr.SetClip($clip)
      $k = [Math]::Min($tr.Width / $t.Image.Width, $tr.Height / $t.Image.Height)
      $w = $t.Image.Width * $k; $h = $t.Image.Height * $k
      $gr.DrawImage($t.Image, [float]($tr.X + ($tr.Width - $w) / 2), [float]($tr.Y + ($tr.Height - $h) / 2), [float]$w, [float]$h)
      $gr.ResetClip()
    }
    # 제목·설명
    $tx = [int]$pad + (Px 4); $tw = $s.Width - 2 * $tx
    $ty = [int]($tr.Bottom + (Px 14))
    [System.Windows.Forms.TextRenderer]::DrawText($gr, $t.Title, $fCardTitle, (New-Object System.Drawing.Rectangle($tx, $ty, $tw, (Px 34))), $(if ($hover) { $C.Accent } else { $C.Text }), [System.Windows.Forms.TextFormatFlags]"Left,EndEllipsis")
    [System.Windows.Forms.TextRenderer]::DrawText($gr, $t.Desc, $fCardDesc, (New-Object System.Drawing.Rectangle($tx, ($ty + (Px 38)), $tw, ($s.Height - $ty - (Px 38) - (Px 16)))), $C.Muted, [System.Windows.Forms.TextFormatFlags]"Left,WordBreak,EndEllipsis")
    # 마우스를 올리면 썸네일 위에 플레이 버튼
    if ($hover) {
      $bw = Px 128; $bh = Px 46
      $br = New-Object System.Drawing.RectangleF(($tr.X + ($tr.Width - $bw) / 2), ($tr.Y + ($tr.Height - $bh) / 2), $bw, $bh)
      $pill = New-RoundRect $br ($bh / 2)
      $gr.FillPath((New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(235, $C.Accent))), $pill)
      [System.Windows.Forms.TextRenderer]::DrawText($gr, ([string][char]0x25B6 + "  플레이"), $fButton, [System.Drawing.Rectangle]::Round($br), $C.Bg, [System.Windows.Forms.TextFormatFlags]"HorizontalCenter,VerticalCenter")
    }
  })
  $p.Add_MouseEnter({ $this.Tag.Hover = $true; $this.Invalidate() })
  $p.Add_MouseLeave({ $this.Tag.Hover = $false; $this.Invalidate() })
  $p.Add_Click({ if ($script:ready) { Open-Game "$base/$($this.Tag.Id).html" } })
  $list.Controls.Add($p)
  $cards += $p
}

$footer = New-Object System.Windows.Forms.LinkLabel
$footer.Text = "브라우저로 게임 목록 열기   ·   Esc 로 닫기"; $footer.Dock = "Bottom"; $footer.Height = Px 44
$footer.TextAlign = "MiddleCenter"; $footer.LinkColor = $C.Dim; $footer.ActiveLinkColor = $C.Accent; $footer.ForeColor = $C.Dim
$footer.LinkArea = New-Object System.Windows.Forms.LinkArea(0, 13); $footer.LinkBehavior = "HoverUnderline"; $footer.Font = $fSub
$footer.Add_LinkClicked({ if ($script:ready) { Start-Process "$base/" } })

$form.Controls.Add($list)
$form.Controls.Add($footer)
$form.Controls.Add($header)

function Set-Status([string]$text, $color) {
  $script:statusText = $text; $script:statusColor = $color; $header.Invalidate()
}

# 서버가 응답하면 카드를 켠다. 서버가 먼저 꺼지면 로그 위치를 알린다
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 700
$timer.Add_Tick({
  if (Test-Server) {
    $timer.Stop()
    $script:ready = $true
    Set-Status $(if ($server) { "게임을 골라 바로 플레이하세요. 이 창을 닫으면 서버도 꺼져요." } else { "게임을 골라 바로 플레이하세요. (이미 켜져 있던 서버를 써요)" }) $C.Muted
    foreach ($c in $cards) { $c.Invalidate() }
  } elseif ($server -and $server.HasExited) {
    $timer.Stop()
    Set-Status "서버를 켜지 못했어요. 로그: dist\dev-server.log" $C.Danger
    [System.Windows.Forms.MessageBox]::Show("개발 서버를 켜지 못했어요.`n로그 파일: $log`n(8000 포트를 다른 프로그램이 쓰고 있으면 그 프로그램을 끄고 다시 실행하세요.)", "RuonEngine 런처") | Out-Null
  }
})
$timer.Start()

$form.Add_FormClosed({
  $timer.Stop()
  if ($server -and -not $server.HasExited) { & taskkill.exe /PID $server.Id /T /F | Out-Null }
})
[System.Windows.Forms.Application]::Run($form)
