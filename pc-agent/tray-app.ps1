param(
    [string]$GenerateIcoOnly = '',
    [switch]$Minimized
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$nativeTrayCode = @"
using System;
using System.Runtime.InteropServices;

public static class TrayNative {
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool DestroyIcon(IntPtr hIcon);
}
"@
Add-Type -TypeDefinition $nativeTrayCode

function New-RoundedRectPath([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $path.AddArc($x, $y, $d, $d, 180, 90)
    $path.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $path.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $path.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $path.CloseFigure()
    return $path
}

function New-DockBitmap([int]$Size, [bool]$Active, [bool]$IncludeStatusDot) {
    $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $g.Clear([System.Drawing.Color]::Transparent)

        $pad = [float]($Size * 0.06)
        $boxSize = [float]($Size - $pad * 2)
        $radius = [float]($Size * 0.22)
        $bgPath = New-RoundedRectPath $pad $pad $boxSize $boxSize $radius

        $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 14, 17, 23))
        $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 48, 56, 70), [Math]::Max(1.0, $Size * 0.045))
        $g.FillPath($bgBrush, $bgPath)
        $g.DrawPath($borderPen, $bgPath)
        $bgBrush.Dispose()
        $borderPen.Dispose()
        $bgPath.Dispose()

        $scrW = [float]($Size * 0.56)
        $scrH = [float]($Size * 0.36)
        $scrX = [float](($Size - $scrW) / 2.0)
        $scrY = [float]($Size * 0.25)
        $scrPath = New-RoundedRectPath $scrX $scrY $scrW $scrH ([float]($Size * 0.08))
        $accentColor = [System.Drawing.Color]::FromArgb(255, 56, 189, 248)
        $scrPen = New-Object System.Drawing.Pen($accentColor, [Math]::Max(1.5, $Size * 0.075))
        $g.DrawPath($scrPen, $scrPath)
        $scrPen.Dispose()
        $scrPath.Dispose()

        $pillW = [float]($Size * 0.34)
        $pillH = [float][Math]::Max(2.0, $Size * 0.07)
        $pillX = [float](($Size - $pillW) / 2.0)
        $pillY = [float]($Size * 0.70)
        $pillPath = New-RoundedRectPath $pillX $pillY $pillW $pillH ([float]($pillH / 2.0))
        $pillBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(230, 244, 244, 245))
        $g.FillPath($pillBrush, $pillPath)
        $pillBrush.Dispose()
        $pillPath.Dispose()

        if ($IncludeStatusDot) {
            $dotSize = [float]($Size * 0.28)
            $dotX = [float]($Size - $dotSize - $Size * 0.04)
            $dotY = [float]($Size - $dotSize - $Size * 0.04)
            $ringBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 11, 12, 15))
            $g.FillEllipse($ringBrush, $dotX - 1.5, $dotY - 1.5, $dotSize + 3.0, $dotSize + 3.0)
            $ringBrush.Dispose()

            $dotColor = if ($Active) {
                [System.Drawing.Color]::FromArgb(255, 16, 185, 129)
            } else {
                [System.Drawing.Color]::FromArgb(255, 245, 158, 11)
            }
            $dotBrush = New-Object System.Drawing.SolidBrush($dotColor)
            $g.FillEllipse($dotBrush, $dotX, $dotY, $dotSize, $dotSize)
            $dotBrush.Dispose()
        }
    } finally {
        $g.Dispose()
    }
    return $bmp
}

