param(
    [string]$GenerateIcoOnly = ''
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

        # Simbolo central: pantalla dock horizontal + barra inferior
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

        # Pill/dock base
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
            # ICONDIR header (6 bytes)
            $bw.Write([UInt16]0)
            $bw.Write([UInt16]1)
            $bw.Write([UInt16]1)
            # ICONDIRENTRY (16 bytes)
            $bw.Write([Byte]$size)
            $bw.Write([Byte]$size)
            $bw.Write([Byte]0)
            $bw.Write([Byte]0)
            $bw.Write([UInt16]1)
            $bw.Write([UInt16]32)
            $bw.Write([UInt32]$pngBytes.Length)
            $bw.Write([UInt32]22)
            # PNG payload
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
if (-not $createdNew) {
    exit 0
}

$script:agentDir = $PSScriptRoot
$script:rootDir = Split-Path -Parent $script:agentDir
$script:agentJs = Join-Path $script:agentDir 'phonebox-agent.js'
$script:remoteCfgPath = Join-Path $script:agentDir '.remote-config.json'
$script:vbsPath = Join-Path $script:agentDir 'start-hidden.vbs'
$script:icoPath = Join-Path $script:agentDir 'app-dock.ico'
$script:tokenBatPath = Join-Path $script:rootDir 'renovar-spotify-discord.bat'
$script:startupLnkPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'App Dock PC.lnk'
$script:port = 8765
$script:agentProc = $null
$script:currentActiveState = $null

$oAcute = [char]0x00F3
$iAcute = [char]0x00ED
$midDot = [char]0x00B7

function New-DockTrayIcon([bool]$Active) {
    $bmp = New-DockBitmap -Size 32 -Active $Active -IncludeStatusDot $true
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

$script:iconActive = New-DockTrayIcon -Active $true
$script:iconStopped = New-DockTrayIcon -Active $false

function Read-RemoteConfig {
    $res = @{ phoneboxToken = ''; githubPagesUrl = '' }
    try {
        if (Test-Path $script:remoteCfgPath) {
            $raw = Get-Content -Raw -Path $script:remoteCfgPath -Encoding UTF8 | ConvertFrom-Json
            if ($raw.phoneboxToken) { $res.phoneboxToken = ([string]$raw.phoneboxToken).Trim() }
            if ($raw.githubPagesUrl) { $res.githubPagesUrl = ([string]$raw.githubPagesUrl).Trim() }
        }
    } catch {}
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

function Get-TailscaleHttpsUrl {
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
                if ($dns) { return "https://$dns" }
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
        Start-Sleep -Milliseconds 350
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
    $escapedUrl = [Uri]::EscapeDataString($pbUrl)
    if ($cfg.phoneboxToken) {
        $escapedTok = [Uri]::EscapeDataString($cfg.phoneboxToken)
        return "${baseWeb}#pb_url=${escapedUrl}&pb_token=${escapedTok}"
    }
    return "${baseWeb}#pb_url=${escapedUrl}"
}

function Open-IdeaDockWeb {
    $cfg = Read-RemoteConfig
    $url = if ($cfg.githubPagesUrl) { $cfg.githubPagesUrl } else { "http://localhost:$($script:port)/" }
    try { Start-Process $url } catch {}
}

$script:tray = New-Object System.Windows.Forms.NotifyIcon
$script:menu = New-Object System.Windows.Forms.ContextMenuStrip

$miStatus = New-Object System.Windows.Forms.ToolStripMenuItem
$miStatus.Enabled = $false
$miStatus.Font = New-Object System.Drawing.Font($miStatus.Font, [System.Drawing.FontStyle]::Bold)

$miOpenWeb = New-Object System.Windows.Forms.ToolStripMenuItem("Abrir Idea Dock en el navegador")
$miCopyLink = New-Object System.Windows.Forms.ToolStripMenuItem("Copiar enlace 1 toque para el m${oAcute}vil")
$miShowInfo = New-Object System.Windows.Forms.ToolStripMenuItem("Ver URL HTTPS y Token...")

$miToggleAgent = New-Object System.Windows.Forms.ToolStripMenuItem("Detener agente PC")
$miRestartAgent = New-Object System.Windows.Forms.ToolStripMenuItem("Reiniciar agente PC")

$miConfigTokens = New-Object System.Windows.Forms.ToolStripMenuItem("Configurar Spotify / Discord...")
$miOpenFolder = New-Object System.Windows.Forms.ToolStripMenuItem("Abrir carpeta de Idea Dock")
$miStartup = New-Object System.Windows.Forms.ToolStripMenuItem("Iniciar con Windows")

$miExit = New-Object System.Windows.Forms.ToolStripMenuItem("Salir (cerrar App Dock PC)")

[void]$script:menu.Items.Add($miStatus)
[void]$script:menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$script:menu.Items.Add($miOpenWeb)
[void]$script:menu.Items.Add($miCopyLink)
[void]$script:menu.Items.Add($miShowInfo)
[void]$script:menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$script:menu.Items.Add($miToggleAgent)
[void]$script:menu.Items.Add($miRestartAgent)
[void]$script:menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$script:menu.Items.Add($miConfigTokens)
[void]$script:menu.Items.Add($miOpenFolder)
[void]$script:menu.Items.Add($miStartup)
[void]$script:menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$script:menu.Items.Add($miExit)

function Update-TrayUiState {
    $isActive = Test-PortOpen $script:port
    $miStartup.Checked = (Test-Path $script:startupLnkPath)

    if ($script:currentActiveState -ne $isActive) {
        $script:currentActiveState = $isActive
        $script:tray.Icon = if ($isActive) { $script:iconActive } else { $script:iconStopped }
    }

    if ($isActive) {
        $miStatus.Text = "App Dock PC $midDot Activo ($($script:port))"
        $miToggleAgent.Text = "Detener agente PC"
        $script:tray.Text = "App Dock PC $midDot Activo"
    } else {
        $miStatus.Text = "App Dock PC $midDot Detenido"
        $miToggleAgent.Text = "Iniciar agente PC"
        $script:tray.Text = "App Dock PC $midDot Detenido"
    }
}

$miOpenWeb.Add_Click({ Open-IdeaDockWeb })

$miCopyLink.Add_Click({
    try {
        $link = Build-OneTapLink
        [System.Windows.Forms.Clipboard]::SetText($link)
        $script:tray.ShowBalloonTip(2500, "App Dock PC", "Enlace 1 toque copiado al portapapeles.", [System.Windows.Forms.ToolTipIcon]::Info)
    } catch {
        $script:tray.ShowBalloonTip(2500, "App Dock PC", "No se pudo copiar el enlace.", [System.Windows.Forms.ToolTipIcon]::Warning)
    }
})

$miShowInfo.Add_Click({
    $cfg = Read-RemoteConfig
    $tsUrl = Get-TailscaleHttpsUrl
    $isUp = Test-PortOpen $script:port
    $lines = @(
        "Estado: $(if ($isUp) { 'Activo' } else { 'Detenido' })",
        "Local: http://localhost:$($script:port)",
        "Tailscale HTTPS: $(if ($tsUrl) { $tsUrl } else { '(No detectado o desconectado)' })",
        "Token: $(if ($cfg.phoneboxToken) { $cfg.phoneboxToken } else { '(Sin token)' })"
    )
    [System.Windows.Forms.MessageBox]::Show(($lines -join "`r`n"), "App Dock PC $midDot Conexi${oAcute}n", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Information) | Out-Null
})

$miToggleAgent.Add_Click({
    if (Test-PortOpen $script:port) {
        Stop-Agent -StopExternal $true
        $script:tray.ShowBalloonTip(2000, "App Dock PC", "Agente detenido.", [System.Windows.Forms.ToolTipIcon]::Info)
    } else {
        $ok = Start-Agent
        $msg = if ($ok) { "Agente iniciado en segundo plano." } else { "No se pudo iniciar el agente." }
        $script:tray.ShowBalloonTip(2000, "App Dock PC", $msg, [System.Windows.Forms.ToolTipIcon]::Info)
    }
    Update-TrayUiState
})

$miRestartAgent.Add_Click({
    Stop-Agent -StopExternal $true
    Start-Sleep -Milliseconds 350
    $ok = Start-Agent
    $msg = if ($ok) { "Agente reiniciado." } else { "Error al reiniciar el agente." }
    $script:tray.ShowBalloonTip(2000, "App Dock PC", $msg, [System.Windows.Forms.ToolTipIcon]::Info)
    Update-TrayUiState
})

$miConfigTokens.Add_Click({
    if (Test-Path $script:tokenBatPath) {
        try { Start-Process -FilePath $script:tokenBatPath -WorkingDirectory $script:rootDir } catch {}
    }
})

$miOpenFolder.Add_Click({
    try { Start-Process 'explorer.exe' -ArgumentList "`"$($script:rootDir)`"" } catch {}
})

$miStartup.Add_Click({
    if (Test-Path $script:startupLnkPath) {
        try { Remove-Item -Path $script:startupLnkPath -Force } catch {}
        $script:tray.ShowBalloonTip(2000, "App Dock PC", "Inicio autom${oAcute}tico con Windows desactivado.", [System.Windows.Forms.ToolTipIcon]::Info)
    } else {
        try {
            $ws = New-Object -ComObject WScript.Shell
            $sc = $ws.CreateShortcut($script:startupLnkPath)
            $sc.TargetPath = 'wscript.exe'
            $sc.Arguments = "`"$($script:vbsPath)`""
            $sc.WorkingDirectory = $script:rootDir
            $sc.Description = 'App Dock PC en bandeja del sistema'
            if (Test-Path $script:icoPath) {
                $sc.IconLocation = "$($script:icoPath),0"
            }
            $sc.Save()
            $script:tray.ShowBalloonTip(2000, "App Dock PC", "Inicio autom${oAcute}tico activado en segundo plano.", [System.Windows.Forms.ToolTipIcon]::Info)
        } catch {}
    }
    Update-TrayUiState
})

$miExit.Add_Click({
    if ($script:pollTimer) {
        $script:pollTimer.Stop()
        $script:pollTimer.Dispose()
    }
    Stop-Agent -StopExternal $false
    $script:tray.Visible = $false
    $script:tray.Dispose()
    [System.Windows.Forms.Application]::Exit()
})

$script:tray.ContextMenuStrip = $script:menu
$script:tray.Add_MouseClick({
    param($sender, $e)
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) {
        try {
            $showMethod = $script:tray.GetType().GetMethod('ShowContextMenu', [System.Reflection.BindingFlags]'Instance,NonPublic')
            if ($showMethod) { $showMethod.Invoke($script:tray, $null) }
        } catch {}
    }
})
$script:tray.Add_DoubleClick({ Open-IdeaDockWeb })

$script:pollTimer = New-Object System.Windows.Forms.Timer
$script:pollTimer.Interval = 5000
$script:pollTimer.Add_Tick({ Update-TrayUiState })

try {
    $startedOk = Start-Agent
    Update-TrayUiState
    $script:tray.Visible = $true
    if ($startedOk) {
        $script:tray.ShowBalloonTip(2500, "App Dock PC", "Activo en la bandeja del sistema (sin ventana).", [System.Windows.Forms.ToolTipIcon]::Info)
    } else {
        $script:tray.ShowBalloonTip(2500, "App Dock PC", "Bandeja lista. Haz clic en el icono para iniciar o gestionar.", [System.Windows.Forms.ToolTipIcon]::Info)
    }
    $script:pollTimer.Start()
    [System.Windows.Forms.Application]::Run()
} finally {
    if ($script:pollTimer) { $script:pollTimer.Dispose() }
    if ($script:tray) { $script:tray.Visible = $false; $script:tray.Dispose() }
    if ($script:iconActive) { $script:iconActive.Dispose() }
    if ($script:iconStopped) { $script:iconStopped.Dispose() }
    try {
        if ($createdNew) { $script:singleMutex.ReleaseMutex() }
    } catch {}
    $script:singleMutex.Dispose()
}