function Save-DockIcoFile([string]$OutPath) {
    $size = 64
    $bmp = New-DockBitmap -Size $size -Active $true -IncludeStatusDot $false
    $msPng = New-Object System.IO.MemoryStream
    try {
        $bmp.Save($msPng, [System.Drawing.Imaging.ImageFormat]::Png)
        $pngBytes = $msPng.ToArray()

        $dir = Split-Path -Parent $OutPath
        if ($dir -and -not (Test-Path $dir)) {
            New-Item -ItemType Directory -Path $dir -Force | Out-Null
        }

        $fs = [System.IO.File]::Open($OutPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
        $bw = New-Object System.IO.BinaryWriter($fs)
        try {
            $bw.Write([UInt16]0)
            $bw.Write([UInt16]1)
            $bw.Write([UInt16]1)
            $bw.Write([Byte]$size)
            $bw.Write([Byte]$size)
            $bw.Write([Byte]0)
            $bw.Write([Byte]0)
            $bw.Write([UInt16]1)
            $bw.Write([UInt16]32)
            $bw.Write([UInt32]$pngBytes.Length)
            $bw.Write([UInt32]22)
            $bw.Write($pngBytes)
        } finally {
            $bw.Dispose()
            $fs.Dispose()
        }
    } finally {
        $msPng.Dispose()
        $bmp.Dispose()
    }
}

if (-not [string]::IsNullOrWhiteSpace($GenerateIcoOnly)) {
    Save-DockIcoFile -OutPath $GenerateIcoOnly
    exit 0
}

[System.Windows.Forms.Application]::EnableVisualStyles()

$createdNew = $false
$script:singleMutex = New-Object System.Threading.Mutex($true, 'Local\IdeaDockPcTraySingleton', [ref]$createdNew)
$script:showEvent = New-Object System.Threading.EventWaitHandle($false, [System.Threading.EventResetMode]::AutoReset, 'Local\IdeaDockPcShowPanelEvent')
if (-not $createdNew) {
    try { [void]$script:showEvent.Set() } catch {}
    $script:showEvent.Dispose()
    $script:singleMutex.Dispose()
    exit 0
}

# Caracteres acentuados seguros en PowerShell 5.1 sin BOM
$aAc = [char]0x00E1
$eAc = [char]0x00E9
$iAc = [char]0x00ED
$oAc = [char]0x00F3
$uAc = [char]0x00FA
$nTil = [char]0x00F1
$midDot = [char]0x00B7

$script:agentDir = $PSScriptRoot
$script:rootDir = Split-Path -Parent $script:agentDir
$script:agentJs = Join-Path $script:agentDir 'phonebox-agent.js'
$script:syncVaultJs = Join-Path $script:agentDir 'sync-vault.js'
$script:remoteCfgPath = Join-Path $script:agentDir '.remote-config.json'
$script:discordAuthPath = Join-Path $script:agentDir '.discord-auth.json'
$script:vbsPath = Join-Path $script:agentDir 'start-hidden.vbs'
$script:icoPath = Join-Path $script:agentDir 'app-dock.ico'
$script:startupLnkPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'App Dock PC.lnk'
$script:port = 8765
$script:agentProc = $null
$script:currentActiveState = $null
$script:isExiting = $false
$script:cachedTailscaleUrl = ''
$script:appsCache = @()

function New-DockTrayIcon([bool]$Active, [bool]$Dot = $true) {
    $bmp = New-DockBitmap -Size 32 -Active $Active -IncludeStatusDot $Dot
    $hIcon = [IntPtr]::Zero
    try {
        $hIcon = $bmp.GetHicon()
        $tempIcon = [System.Drawing.Icon]::FromHandle($hIcon)
        return $tempIcon.Clone()
    } finally {
        if ($hIcon -ne [IntPtr]::Zero) {
            [void][TrayNative]::DestroyIcon($hIcon)
        }
        $bmp.Dispose()
    }
}

$script:iconActive = New-DockTrayIcon -Active $true -Dot $true
$script:iconStopped = New-DockTrayIcon -Active $false -Dot $true
$script:iconWindow = New-DockTrayIcon -Active $true -Dot $false

function Read-JsonFileSafe([string]$FilePath) {
    try {
        if (Test-Path $FilePath) {
            $txt = Get-Content -Raw -Path $FilePath -Encoding UTF8
            if ($txt) { return ($txt | ConvertFrom-Json) }
        }
    } catch {}
    return $null
}

function Read-RemoteConfig {
    $res = @{ phoneboxToken = ''; githubPagesUrl = ''; spotifyClientId = '' }
    $raw = Read-JsonFileSafe $script:remoteCfgPath
    if ($raw) {
        if ($raw.phoneboxToken) { $res.phoneboxToken = ([string]$raw.phoneboxToken).Trim() }
        if ($raw.githubPagesUrl) { $res.githubPagesUrl = ([string]$raw.githubPagesUrl).Trim() }
        if ($raw.spotifyClientId) { $res.spotifyClientId = ([string]$raw.spotifyClientId).Trim() }
    }
    return $res
}

function Save-RemoteConfigField([hashtable]$Updates) {
    $obj = @{}
    $raw = Read-JsonFileSafe $script:remoteCfgPath
    if ($raw) {
        foreach ($p in $raw.PSObject.Properties) { $obj[$p.Name] = $p.Value }
    }
    foreach ($k in $Updates.Keys) { $obj[$k] = $Updates[$k] }
    $json = $obj | ConvertTo-Json -Depth 5
    [System.IO.File]::WriteAllText($script:remoteCfgPath, $json, (New-Object System.Text.UTF8Encoding($false)))
}

function Read-DiscordAuth {
    $res = @{ clientId = ''; clientSecret = '' }
    $raw = Read-JsonFileSafe $script:discordAuthPath
    if ($raw) {
        if ($raw.clientId) { $res.clientId = ([string]$raw.clientId).Trim() }
        if ($raw.clientSecret) { $res.clientSecret = ([string]$raw.clientSecret).Trim() }
    }
    return $res
}

function Find-TailscaleExe {
    $cmd = Get-Command 'tailscale.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source) { return $cmd.Source }
    $candidates = @(
        (Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Tailscale\tailscale.exe')
    )
    foreach ($c in $candidates) {
        if ($c -and (Test-Path $c)) { return $c }
    }
    return $null
}

function Get-TailscaleHttpsUrl([bool]$ForceRefresh = $false) {
    if (-not $ForceRefresh -and $script:cachedTailscaleUrl) { return $script:cachedTailscaleUrl }
    $tsBin = Find-TailscaleExe
    if (-not $tsBin) { return '' }
    try {
        $pinfo = New-Object System.Diagnostics.ProcessStartInfo
        $pinfo.FileName = $tsBin
        $pinfo.Arguments = 'status --json'
        $pinfo.RedirectStandardOutput = $true
        $pinfo.RedirectStandardError = $true
        $pinfo.UseShellExecute = $false
        $pinfo.CreateNoWindow = $true
        $p = [System.Diagnostics.Process]::Start($pinfo)
        $out = $p.StandardOutput.ReadToEnd()
        $p.WaitForExit(3000) | Out-Null
        if ($p.ExitCode -eq 0 -and $out) {
            $json = $out | ConvertFrom-Json
            if ($json.BackendState -eq 'Running' -and $json.Self.DNSName) {
                $dns = ([string]$json.Self.DNSName).TrimEnd('.')
                if ($dns) {
                    $script:cachedTailscaleUrl = "https://$dns"
                    return $script:cachedTailscaleUrl
                }
            }
        }
    } catch {}
    return ''
}

function Ensure-TailscaleServe {
    $tsBin = Find-TailscaleExe
    if (-not $tsBin) { return }
    try {
        $pinfo = New-Object System.Diagnostics.ProcessStartInfo
        $pinfo.FileName = $tsBin
        $pinfo.Arguments = "serve --bg $($script:port)"
        $pinfo.UseShellExecute = $false
        $pinfo.CreateNoWindow = $true
        $p = [System.Diagnostics.Process]::Start($pinfo)
        $p.WaitForExit(4000) | Out-Null
    } catch {}
}

function Test-PortOpen([int]$Port) {
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
        if (-not $iar.AsyncWaitHandle.WaitOne(250, $false)) { return $false }
        $client.EndConnect($iar)
        return $true
    } catch {
        return $false
    } finally {
        $client.Dispose()
    }
}

function Find-NodeExe {
    $cmd = Get-Command 'node.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd -and $cmd.Source) { return $cmd.Source }
    $c = Join-Path $env:ProgramFiles 'nodejs\node.exe'
    if (Test-Path $c) { return $c }
    return 'node.exe'
}

function Invoke-AgentApi([string]$Method, [string]$Endpoint, $BodyObj = $null, [int]$TimeoutMs = 5000) {
    $cfg = Read-RemoteConfig
    $url = "http://127.0.0.1:$($script:port)$Endpoint"
    $req = [System.Net.HttpWebRequest]::Create($url)
    $req.Method = $Method
    $req.Timeout = $TimeoutMs
    $req.ReadWriteTimeout = $TimeoutMs
    if ($cfg.phoneboxToken) {
        $req.Headers.Add('Authorization', "Bearer $($cfg.phoneboxToken)")
    }
    if ($null -ne $BodyObj) {
        $json = $BodyObj | ConvertTo-Json -Depth 6
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
        $req.ContentType = 'application/json; charset=utf-8'
        $req.ContentLength = $bytes.Length
        $stream = $req.GetRequestStream()
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Dispose()
    }
    try {
        $resp = $req.GetResponse()
        $sr = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $txt = $sr.ReadToEnd()
        $sr.Dispose()
        $resp.Close()
        if ($txt) { return ($txt | ConvertFrom-Json) }
        return @{ ok = $true }
    } catch [System.Net.WebException] {
        $errMsg = $_.Exception.Message
        if ($_.Exception.Response) {
            try {
                $sr = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream(), [System.Text.Encoding]::UTF8)
                $errTxt = $sr.ReadToEnd()
                $sr.Dispose()
                if ($errTxt) {
                    $parsed = $errTxt | ConvertFrom-Json
                    if ($parsed.error) { $errMsg = [string]$parsed.error }
                }
            } catch {}
        }
        throw $errMsg
    }
}

function Start-Agent {
    if (Test-PortOpen $script:port) {
        return $true
    }
    try {
        Ensure-TailscaleServe
        $cfg = Read-RemoteConfig
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = Find-NodeExe
        $psi.Arguments = "--max-old-space-size=48 `"$($script:agentJs)`""
        $psi.WorkingDirectory = $script:rootDir
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
        if ($cfg.phoneboxToken) {
            $psi.EnvironmentVariables['PHONEBOX_TOKEN'] = $cfg.phoneboxToken
        }
        $script:agentProc = [System.Diagnostics.Process]::Start($psi)
        Start-Sleep -Milliseconds 400
        return (Test-PortOpen $script:port)
    } catch {
        return $false
    }
}

function Stop-Agent([bool]$StopExternal = $false) {
    if ($script:agentProc) {
        try {
            if (-not $script:agentProc.HasExited) {
                $script:agentProc.Kill()
                $script:agentProc.WaitForExit(2000) | Out-Null
            }
        } catch {}
        $script:agentProc = $null
    }
    if ($StopExternal) {
        try {
            $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
                Where-Object { $_.CommandLine -like '*phonebox-agent.js*' }
            foreach ($pr in $procs) {
                Stop-Process -Id $pr.ProcessId -Force -ErrorAction SilentlyContinue
            }
        } catch {}
    }
}

function Build-OneTapLink {
    $cfg = Read-RemoteConfig
    $tsUrl = Get-TailscaleHttpsUrl
    $pbUrl = if ($tsUrl) { $tsUrl } else { "http://localhost:$($script:port)" }
    $baseWeb = if ($cfg.githubPagesUrl) { $cfg.githubPagesUrl.TrimEnd('/') + '/' } else { "http://localhost:$($script:port)/" }
    $hashParts = @("pb_url=$([Uri]::EscapeDataString($pbUrl))")
    if ($cfg.phoneboxToken) {
        $hashParts += "pb_token=$([Uri]::EscapeDataString($cfg.phoneboxToken))"
    }
    if ($cfg.spotifyClientId) {
        $hashParts += "sp_id=$([Uri]::EscapeDataString($cfg.spotifyClientId))"
    }
    return "${baseWeb}#$($hashParts -join '&')"
}

function Open-IdeaDockWeb {
    $cfg = Read-RemoteConfig
    $url = if ($cfg.githubPagesUrl) { $cfg.githubPagesUrl } else { "http://localhost:$($script:port)/" }
    try { Start-Process $url } catch {}
}

function Set-WindowsStartup([bool]$Enable) {
    if ($Enable) {
        $ws = New-Object -ComObject WScript.Shell
        $sc = $ws.CreateShortcut($script:startupLnkPath)
        $sc.TargetPath = 'wscript.exe'
        $sc.Arguments = "`"$($script:vbsPath)`" /min"
        $sc.WorkingDirectory = $script:rootDir
        $sc.Description = 'App Dock PC en bandeja del sistema'
        if (Test-Path $script:icoPath) { $sc.IconLocation = "$($script:icoPath),0" }
        $sc.Save()
    } else {
        if (Test-Path $script:startupLnkPath) {
            Remove-Item -Path $script:startupLnkPath -Force -ErrorAction SilentlyContinue
        }
    }
}

# ==========================================================
#   PANEL DE CONTROL UNIFICADO (TEMA OSCURO OLED)
# ==========================================================
$cBg       = [System.Drawing.Color]::FromArgb(11, 13, 18)
$cCard     = [System.Drawing.Color]::FromArgb(18, 22, 31)
$cInput    = [System.Drawing.Color]::FromArgb(8, 10, 14)
$cBtn      = [System.Drawing.Color]::FromArgb(28, 34, 48)
$cAccent   = [System.Drawing.Color]::FromArgb(56, 189, 248)
$cGreen    = [System.Drawing.Color]::FromArgb(16, 185, 129)
$cAmber    = [System.Drawing.Color]::FromArgb(245, 158, 11)
$cRed      = [System.Drawing.Color]::FromArgb(220, 38, 38)
$cText     = [System.Drawing.Color]::FromArgb(240, 244, 248)
$cMuted    = [System.Drawing.Color]::FromArgb(148, 163, 184)

$fTitle    = New-Object System.Drawing.Font('Segoe UI', 12, [System.Drawing.FontStyle]::Bold)
$fBold     = New-Object System.Drawing.Font('Segoe UI', 9.5, [System.Drawing.FontStyle]::Bold)
$fRegular  = New-Object System.Drawing.Font('Segoe UI', 9.5, [System.Drawing.FontStyle]::Regular)
$fSmall    = New-Object System.Drawing.Font('Segoe UI', 8.5, [System.Drawing.FontStyle]::Regular)
$fMono     = New-Object System.Drawing.Font('Consolas', 9.5, [System.Drawing.FontStyle]::Regular)

function New-DarkLabel([string]$Text, [int]$X, [int]$Y, [int]$W, [int]$H, $Font = $fRegular, $Color = $cText) {
    $l = New-Object System.Windows.Forms.Label
    $l.Text = $Text
    $l.Location = New-Object System.Drawing.Point($X, $Y)
    $l.Size = New-Object System.Drawing.Size($W, $H)
    $l.Font = $Font
    $l.ForeColor = $Color
    $l.BackColor = [System.Drawing.Color]::Transparent
    return $l
}

function New-DarkBox([string]$Text, [int]$X, [int]$Y, [int]$W, [bool]$ReadOnly = $false, [bool]$Password = $false) {
    $t = New-Object System.Windows.Forms.TextBox
    $t.Text = $Text
    $t.Location = New-Object System.Drawing.Point($X, $Y)
    $t.Size = New-Object System.Drawing.Size($W, 25)
    $t.Font = $fMono
    $t.BackColor = $cInput
    $t.ForeColor = $cText
    $t.BorderStyle = [System.Windows.Forms.BorderStyle]::FixedSingle
    $t.ReadOnly = $ReadOnly
    if ($Password) { $t.UseSystemPasswordChar = $true }
    return $t
}

function New-DarkButton([string]$Text, [int]$X, [int]$Y, [int]$W, [int]$H = 30, $BgColor = $cBtn, $FgColor = $cText) {
    $b = New-Object System.Windows.Forms.Button
    $b.Text = $Text
    $b.Location = New-Object System.Drawing.Point($X, $Y)
    $b.Size = New-Object System.Drawing.Size($W, $H)
    $b.Font = $fSmall
    $b.FlatStyle = [System.Windows.Forms.FlatStyle]::Flat
    $b.FlatAppearance.BorderColor = [System.Drawing.Color]::FromArgb(46, 55, 72)
    $b.FlatAppearance.BorderSize = 1
    $b.BackColor = $BgColor
    $b.ForeColor = $FgColor
    $b.Cursor = [System.Windows.Forms.Cursors]::Hand
    return $b
}

function New-DarkCard([int]$X, [int]$Y, [int]$W, [int]$H) {
    $p = New-Object System.Windows.Forms.Panel
    $p.Location = New-Object System.Drawing.Point($X, $Y)
    $p.Size = New-Object System.Drawing.Size($W, $H)
    $p.BackColor = $cCard
    $p.BorderStyle = [System.Windows.Forms.BorderStyle]::FixedSingle
    return $p
}

$script:form = New-Object System.Windows.Forms.Form
$script:form.Text = 'App Dock PC'
$script:form.Size = New-Object System.Drawing.Size(660, 520)
$script:form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$script:form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedSingle
$script:form.MaximizeBox = $false
$script:form.BackColor = $cBg
$script:form.ForeColor = $cText
$script:form.Icon = $script:iconWindow

# Cabecera + barra de pestanas
$hdrPanel = New-Object System.Windows.Forms.Panel
$hdrPanel.Location = New-Object System.Drawing.Point(0, 0)
$hdrPanel.Size = New-Object System.Drawing.Size(644, 92)
$hdrPanel.BackColor = [System.Drawing.Color]::FromArgb(15, 18, 26)
$script:form.Controls.Add($hdrPanel)

$hdrTitle = New-DarkLabel 'App Dock PC' 18 12 220 26 $fTitle $cText
$hdrSub = New-DarkLabel "Centro de control completo $midDot Segundo plano y acceso remoto" 20 36 420 18 $fSmall $cMuted
$script:hdrBadge = New-DarkLabel 'Comprobando...' 470 16 154 22 $fBold $cAmber
$script:hdrBadge.TextAlign = [System.Drawing.ContentAlignment]::MiddleRight
$hdrPanel.Controls.AddRange(@($hdrTitle, $hdrSub, $script:hdrBadge))

$tabNames = @('Estado y PC', 'Discord y Spotify', 'Sincronizar', 'Apps PC')
$script:tabButtons = @()
$script:tabPanels = @()
$tabW = 148
for ($i = 0; $i -lt $tabNames.Count; $i++) {
    $tb = New-DarkButton $tabNames[$i] (18 + $i * ($tabW + 6)) 58 $tabW 28 $cCard $cMuted
    $tb.Tag = $i
    $hdrPanel.Controls.Add($tb)
    $script:tabButtons += $tb

    $tp = New-Object System.Windows.Forms.Panel
    $tp.Location = New-Object System.Drawing.Point(0, 92)
    $tp.Size = New-Object System.Drawing.Size(644, 389)
    $tp.BackColor = $cBg
    $tp.Visible = ($i -eq 0)
    $script:form.Controls.Add($tp)
    $script:tabPanels += $tp
}

function Select-PanelTab([int]$Idx) {
    for ($i = 0; $i -lt $script:tabPanels.Count; $i++) {
        $active = ($i -eq $Idx)
        $script:tabPanels[$i].Visible = $active
        $script:tabButtons[$i].BackColor = if ($active) { [System.Drawing.Color]::FromArgb(24, 42, 62) } else { $cCard }
        $script:tabButtons[$i].ForeColor = if ($active) { $cAccent } else { $cMuted }
    }
    if ($Idx -eq 1) { Update-DiscordLiveUi }
    if ($Idx -eq 3) { Load-AppsListUi }
}

foreach ($tb in $script:tabButtons) {
    $tb.Add_Click({ param($s, $e) Select-PanelTab ([int]$s.Tag) })
}
Select-PanelTab 0

# --- TAB 0: ESTADO Y PC ---
$p0 = $script:tabPanels[0]
$cardConn = New-DarkCard 18 14 608 168
$p0.Controls.Add($cardConn)

$lblConnHdr = New-DarkLabel "Conexi${oAc}n remota y URL fija (Tailscale HTTPS)" 14 10 380 20 $fBold $cText
$lblUrl = New-DarkLabel 'URL HTTPS:' 14 40 90 22 $fSmall $cMuted
$script:txtPcUrl = New-DarkBox '' 110 38 380 $true $false
$btnCopyUrl = New-DarkButton 'Copiar' 498 37 94 25

$lblTok = New-DarkLabel 'Token:' 14 74 90 22 $fSmall $cMuted
$script:txtPcToken = New-DarkBox '' 110 72 380 $true $true
$script:btnShowToken = New-DarkButton 'Mostrar' 498 71 94 25

$lblLink = New-DarkLabel 'Enlace mvil:' 14 108 90 22 $fSmall $cMuted
$lblLink.Text = "Enlace m${oAc}vil:"
$script:txtOneTap = New-DarkBox '' 110 106 380 $true $false
$btnCopyOneTap = New-DarkButton 'Copiar 1-toque' 498 105 94 25 $cAccent $cBg
$btnCopyOneTap.Font = New-Object System.Drawing.Font('Segoe UI', 8.2, [System.Drawing.FontStyle]::Bold)

$lblLinkHint = New-DarkLabel "Abre el enlace 1-toque en un m${oAc}vil o usa Sincronizar para aplicarlo con contrase${nTil}a." 14 138 575 18 $fSmall $cMuted
$cardConn.Controls.AddRange(@($lblConnHdr, $lblUrl, $script:txtPcUrl, $btnCopyUrl, $lblTok, $script:txtPcToken, $script:btnShowToken, $lblLink, $script:txtOneTap, $btnCopyOneTap, $lblLinkHint))

$cardActions = New-DarkCard 18 194 608 176
$p0.Controls.Add($cardActions)

$lblActHdr = New-DarkLabel 'Control del agente y accesos directos' 14 10 350 20 $fBold $cText
$script:btnPanelToggleAgent = New-DarkButton 'Detener agente PC' 14 40 185 34 $cBtn $cText
$btnPanelRestart = New-DarkButton 'Reiniciar agente PC' 210 40 185 34
$btnPanelOpenWeb = New-DarkButton 'Abrir Idea Dock web' 406 40 186 34 $cAccent $cBg
$btnPanelOpenWeb.Font = $fBold

$btnPanelFolder = New-DarkButton 'Abrir carpeta del proyecto' 14 84 185 32
$btnPanelRefreshNet = New-DarkButton 'Recargar URL Tailscale' 210 84 185 32
$btnPanelExitAll = New-DarkButton 'Cerrar App Dock PC' 406 84 186 32 $cRed $cText

$script:chkStartup = New-Object System.Windows.Forms.CheckBox
$script:chkStartup.Text = 'Iniciar autom' + $aAc + 'ticamente con Windows (oculto en la bandeja del sistema)'
$script:chkStartup.Location = New-Object System.Drawing.Point(16, 132)
$script:chkStartup.Size = New-Object System.Drawing.Size(570, 24)
$script:chkStartup.Font = $fSmall
$script:chkStartup.ForeColor = $cText
$script:chkStartup.BackColor = [System.Drawing.Color]::Transparent

$cardActions.Controls.AddRange(@($lblActHdr, $script:btnPanelToggleAgent, $btnPanelRestart, $btnPanelOpenWeb, $btnPanelFolder, $btnPanelRefreshNet, $btnPanelExitAll, $script:chkStartup))

# --- TAB 1: DISCORD Y SPOTIFY ---
$p1 = $script:tabPanels[1]
$cardDiscord = New-DarkCard 18 14 608 192
$p1.Controls.Add($cardDiscord)

$lblDiscHdr = New-DarkLabel 'Discord RPC Local (sin bot)' 14 10 260 20 $fBold $cText
$script:lblDiscLive = New-DarkLabel 'Estado: comprobando...' 280 10 314 20 $fSmall $cAccent
$script:lblDiscLive.TextAlign = [System.Drawing.ContentAlignment]::MiddleRight

$lblDId = New-DarkLabel 'Client ID:' 14 42 96 22 $fSmall $cMuted
$script:txtDiscId = New-DarkBox '' 114 40 200 $false $false
$lblDSec = New-DarkLabel 'Client Secret:' 326 42 86 22 $fSmall $cMuted
$script:txtDiscSec = New-DarkBox '' 414 40 178 $false $true

$script:lblDiscHint = New-DarkLabel 'Redirect en Discord OAuth2: http://localhost' 14 74 578 34 $fSmall $cMuted

$btnDiscSave = New-DarkButton 'Guardar y conectar Discord' 14 118 192 32 $cAccent $cBg
$btnDiscSave.Font = $fBold
$btnDiscRefresh = New-DarkButton 'Probar / Refrescar estado' 216 118 184 32
$btnDiscPortal = New-DarkButton 'Abrir Discord OAuth2' 410 118 182 32

$lblDiscTip = New-DarkLabel "Una vez autorizado en este PC, Discord funciona autom${aAc}ticamente en el iPhone y POCO." 14 160 578 20 $fSmall $cMuted
$cardDiscord.Controls.AddRange(@($lblDiscHdr, $script:lblDiscLive, $lblDId, $script:txtDiscId, $lblDSec, $script:txtDiscSec, $script:lblDiscHint, $btnDiscSave, $btnDiscRefresh, $btnDiscPortal, $lblDiscTip))

$cardSpotify = New-DarkCard 18 216 608 154
$p1.Controls.Add($cardSpotify)

$lblSpHdr = New-DarkLabel 'Spotify Web API (PKCE sin secreto)' 14 10 320 20 $fBold $cText
$lblSpId = New-DarkLabel 'Client ID:' 14 42 96 22 $fSmall $cMuted
$script:txtSpId = New-DarkBox '' 114 40 260 $false $false
$btnSpSave = New-DarkButton 'Guardar ID' 384 39 100 26 $cGreen $cBg
$btnSpSave.Font = $fBold
$btnSpDash = New-DarkButton 'Spotify Dashboard' 492 39 100 26

$lblSpRedir = New-DarkLabel 'Redirect URI en Spotify Dashboard:' 14 78 220 20 $fSmall $cMuted
$script:txtSpRedir = New-DarkBox 'https://angeel003.github.io/idea-dock/' 234 75 250 $true $false
$btnCopySpRedir = New-DarkButton 'Copiar' 492 74 100 26
$lblSpNote = New-DarkLabel 'Guarda el ID aqui para incluirlo en Sincronizar dispositivos y enlaces 1-toque.' 14 114 576 22 $fSmall $cMuted
$cardSpotify.Controls.AddRange(@($lblSpHdr, $lblSpId, $script:txtSpId, $btnSpSave, $btnSpDash, $lblSpRedir, $script:txtSpRedir, $btnCopySpRedir, $lblSpNote))

# --- TAB 2: SINCRONIZAR DISPOSITIVOS ---
$p2 = $script:tabPanels[2]
$cardSync = New-DarkCard 18 14 608 356
$p2.Controls.Add($cardSync)

$lblSyncHdr = New-DarkLabel "B${oAc}veda cifrada para todos tus dispositivos (AES-256-GCM)" 14 10 520 20 $fBold $cText
$lblSyncSub = New-DarkLabel "Cifra tu URL, Token, Spotify y calendarios con tu contrase${nTil}a para que PC, iPhone y POCO se configuren solos." 14 32 580 18 $fSmall $cMuted

$lblSUrl = New-DarkLabel 'URL HTTPS PC:' 14 62 110 22 $fSmall $cMuted
$script:txtSyncUrl = New-DarkBox '' 128 60 464 $false $false

$lblSTok = New-DarkLabel 'Token PC:' 14 94 110 22 $fSmall $cMuted
$script:txtSyncTok = New-DarkBox '' 128 92 464 $false $true

$lblSSp = New-DarkLabel 'Spotify ID:' 14 126 110 22 $fSmall $cMuted
$script:txtSyncSp = New-DarkBox '' 128 124 464 $false $false

$lblSApple = New-DarkLabel 'Apple .ics:' 14 158 110 22 $fSmall $cMuted
$script:txtSyncApple = New-DarkBox '' 128 156 464 $false $false

$lblSTeams = New-DarkLabel 'Teams .ics:' 14 190 110 22 $fSmall $cMuted
$script:txtSyncTeams = New-DarkBox '' 128 188 464 $false $false

$lblSPass = New-DarkLabel "Contrase${nTil}a web:" 14 222 110 22 $fSmall $cMuted
$script:txtSyncPass = New-DarkBox '' 128 220 250 $false $true

$script:chkSyncReplace = New-Object System.Windows.Forms.CheckBox
$script:chkSyncReplace.Text = "Actualizar contrase${nTil}a"
$script:chkSyncReplace.Location = New-Object System.Drawing.Point(390, 222)
$script:chkSyncReplace.Size = New-Object System.Drawing.Size(200, 22)
$script:chkSyncReplace.Font = $fSmall
$script:chkSyncReplace.ForeColor = $cMuted
$script:chkSyncReplace.BackColor = [System.Drawing.Color]::Transparent

$script:chkSyncPush = New-Object System.Windows.Forms.CheckBox
$script:chkSyncPush.Text = 'Subir autom' + $aAc + 'ticamente a GitHub Pages (git push)'
$script:chkSyncPush.Checked = $true
$script:chkSyncPush.Location = New-Object System.Drawing.Point(128, 252)
$script:chkSyncPush.Size = New-Object System.Drawing.Size(380, 22)
$script:chkSyncPush.Font = $fSmall
$script:chkSyncPush.ForeColor = $cText
$script:chkSyncPush.BackColor = [System.Drawing.Color]::Transparent

$script:btnDoSync = New-DarkButton 'Cifrar y sincronizar todos los dispositivos' 128 282 290 34 $cAccent $cBg
$script:btnDoSync.Font = $fBold
$script:lblSyncStatus = New-DarkLabel '' 14 324 580 22 $fSmall $cGreen

$cardSync.Controls.AddRange(@(
    $lblSyncHdr, $lblSyncSub,
    $lblSUrl, $script:txtSyncUrl,
    $lblSTok, $script:txtSyncTok,
    $lblSSp, $script:txtSyncSp,
    $lblSApple, $script:txtSyncApple,
    $lblSTeams, $script:txtSyncTeams,
    $lblSPass, $script:txtSyncPass,
    $script:chkSyncReplace, $script:chkSyncPush,
    $script:btnDoSync, $script:lblSyncStatus
))

# --- TAB 3: APPS PC ---
$p3 = $script:tabPanels[3]
$cardAppsList = New-DarkCard 18 14 608 214
$p3.Controls.Add($cardAppsList)

$lblAppsHdr = New-DarkLabel 'Apps disponibles en tu m' + $oAc + 'vil (pesta' + $nTil + 'a Apps)' 14 10 380 20 $fBold $cText
$btnAppsRefresh = New-DarkButton 'Actualizar' 414 7 84 25
$script:btnAppDelete = New-DarkButton 'Eliminar' 504 7 88 25 $cRed $cText

$script:lstApps = New-Object System.Windows.Forms.ListBox
$script:lstApps.Location = New-Object System.Drawing.Point(14, 38)
$script:lstApps.Size = New-Object System.Drawing.Size(578, 162)
$script:lstApps.BackColor = $cInput
$script:lstApps.ForeColor = $cText
$script:lstApps.BorderStyle = [System.Windows.Forms.BorderStyle]::FixedSingle
$script:lstApps.Font = $fRegular
$cardAppsList.Controls.AddRange(@($lblAppsHdr, $btnAppsRefresh, $script:btnAppDelete, $script:lstApps))

$cardAppsAdd = New-DarkCard 18 238 608 132
$p3.Controls.Add($cardAppsAdd)

$lblAddHdr = New-DarkLabel "A${nTil}adir programa o acceso personalizado" 14 10 380 20 $fBold $cText
$lblANm = New-DarkLabel 'Nombre:' 14 40 80 22 $fSmall $cMuted
$script:txtAppName = New-DarkBox '' 98 38 190 $false $false
$lblAPath = New-DarkLabel 'Ruta / URI:' 14 74 80 22 $fSmall $cMuted
$script:txtAppTarget = New-DarkBox '' 98 72 390 $false $false
$btnBrowseExe = New-DarkButton 'Examinar .exe...' 496 71 96 25
$btnAddApp = New-DarkButton "A${nTil}adir a Apps" 300 37 140 26 $cGreen $cBg
$btnAddApp.Font = $fBold
$script:lblAppsStatus = New-DarkLabel 'Solo puedes eliminar apps personalizadas; las base siguen fijas.' 14 104 578 18 $fSmall $cMuted
$cardAppsAdd.Controls.AddRange(@($lblAddHdr, $lblANm, $script:txtAppName, $btnAddApp, $lblAPath, $script:txtAppTarget, $btnBrowseExe, $script:lblAppsStatus))

# ==========================================================
#   MENU BANDEJA DEL SISTEMA
# ==========================================================
$script:tray = New-Object System.Windows.Forms.NotifyIcon
$script:menu = New-Object System.Windows.Forms.ContextMenuStrip

$miStatus = New-Object System.Windows.Forms.ToolStripMenuItem
$miStatus.Enabled = $false
$miStatus.Font = New-Object System.Drawing.Font($miStatus.Font, [System.Drawing.FontStyle]::Bold)

$miOpenPanel = New-Object System.Windows.Forms.ToolStripMenuItem('Abrir Panel de Control')
$miOpenPanel.Font = New-Object System.Drawing.Font($miOpenPanel.Font, [System.Drawing.FontStyle]::Bold)
$miOpenWeb = New-Object System.Windows.Forms.ToolStripMenuItem('Abrir Idea Dock en el navegador')
$miCopyLink = New-Object System.Windows.Forms.ToolStripMenuItem("Copiar enlace 1 toque (m${oAc}vil)")
$miToggleAgent = New-Object System.Windows.Forms.ToolStripMenuItem('Detener agente PC')
$miRestartAgent = New-Object System.Windows.Forms.ToolStripMenuItem('Reiniciar agente PC')
$miStartup = New-Object System.Windows.Forms.ToolStripMenuItem('Iniciar con Windows')
$miExit = New-Object System.Windows.Forms.ToolStripMenuItem('Salir (cerrar todo)')

[void]$script:menu.Items.Add($miStatus)
[void]$script:menu.Items.Add($miOpenPanel)
[void]$script:menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$script:menu.Items.Add($miOpenWeb)
[void]$script:menu.Items.Add($miCopyLink)
[void]$script:menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$script:menu.Items.Add($miToggleAgent)
[void]$script:menu.Items.Add($miRestartAgent)
[void]$script:menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$script:menu.Items.Add($miStartup)
[void]$script:menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$script:menu.Items.Add($miExit)

# ==========================================================
#   SINCRONIZACION DE DATOS Y EVENTOS
# ==========================================================
function Populate-PanelFields([bool]$RefreshNetwork = $false) {
    $cfg = Read-RemoteConfig
    $disc = Read-DiscordAuth
    $tsUrl = Get-TailscaleHttpsUrl $RefreshNetwork
    $pbUrl = if ($tsUrl) { $tsUrl } else { "http://localhost:$($script:port)" }

    $script:txtPcUrl.Text = $pbUrl
    $script:txtPcToken.Text = $cfg.phoneboxToken
    $script:txtOneTap.Text = Build-OneTapLink
    if ($cfg.githubPagesUrl) {
        $script:txtSpRedir.Text = $cfg.githubPagesUrl.TrimEnd('/') + '/'
    }

    if (-not $script:txtDiscId.Focused -and $disc.clientId) { $script:txtDiscId.Text = $disc.clientId }
    if (-not $script:txtDiscSec.Focused -and $disc.clientSecret) { $script:txtDiscSec.Text = $disc.clientSecret }
    if (-not $script:txtSpId.Focused -and $cfg.spotifyClientId) { $script:txtSpId.Text = $cfg.spotifyClientId }

    if (-not $script:txtSyncUrl.Text) { $script:txtSyncUrl.Text = $pbUrl }
    if (-not $script:txtSyncTok.Text) { $script:txtSyncTok.Text = $cfg.phoneboxToken }
    if (-not $script:txtSyncSp.Text -and $cfg.spotifyClientId) { $script:txtSyncSp.Text = $cfg.spotifyClientId }
}

function Update-TrayAndStatusUi {
    $isActive = Test-PortOpen $script:port
    $startupOn = (Test-Path $script:startupLnkPath)
    $miStartup.Checked = $startupOn
    if ($script:chkStartup.Checked -ne $startupOn) {
        $script:suppressStartupEvent = $true
        $script:chkStartup.Checked = $startupOn
        $script:suppressStartupEvent = $false
    }

    if ($script:currentActiveState -ne $isActive) {
        $script:currentActiveState = $isActive
        $script:tray.Icon = if ($isActive) { $script:iconActive } else { $script:iconStopped }
    }

    if ($isActive) {
        $miStatus.Text = "App Dock PC $midDot Activo ($($script:port))"
        $miToggleAgent.Text = 'Detener agente PC'
        $script:tray.Text = "App Dock PC $midDot Activo"
        $script:hdrBadge.Text = "Activo $midDot $($script:port)"
        $script:hdrBadge.ForeColor = $cGreen
        $script:btnPanelToggleAgent.Text = 'Detener agente PC'
    } else {
        $miStatus.Text = "App Dock PC $midDot Detenido"
        $miToggleAgent.Text = 'Iniciar agente PC'
        $script:tray.Text = "App Dock PC $midDot Detenido"
        $script:hdrBadge.Text = 'Detenido'
        $script:hdrBadge.ForeColor = $cAmber
        $script:btnPanelToggleAgent.Text = 'Iniciar agente PC'
    }
}

function Update-DiscordLiveUi {
    if (-not (Test-PortOpen $script:port)) {
        $script:lblDiscLive.Text = 'Inicia el agente PC primero'
        $script:lblDiscLive.ForeColor = $cAmber
        return
    }
    try {
        $s = Invoke-AgentApi 'GET' '/discord/status' $null 3000
        $parts = @()
        $parts += if ($s.running) { 'Discord: Abierto' } else { 'Discord: Cerrado' }
        $parts += if ($s.authorized) { 'RPC: Autorizado' } else { 'RPC: Sin autorizar' }
        if ($s.inCall -and $s.channel.name) {
            $parts += "En llamada: $($s.channel.name)"
        }
        $script:lblDiscLive.Text = ($parts -join " $midDot ")
        $script:lblDiscLive.ForeColor = if ($s.authorized) { $cGreen } else { $cAmber }
        if ($s.lastError) {
            $script:lblDiscHint.Text = [string]$s.lastError
            $script:lblDiscHint.ForeColor = $cAmber
        } else {
            $script:lblDiscHint.Text = 'Redirect en Discord OAuth2: http://localhost'
            $script:lblDiscHint.ForeColor = $cMuted
        }
    } catch {
        $script:lblDiscLive.Text = "Error: $_"
        $script:lblDiscLive.ForeColor = $cRed
    }
}

function Load-AppsListUi {
    $script:lstApps.Items.Clear()
    $script:appsCache = @()
    if (-not (Test-PortOpen $script:port)) {
        $script:lblAppsStatus.Text = 'Inicia el agente PC para ver y editar las apps.'
        return
    }
    try {
        $res = Invoke-AgentApi 'GET' '/apps' $null 3000
        if ($res.apps) {
            $script:appsCache = @($res.apps)
            foreach ($a in $script:appsCache) {
                $tag = if ($a.custom) { '[Custom]' } else { '[Base]' }
                [void]$script:lstApps.Items.Add("$tag  $($a.name)")
            }
            $script:lblAppsStatus.Text = "$($script:appsCache.Count) apps cargadas."
        }
    } catch {
        $script:lblAppsStatus.Text = "Error cargando apps: $_"
    }
}

function Show-ControlPanel {
    Populate-PanelFields $false
    Update-TrayAndStatusUi
    if ($script:tabPanels[1].Visible) { Update-DiscordLiveUi }
    if ($script:tabPanels[3].Visible) { Load-AppsListUi }
    if (-not $script:form.Visible) { $script:form.Show() }
    if ($script:form.WindowState -eq [System.Windows.Forms.FormWindowState]::Minimized) {
        $script:form.WindowState = [System.Windows.Forms.FormWindowState]::Normal
    }
    $script:form.Activate()
}

function Close-AllAppDock {
    $script:isExiting = $true
    if ($script:pollTimer) {
        $script:pollTimer.Stop()
        $script:pollTimer.Dispose()
    }
    Stop-Agent -StopExternal $false
    if ($script:tray) {
        $script:tray.Visible = $false
        $script:tray.Dispose()
    }
    [System.Windows.Forms.Application]::Exit()
}

# Eventos Tab 0
$btnCopyUrl.Add_Click({
    if ($script:txtPcUrl.Text) {
        [System.Windows.Forms.Clipboard]::SetText($script:txtPcUrl.Text)
        $script:tray.ShowBalloonTip(1800, 'App Dock PC', 'URL HTTPS copiada.', [System.Windows.Forms.ToolTipIcon]::Info)
    }
})

$script:btnShowToken.Add_Click({
    $script:txtPcToken.UseSystemPasswordChar = -not $script:txtPcToken.UseSystemPasswordChar
    $script:btnShowToken.Text = if ($script:txtPcToken.UseSystemPasswordChar) { 'Mostrar' } else { 'Ocultar' }
})

$btnCopyOneTap.Add_Click({
    $link = Build-OneTapLink
    $script:txtOneTap.Text = $link
    [System.Windows.Forms.Clipboard]::SetText($link)
    $script:tray.ShowBalloonTip(2000, 'App Dock PC', 'Enlace 1 toque copiado al portapapeles.', [System.Windows.Forms.ToolTipIcon]::Info)
})

$toggleAgentAction = {
    if (Test-PortOpen $script:port) {
        Stop-Agent -StopExternal $true
    } else {
        [void](Start-Agent)
    }
    Update-TrayAndStatusUi
}
$script:btnPanelToggleAgent.Add_Click($toggleAgentAction)
$miToggleAgent.Add_Click($toggleAgentAction)

$restartAgentAction = {
    Stop-Agent -StopExternal $true
    Start-Sleep -Milliseconds 350
    $ok = Start-Agent
    Update-TrayAndStatusUi
    $msg = if ($ok) { 'Agente PC reiniciado.' } else { 'Error al reiniciar el agente PC.' }
    $script:tray.ShowBalloonTip(2000, 'App Dock PC', $msg, [System.Windows.Forms.ToolTipIcon]::Info)
}
$btnPanelRestart.Add_Click($restartAgentAction)
$miRestartAgent.Add_Click($restartAgentAction)

$btnPanelOpenWeb.Add_Click({ Open-IdeaDockWeb })
$btnPanelFolder.Add_Click({ try { Start-Process 'explorer.exe' -ArgumentList "`"$($script:rootDir)`"" } catch {} })
$btnPanelRefreshNet.Add_Click({ Populate-PanelFields $true })
$btnPanelExitAll.Add_Click({ Close-AllAppDock })

$script:suppressStartupEvent = $false
$script:chkStartup.Add_CheckedChanged({
    if ($script:suppressStartupEvent) { return }
    Set-WindowsStartup $script:chkStartup.Checked
    Update-TrayAndStatusUi
})
$miStartup.Add_Click({
    Set-WindowsStartup (-not (Test-Path $script:startupLnkPath))
    Update-TrayAndStatusUi
})

# Eventos Tab 1 (Discord + Spotify)
$btnDiscSave.Add_Click({
    $cid = $script:txtDiscId.Text.Trim()
    $csec = $script:txtDiscSec.Text.Trim()
    if (-not $cid) {
        $script:lblDiscLive.Text = 'Introduce el Client ID de Discord.'
        $script:lblDiscLive.ForeColor = $cAmber
        return
    }
    if (-not (Test-PortOpen $script:port)) { [void](Start-Agent) }
    $script:lblDiscLive.Text = 'Conectando Discord RPC...'
    $script:lblDiscLive.ForeColor = $cAccent
    $script:form.Refresh()
    try {
        $null = Invoke-AgentApi 'POST' '/discord/config' @{ clientId = $cid; clientSecret = $csec; forceRenew = $true } 32000
    } catch {
        $script:lblDiscLive.Text = "Aviso: $_"
    }
    Update-DiscordLiveUi
})

$btnDiscRefresh.Add_Click({ Update-DiscordLiveUi })
$btnDiscPortal.Add_Click({
    $cid = $script:txtDiscId.Text.Trim()
    $url = if ($cid) { "https://discord.com/developers/applications/$cid/oauth2" } else { 'https://discord.com/developers/applications' }
    try { Start-Process $url } catch {}
})

$btnSpSave.Add_Click({
    $spId = $script:txtSpId.Text.Trim()
    Save-RemoteConfigField @{ spotifyClientId = $spId }
    $script:txtSyncSp.Text = $spId
    $script:txtOneTap.Text = Build-OneTapLink
    $script:tray.ShowBalloonTip(1800, 'App Dock PC', 'Spotify Client ID guardado.', [System.Windows.Forms.ToolTipIcon]::Info)
})
$btnSpDash.Add_Click({ try { Start-Process 'https://developer.spotify.com/dashboard' } catch {} })
$btnCopySpRedir.Add_Click({
    if ($script:txtSpRedir.Text) { [System.Windows.Forms.Clipboard]::SetText($script:txtSpRedir.Text) }
})

# Eventos Tab 2 (Sincronizar dispositivos)
$script:btnDoSync.Add_Click({
    $pass = $script:txtSyncPass.Text
    if (-not $pass -or $pass.Length -lt 4) {
        $script:lblSyncStatus.Text = "Escribe tu contrase${nTil}a de Idea Dock (m${iAc}nimo 4 caracteres)."
        $script:lblSyncStatus.ForeColor = $cAmber
        return
    }
    $script:btnDoSync.Enabled = $false
    $script:lblSyncStatus.Text = 'Cifrando y sincronizando...'
    $script:lblSyncStatus.ForeColor = $cAccent
    $script:form.Refresh()

    try {
        $payload = @{
            pbUrl = $script:txtSyncUrl.Text.Trim()
            pbToken = $script:txtSyncTok.Text.Trim()
            spotifyId = $script:txtSyncSp.Text.Trim()
            appleIcs = $script:txtSyncApple.Text.Trim()
            teamsIcs = $script:txtSyncTeams.Text.Trim()
            password = $pass
            replacePassword = $script:chkSyncReplace.Checked
            gitPush = $script:chkSyncPush.Checked
        } | ConvertTo-Json -Compress

        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = Find-NodeExe
        $psi.Arguments = "`"$($script:syncVaultJs)`" --stdin-json"
        $psi.WorkingDirectory = $script:rootDir
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.RedirectStandardInput = $true
        $psi.RedirectStandardOutput = $true
        $psi.RedirectStandardError = $true
        $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8

        $p = [System.Diagnostics.Process]::Start($psi)
        $sw = New-Object System.IO.StreamWriter($p.StandardInput.BaseStream, (New-Object System.Text.UTF8Encoding($false)))
        $sw.Write($payload)
        $sw.Close()
        $outTxt = $p.StandardOutput.ReadToEnd().Trim()
        $p.WaitForExit(35000) | Out-Null

        if ($outTxt) {
            $res = $outTxt | ConvertFrom-Json
            if ($res.ok) {
                $script:lblSyncStatus.Text = [string]$res.message
                $script:lblSyncStatus.ForeColor = $cGreen
                $script:txtSyncPass.Text = ''
            } else {
                $script:lblSyncStatus.Text = [string]$res.error
                $script:lblSyncStatus.ForeColor = $cRed
            }
        } else {
            $script:lblSyncStatus.Text = 'No se recibió respuesta del asistente de cifrado.'
            $script:lblSyncStatus.ForeColor = $cRed
        }
    } catch {
        $script:lblSyncStatus.Text = "Error: $_"
        $script:lblSyncStatus.ForeColor = $cRed
    } finally {
        $script:btnDoSync.Enabled = $true
    }
})

# Eventos Tab 3 (Apps PC)
$btnAppsRefresh.Add_Click({ Load-AppsListUi })
$btnBrowseExe.Add_Click({
    $dlg = New-Object System.Windows.Forms.OpenFileDialog
    $dlg.Filter = 'Programas (*.exe)|*.exe|Todos los archivos (*.*)|*.*'
    $dlg.Title = 'Seleccionar programa para App Dock PC'
    if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        $script:txtAppTarget.Text = $dlg.FileName
        if (-not $script:txtAppName.Text.Trim()) {
            $script:txtAppName.Text = [System.IO.Path]::GetFileNameWithoutExtension($dlg.FileName)
        }
    }
    $dlg.Dispose()
})

$btnAddApp.Add_Click({
    $nm = $script:txtAppName.Text.Trim()
    $tg = $script:txtAppTarget.Text.Trim()
    if (-not $nm -or -not $tg) {
        $script:lblAppsStatus.Text = 'Escribe nombre y ruta/URI del programa.'
        return
    }
    try {
        $null = Invoke-AgentApi 'POST' '/apps/custom' @{ name = $nm; target = $tg; icon = 'app' } 4000
        $script:txtAppName.Text = ''
        $script:txtAppTarget.Text = ''
        Load-AppsListUi
        $script:lblAppsStatus.Text = "App '$nm' guardada correctamente."
    } catch {
        $script:lblAppsStatus.Text = "Error: $_"
    }
})

$script:btnAppDelete.Add_Click({
    $idx = $script:lstApps.SelectedIndex
    if ($idx -lt 0 -or $idx -ge $script:appsCache.Count) { return }
    $chosen = $script:appsCache[$idx]
    if (-not $chosen.custom) {
        $script:lblAppsStatus.Text = 'Las apps base del sistema no se eliminan desde aqui.'
        return
    }
    try {
        $null = Invoke-AgentApi 'POST' '/apps/custom/delete' @{ id = $chosen.id } 4000
        Load-AppsListUi
    } catch {
        $script:lblAppsStatus.Text = "Error al eliminar: $_"
    }
})

# Eventos de cierre de ventana y bandeja
$script:form.Add_FormClosing({
    param($sender, $e)
    if (-not $script:isExiting -and $e.CloseReason -eq [System.Windows.Forms.CloseReason]::UserClosing) {
        $e.Cancel = $true
        $script:form.Hide()
        $script:tray.ShowBalloonTip(1800, 'App Dock PC', 'Sigue activo en la bandeja del sistema.', [System.Windows.Forms.ToolTipIcon]::Info)
    }
})

$miOpenPanel.Add_Click({ Show-ControlPanel })
$miOpenWeb.Add_Click({ Open-IdeaDockWeb })
$miCopyLink.Add_Click({
    $link = Build-OneTapLink
    [System.Windows.Forms.Clipboard]::SetText($link)
    $script:tray.ShowBalloonTip(2000, 'App Dock PC', 'Enlace 1 toque copiado al portapapeles.', [System.Windows.Forms.ToolTipIcon]::Info)
})
$miExit.Add_Click({ Close-AllAppDock })

$script:tray.ContextMenuStrip = $script:menu
$script:tray.Add_DoubleClick({ Show-ControlPanel })

$script:tickCounter = 0
$script:pollTimer = New-Object System.Windows.Forms.Timer
$script:pollTimer.Interval = 500
$script:pollTimer.Add_Tick({
    if ($script:showEvent.WaitOne(0)) {
        Show-ControlPanel
    }
    $script:tickCounter += 1
    if ($script:tickCounter -ge 10) {
        $script:tickCounter = 0
        Update-TrayAndStatusUi
    }
})

try {
    $startedOk = Start-Agent
    Populate-PanelFields $false
    Update-TrayAndStatusUi
    $script:tray.Visible = $true
    $script:pollTimer.Start()

    if ($Minimized) {
        if ($startedOk) {
            $script:tray.ShowBalloonTip(2000, 'App Dock PC', 'Activo en la bandeja del sistema.', [System.Windows.Forms.ToolTipIcon]::Info)
        }
        [System.Windows.Forms.Application]::Run()
    } else {
        Show-ControlPanel
        [System.Windows.Forms.Application]::Run()
    }
} finally {
    if ($script:pollTimer) { $script:pollTimer.Dispose() }
    if ($script:tray) { $script:tray.Visible = $false; $script:tray.Dispose() }
    if ($script:iconActive) { $script:iconActive.Dispose() }
    if ($script:iconStopped) { $script:iconStopped.Dispose() }
    if ($script:iconWindow) { $script:iconWindow.Dispose() }
    try {
        if ($createdNew) { $script:singleMutex.ReleaseMutex() }
    } catch {}
    $script:showEvent.Dispose()
    $script:singleMutex.Dispose()
}
