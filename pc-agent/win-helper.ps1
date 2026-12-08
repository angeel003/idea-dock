[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime

$nativeCode = @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

public class AppVolumeResult {
    public bool ok;
    public bool found;
    public string processName;
    public int volume;
    public bool muted;
    public string error;
}

public class MasterVolumeResult {
    public bool ok;
    public int volume;
    public bool muted;
    public string error;
}

public class AudioSessionInfo {
    public string id;
    public string name;
    public int volume;
    public bool muted;
}

public class AudioMixerResult {
    public bool ok;
    public int masterVolume;
    public bool masterMuted;
    public List<AudioSessionInfo> sessions;
    public string error;
}

public class DiskBatterySample {
    public int activePercent;
    public double readMBs;
    public double writeMBs;
    public bool batteryPresent;
    public int batteryPercent;
    public bool batteryCharging;
}

public static class PhoneBoxNative {
    [DllImport("user32.dll")]
    public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    public static void SendMediaKey(byte vk) {
        keybd_event(vk, 0, 0, UIntPtr.Zero);
        keybd_event(vk, 0, 2, UIntPtr.Zero);
    }

    public static void SendHotkey(byte[] vks) {
        if (vks == null || vks.Length == 0) return;
        for (int i = 0; i < vks.Length; i++) {
            keybd_event(vks[i], 0, 0, UIntPtr.Zero);
        }
        System.Threading.Thread.Sleep(35);
        for (int i = vks.Length - 1; i >= 0; i--) {
            keybd_event(vks[i], 0, 2, UIntPtr.Zero);
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SYSTEM_POWER_STATUS {
        public byte ACLineStatus;
        public byte BatteryFlag;
        public byte BatteryLifePercent;
        public byte SystemStatusFlag;
        public int BatteryLifeTime;
        public int BatteryFullLifeTime;
    }

    [DllImport("kernel32.dll")]
    private static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS sps);

    [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
    private static extern uint PdhOpenQuery(string szDataSource, IntPtr dwUserData, out IntPtr phQuery);

    [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
    private static extern uint PdhAddEnglishCounter(IntPtr hQuery, string szFullCounterPath, IntPtr dwUserData, out IntPtr phCounter);

    [DllImport("pdh.dll")]
    private static extern uint PdhCollectQueryData(IntPtr hQuery);

    [DllImport("pdh.dll")]
    private static extern uint PdhGetFormattedCounterValue(IntPtr hCounter, uint dwFormat, out uint lpdwType, out PDH_FMT_COUNTERVALUE pValue);

    [StructLayout(LayoutKind.Explicit)]
    private struct PDH_FMT_COUNTERVALUE {
        [FieldOffset(0)] public uint CStatus;
        [FieldOffset(8)] public double doubleValue;
    }

    private static IntPtr pdhQuery = IntPtr.Zero;
    private static IntPtr pdhDiskPct = IntPtr.Zero;
    private static IntPtr pdhDiskRead = IntPtr.Zero;
    private static IntPtr pdhDiskWrite = IntPtr.Zero;
    private static bool pdhReady = false;

    public static void InitPdh() {
        try {
            if (PdhOpenQuery(null, IntPtr.Zero, out pdhQuery) == 0) {
                uint s1 = PdhAddEnglishCounter(pdhQuery, "\\PhysicalDisk(_Total)\\% Disk Time", IntPtr.Zero, out pdhDiskPct);
                uint s2 = PdhAddEnglishCounter(pdhQuery, "\\PhysicalDisk(_Total)\\Disk Read Bytes/sec", IntPtr.Zero, out pdhDiskRead);
                uint s3 = PdhAddEnglishCounter(pdhQuery, "\\PhysicalDisk(_Total)\\Disk Write Bytes/sec", IntPtr.Zero, out pdhDiskWrite);
                if (s1 == 0 && s2 == 0 && s3 == 0) {
                    PdhCollectQueryData(pdhQuery);
                    pdhReady = true;
                }
            }
        } catch {
            pdhReady = false;
        }
    }

    public static DiskBatterySample SampleDiskAndBattery() {
        var res = new DiskBatterySample();
        if (pdhReady) {
            try {
                PdhCollectQueryData(pdhQuery);
                uint t;
                PDH_FMT_COUNTERVALUE v1, v2, v3;
                if (PdhGetFormattedCounterValue(pdhDiskPct, 0x00000200, out t, out v1) == 0 && v1.CStatus == 0) {
                    res.activePercent = Math.Min(100, Math.Max(0, (int)Math.Round(v1.doubleValue)));
                }
                if (PdhGetFormattedCounterValue(pdhDiskRead, 0x00000200, out t, out v2) == 0 && v2.CStatus == 0) {
                    res.readMBs = Math.Max(0, Math.Round(v2.doubleValue / 1048576.0, 2));
                }
                if (PdhGetFormattedCounterValue(pdhDiskWrite, 0x00000200, out t, out v3) == 0 && v3.CStatus == 0) {
                    res.writeMBs = Math.Max(0, Math.Round(v3.doubleValue / 1048576.0, 2));
                }
            } catch {}
        }

        SYSTEM_POWER_STATUS sps;
        if (GetSystemPowerStatus(out sps)) {
            bool hasBat = (sps.BatteryFlag != 128 && sps.BatteryFlag != 255 && sps.BatteryLifePercent <= 100);
            res.batteryPresent = hasBat;
            res.batteryPercent = hasBat ? (int)sps.BatteryLifePercent : 0;
            res.batteryCharging = (sps.ACLineStatus == 1);
        }
        return res;
    }

    [Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"), ComImport]
    private class MMDeviceEnumerator {}

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator {
        int NotImpl1();
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice {
        [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionManager2 {
        int NotImpl1();
        int NotImpl2();
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
    }

    [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionEnumerator {
        [PreserveSig] int GetCount(out int SessionCount);
        [PreserveSig] int GetSession(int SessionCount, out IAudioSessionControl Session);
    }

    [Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl {
        int NotImpl1(); int NotImpl2(); int NotImpl3(); int NotImpl4();
        int NotImpl5(); int NotImpl6(); int NotImpl7(); int NotImpl8(); int NotImpl9();
    }

    [Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl2 {
        int NotImpl0(); int NotImpl1(); int NotImpl2(); int NotImpl3(); int NotImpl4();
        int NotImpl5(); int NotImpl6(); int NotImpl7(); int NotImpl8();
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetProcessId(out uint pRetVal);
    }

    [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISimpleAudioVolume {
        [PreserveSig] int SetMasterVolume(float fLevel, ref Guid EventContext);
        [PreserveSig] int GetMasterVolume(out float pfLevel);
        [PreserveSig] int SetMute(bool bMute, ref Guid EventContext);
        [PreserveSig] int GetMute(out bool pbMute);
    }

    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume {
        int NotImpl0();
        int NotImpl1();
        int NotImpl2();
        int NotImpl3();
        [PreserveSig] int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
        int NotImpl5();
        [PreserveSig] int GetMasterVolumeLevelScalar(out float pfLevel);
        int NotImpl7();
        int NotImpl8();
        int NotImpl9();
        int NotImpl10();
        [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
        [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    }

    private static List<string> BuildAliases(string appHint) {
        var list = new List<string>();
        if (string.IsNullOrWhiteSpace(appHint)) return list;
        string clean = appHint.Trim().ToLowerInvariant();
        if (clean.EndsWith(".exe")) clean = clean.Substring(0, clean.Length - 4);
        list.Add(clean);
        if (clean.Contains("spotify")) list.Add("spotify");
        if (clean.Contains("msedge") || clean.Contains("edge")) list.Add("msedge");
        if (clean.Contains("chrome")) list.Add("chrome");
        if (clean.Contains("firefox")) list.Add("firefox");
        if (clean.Contains("brave")) list.Add("brave");
        if (clean.Contains("opera")) list.Add("opera");
        if (clean.Contains("vlc")) list.Add("vlc");
        if (clean.Contains("applemusic")) list.Add("applemusic");
        if (clean.Contains("zunemusic") || clean.Contains("music.ui")) list.Add("music.ui");
        return list;
    }

    private static bool MatchesApp(string procName, string sessionId, List<string> aliases) {
        if (string.IsNullOrEmpty(procName) || aliases.Count == 0) return false;
        string p = procName.ToLowerInvariant();
        string sid = (sessionId ?? "").ToLowerInvariant();
        foreach (string a in aliases) {
            if (a.Length < 2) continue;
            if (p.Equals(a, StringComparison.OrdinalIgnoreCase)) return true;
            if (p.Contains(a) || (p.Length >= 3 && a.Contains(p))) return true;
            if (!string.IsNullOrEmpty(sid) && sid.Contains(a)) return true;
        }
        return false;
    }

    private static AppVolumeResult Operate(string appHint, string mode, float value) {
        var res = new AppVolumeResult { ok = false, found = false, processName = "", volume = 100, muted = false, error = "" };
        var aliases = BuildAliases(appHint);
        if (aliases.Count == 0) {
            res.error = "No hay ninguna app de música activa.";
            return res;
        }

        IMMDeviceEnumerator enumerator = null;
        IMMDevice speakers = null;
        IAudioSessionManager2 mgr = null;
        IAudioSessionEnumerator sessionEnum = null;

        try {
            enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
            int hr = enumerator.GetDefaultAudioEndpoint(0, 1, out speakers);
            if (hr != 0 || speakers == null) {
                res.error = "No se encontró salida de audio predeterminada.";
                return res;
            }

            Guid iid = typeof(IAudioSessionManager2).GUID;
            object o;
            hr = speakers.Activate(ref iid, 0, IntPtr.Zero, out o);
            if (hr != 0 || o == null) {
                res.error = "No se pudo abrir el mezclador de sesiones de audio.";
                return res;
            }
            mgr = (IAudioSessionManager2)o;
            mgr.GetSessionEnumerator(out sessionEnum);
            int count = 0;
            sessionEnum.GetCount(out count);

            Guid ctx = Guid.Empty;
            bool anyFound = false;
            int outVol = 100;
            bool outMuted = false;
            string outProc = "";

            for (int i = 0; i < count; i++) {
                IAudioSessionControl ctl = null;
                try {
                    sessionEnum.GetSession(i, out ctl);
                    var ctl2 = ctl as IAudioSessionControl2;
                    var vol = ctl as ISimpleAudioVolume;
                    if (ctl2 == null || vol == null) continue;

                    uint pid = 0;
                    ctl2.GetProcessId(out pid);
                    if (pid == 0) continue;

                    string procName = "";
                    try { procName = Process.GetProcessById((int)pid).ProcessName; } catch { continue; }
                    string sid = "";
                    try { ctl2.GetSessionIdentifier(out sid); } catch {}

                    if (!MatchesApp(procName, sid, aliases)) continue;

                    float curLevel = 1.0f;
                    bool curMuted = false;
                    vol.GetMasterVolume(out curLevel);
                    vol.GetMute(out curMuted);

                    if (mode == "delta") {
                        float next = Math.Max(0.0f, Math.Min(1.0f, curLevel + value));
                        vol.SetMasterVolume(next, ref ctx);
                        if (next > 0.0f && curMuted) {
                            vol.SetMute(false, ref ctx);
                            curMuted = false;
                        }
                        curLevel = next;
                    } else if (mode == "set") {
                        float next = Math.Max(0.0f, Math.Min(1.0f, value));
                        vol.SetMasterVolume(next, ref ctx);
                        if (next > 0.0f && curMuted) {
                            vol.SetMute(false, ref ctx);
                            curMuted = false;
                        }
                        curLevel = next;
                    } else if (mode == "mute_toggle") {
                        bool nextMute = !curMuted;
                        vol.SetMute(nextMute, ref ctx);
                        curMuted = nextMute;
                    }

                    if (!anyFound) {
                        anyFound = true;
                        outProc = procName;
                        outVol = (int)Math.Round(curLevel * 100.0f);
                        outMuted = curMuted;
                    }
                } finally {
                    if (ctl != null) Marshal.ReleaseComObject(ctl);
                }
            }

            if (!anyFound) {
                res.error = "No hay sesión de audio activa para " + appHint + ".";
                return res;
            }

            res.ok = true;
            res.found = true;
            res.processName = outProc;
            res.volume = outVol;
            res.muted = outMuted;
            return res;
        } catch (Exception ex) {
            res.error = ex.Message;
            return res;
        } finally {
            if (sessionEnum != null) Marshal.ReleaseComObject(sessionEnum);
            if (mgr != null) Marshal.ReleaseComObject(mgr);
            if (speakers != null) Marshal.ReleaseComObject(speakers);
            if (enumerator != null) Marshal.ReleaseComObject(enumerator);
        }
    }

    public static AppVolumeResult GetAppVolume(string appHint) {
        return Operate(appHint, "get", 0.0f);
    }

    public static AppVolumeResult AdjustAppVolume(string appHint, string mode, float value) {
        return Operate(appHint, mode, value);
    }

    private static string FormatFriendlyAppName(string procName) {
        if (string.IsNullOrWhiteSpace(procName)) return "App";
        string low = procName.Trim().ToLowerInvariant();
        if (low == "spotify") return "Spotify";
        if (low == "msedge") return "Edge";
        if (low == "chrome") return "Chrome";
        if (low == "discord" || low == "discordptb" || low == "discordcanary") return "Discord";
        if (low == "firefox") return "Firefox";
        if (low == "brave") return "Brave";
        if (low == "opera") return "Opera";
        if (low == "vlc") return "VLC";
        if (low == "steam" || low == "steamwebhelper") return "Steam";
        if (low == "music.ui") return "Reproductor";
        if (low == "applemusic") return "Apple Music";
        if (procName.Length == 1) return procName.ToUpperInvariant();
        return char.ToUpperInvariant(procName[0]) + procName.Substring(1);
    }

    public static MasterVolumeResult OperateMaster(string mode, float value) {
        var res = new MasterVolumeResult { ok = false, volume = 100, muted = false, error = "" };
        IMMDeviceEnumerator enumerator = null;
        IMMDevice speakers = null;
        IAudioEndpointVolume endpoint = null;

        try {
            enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
            int hr = enumerator.GetDefaultAudioEndpoint(0, 1, out speakers);
            if (hr != 0 || speakers == null) {
                res.error = "No se encontró salida de audio predeterminada.";
                return res;
            }

            Guid iid = typeof(IAudioEndpointVolume).GUID;
            object o;
            hr = speakers.Activate(ref iid, 0, IntPtr.Zero, out o);
            if (hr != 0 || o == null) {
                res.error = "No se pudo abrir el control de volumen general.";
                return res;
            }
            endpoint = (IAudioEndpointVolume)o;

            float curLevel = 1.0f;
            bool curMuted = false;
            endpoint.GetMasterVolumeLevelScalar(out curLevel);
            endpoint.GetMute(out curMuted);

            Guid ctx = Guid.Empty;
            if (mode == "delta") {
                float next = Math.Max(0.0f, Math.Min(1.0f, curLevel + value));
                endpoint.SetMasterVolumeLevelScalar(next, ref ctx);
                if (next > 0.0f && curMuted) {
                    endpoint.SetMute(false, ref ctx);
                    curMuted = false;
                }
                curLevel = next;
            } else if (mode == "set") {
                float next = Math.Max(0.0f, Math.Min(1.0f, value));
                endpoint.SetMasterVolumeLevelScalar(next, ref ctx);
                if (next > 0.0f && curMuted) {
                    endpoint.SetMute(false, ref ctx);
                    curMuted = false;
                }
                curLevel = next;
            } else if (mode == "mute_toggle") {
                bool nextMute = !curMuted;
                endpoint.SetMute(nextMute, ref ctx);
                curMuted = nextMute;
            }

            res.ok = true;
            res.volume = (int)Math.Round(curLevel * 100.0f);
            res.muted = curMuted;
            return res;
        } catch (Exception ex) {
            res.error = ex.Message;
            return res;
        } finally {
            if (endpoint != null) Marshal.ReleaseComObject(endpoint);
            if (speakers != null) Marshal.ReleaseComObject(speakers);
            if (enumerator != null) Marshal.ReleaseComObject(enumerator);
        }
    }

    public static AudioMixerResult GetAudioMixer() {
        var res = new AudioMixerResult {
            ok = false,
            masterVolume = 100,
            masterMuted = false,
            sessions = new List<AudioSessionInfo>(),
            error = ""
        };
        IMMDeviceEnumerator enumerator = null;
        IMMDevice speakers = null;
        IAudioEndpointVolume endpoint = null;
        IAudioSessionManager2 mgr = null;
        IAudioSessionEnumerator sessionEnum = null;

        try {
            enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
            int hr = enumerator.GetDefaultAudioEndpoint(0, 1, out speakers);
            if (hr != 0 || speakers == null) {
                res.error = "No se encontró salida de audio predeterminada.";
                return res;
            }

            Guid iidEp = typeof(IAudioEndpointVolume).GUID;
            object oEp;
            hr = speakers.Activate(ref iidEp, 0, IntPtr.Zero, out oEp);
            if (hr == 0 && oEp != null) {
                endpoint = (IAudioEndpointVolume)oEp;
                float masterLvl = 1.0f;
                bool masterMut = false;
                endpoint.GetMasterVolumeLevelScalar(out masterLvl);
                endpoint.GetMute(out masterMut);
                res.masterVolume = (int)Math.Round(masterLvl * 100.0f);
                res.masterMuted = masterMut;
            }

            Guid iidMgr = typeof(IAudioSessionManager2).GUID;
            object oMgr;
            hr = speakers.Activate(ref iidMgr, 0, IntPtr.Zero, out oMgr);
            if (hr == 0 && oMgr != null) {
                mgr = (IAudioSessionManager2)oMgr;
                mgr.GetSessionEnumerator(out sessionEnum);
                int count = 0;
                sessionEnum.GetCount(out count);

                var byProc = new Dictionary<string, AudioSessionInfo>(StringComparer.OrdinalIgnoreCase);
                for (int i = 0; i < count; i++) {
                    IAudioSessionControl ctl = null;
                    try {
                        sessionEnum.GetSession(i, out ctl);
                        var ctl2 = ctl as IAudioSessionControl2;
                        var vol = ctl as ISimpleAudioVolume;
                        if (ctl2 == null || vol == null) continue;

                        uint pid = 0;
                        ctl2.GetProcessId(out pid);
                        if (pid == 0) continue;

                        string procName = "";
                        try { procName = Process.GetProcessById((int)pid).ProcessName; } catch { continue; }
                        if (string.IsNullOrWhiteSpace(procName)) continue;

                        string key = procName.ToLowerInvariant();
                        if (byProc.ContainsKey(key)) continue;

                        float curLevel = 1.0f;
                        bool curMuted = false;
                        vol.GetMasterVolume(out curLevel);
                        vol.GetMute(out curMuted);

                        byProc[key] = new AudioSessionInfo {
                            id = procName,
                            name = FormatFriendlyAppName(procName),
                            volume = (int)Math.Round(curLevel * 100.0f),
                            muted = curMuted
                        };
                    } finally {
                        if (ctl != null) Marshal.ReleaseComObject(ctl);
                    }
                }

                res.sessions.AddRange(byProc.Values);
                res.sessions.Sort((a, b) => string.Compare(a.name, b.name, StringComparison.OrdinalIgnoreCase));
            }

            res.ok = true;
            return res;
        } catch (Exception ex) {
            res.error = ex.Message;
            return res;
        } finally {
            if (sessionEnum != null) Marshal.ReleaseComObject(sessionEnum);
            if (mgr != null) Marshal.ReleaseComObject(mgr);
            if (endpoint != null) Marshal.ReleaseComObject(endpoint);
            if (speakers != null) Marshal.ReleaseComObject(speakers);
            if (enumerator != null) Marshal.ReleaseComObject(enumerator);
        }
    }
}
"@

Add-Type -TypeDefinition $nativeCode
[PhoneBoxNative]::InitPdh()

[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime] | Out-Null

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]
$asStreamMethod = [System.IO.WindowsRuntimeStreamExtensions].GetMethod(
    'AsStream',
    [type[]]@([Windows.Storage.Streams.IRandomAccessStream])
)

function AwaitOp($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
}

function Normalize-AppName($raw) {
    if ([string]::IsNullOrWhiteSpace($raw)) { return '' }
    $s = [string]$raw
    if ($s.Contains('!')) { $s = $s.Split('!')[-1] }
    return ($s -replace '\.exe$', '').Trim()
}

$script:protectedProcs = @(
    'system', 'idle', 'registry', 'smss', 'csrss', 'wininit', 'winlogon',
    'services', 'lsass', 'fontdrvhost', 'dwm', 'memory compression', 'sihost', 'lsaiso'
)

$script:cachedDrives = @()
$script:cachedDrivesAt = [DateTime]::MinValue
$script:cachedWifi = @{ ssid = ''; signalPercent = $null }
$script:cachedWifiAt = [DateTime]::MinValue
$script:prevNetStats = @{}
$script:prevNetAt = [DateTime]::MinValue
$script:cachedVideoControllers = @()
$script:cachedVideoControllersAt = [DateTime]::MinValue

function Write-JsonLine($obj) {
    $json = $obj | ConvertTo-Json -Compress -Depth 6
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
    if ([string]::IsNullOrWhiteSpace($line)) { continue }
    $reqId = $null
    try {
        $req = $line | ConvertFrom-Json
        $reqId = $req.id
        $cmd = [string]$req.cmd

        if ($cmd -eq 'ping') {
            Write-JsonLine @{ id = $reqId; ok = $true }
            continue
        }

        if ($cmd -eq 'media_key') {
            $vk = [byte]$req.vk
            [PhoneBoxNative]::SendMediaKey($vk)
            Write-JsonLine @{ id = $reqId; ok = $true }
            continue
        }

        if ($cmd -eq 'app_volume') {
            $appHint = [string]$req.app
            $mode = [string]$req.mode
            $val = [float]$req.value
            $volRes = [PhoneBoxNative]::AdjustAppVolume($appHint, $mode, $val)
            Write-JsonLine @{
                id = $reqId
                ok = $volRes.ok
                found = $volRes.found
                processName = $volRes.processName
                volume = $volRes.volume
                muted = $volRes.muted
                error = $volRes.error
            }
            continue
        }

        if ($cmd -eq 'audio_mixer') {
            $mix = [PhoneBoxNative]::GetAudioMixer()
            $sessList = @()
            foreach ($s in $mix.sessions) {
                $sessList += @{
                    id = $s.id
                    name = $s.name
                    volume = $s.volume
                    muted = $s.muted
                }
            }
            Write-JsonLine @{
                id = $reqId
                ok = $mix.ok
                master = @{
                    volume = $mix.masterVolume
                    muted = $mix.masterMuted
                }
                sessions = $sessList
                error = $mix.error
            }
            continue
        }

        if ($cmd -eq 'master_volume') {
            $mode = [string]$req.mode
            $val = [float]$req.value
            $mRes = [PhoneBoxNative]::OperateMaster($mode, $val)
            Write-JsonLine @{
                id = $reqId
                ok = $mRes.ok
                volume = $mRes.volume
                muted = $mRes.muted
                error = $mRes.error
            }
            continue
        }

        if ($cmd -eq 'media_seek') {
            $posSec = [math]::Max(0, [double]$req.positionSec)
            $supported = $false
            try {
                $mgr = AwaitOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
                $session = $mgr.GetCurrentSession()
                if ($null -ne $session) {
                    $ticks = [long]([math]::Round($posSec * 10000000))
                    $supported = [bool](AwaitOp ($session.TryChangePlaybackPositionAsync($ticks)) ([bool]))
                }
            } catch {
                $supported = $false
            }
            Write-JsonLine @{
                id = $reqId
                ok = $true
                supported = $supported
                positionSec = $posSec
            }
            continue
        }

        if ($cmd -eq 'media') {
            $mgr = AwaitOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
            $session = $mgr.GetCurrentSession()
            if ($null -eq $session) {
                Write-JsonLine @{ id = $reqId; ok = $true; active = $false; status = 'Closed' }
                continue
            }
            $props = AwaitOp ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
            $pb = $session.GetPlaybackInfo()
            $posSec = 0
            $durSec = 0
            try {
                $tl = $session.GetTimelineProperties()
                if ($null -ne $tl) {
                    $posSec = [math]::Max(0, [math]::Floor($tl.Position.TotalSeconds))
                    $durSec = [math]::Max(0, [math]::Floor($tl.EndTime.TotalSeconds))
                }
            } catch {}

            $rawApp = [string]$session.SourceAppUserModelId
            $appClean = Normalize-AppName $rawApp
            $volInfo = [PhoneBoxNative]::GetAppVolume($(if ($appClean) { $appClean } else { $rawApp }))

            Write-JsonLine @{
                id = $reqId
                ok = $true
                active = $true
                title = [string]$props.Title
                artist = [string]$props.Artist
                album = [string]$props.AlbumTitle
                status = $pb.PlaybackStatus.ToString()
                app = $appClean
                rawApp = $rawApp
                hasThumb = ($null -ne $props.Thumbnail)
                positionSec = $posSec
                durationSec = $durSec
                appAudioFound = $volInfo.found
                appProcessName = $volInfo.processName
                appVolume = $volInfo.volume
                appMuted = $volInfo.muted
            }
            continue
        }

        if ($cmd -eq 'artwork') {
            $mgr = AwaitOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
            $session = $mgr.GetCurrentSession()
            if ($null -eq $session) {
                Write-JsonLine @{ id = $reqId; ok = $false; error = 'no_session' }
                continue
            }
            $props = AwaitOp ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
            if ($null -eq $props.Thumbnail) {
                Write-JsonLine @{ id = $reqId; ok = $false; error = 'no_thumb' }
                continue
            }
            $winrtStream = AwaitOp ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
            $netStream = $asStreamMethod.Invoke($null, @($winrtStream))
            $ms = New-Object System.IO.MemoryStream
            $netStream.CopyTo($ms)
            $bytes = $ms.ToArray()
            $ct = if ($winrtStream.ContentType) { $winrtStream.ContentType } else { 'image/png' }
            $ms.Dispose()
            $netStream.Dispose()
            Write-JsonLine @{
                id = $reqId
                ok = $true
                contentType = $ct
                base64 = [Convert]::ToBase64String($bytes)
            }
            continue
        }

        if ($cmd -eq 'processes') {
            $procs = @(Get-Process | ForEach-Object {
                [PSCustomObject]@{
                    pid = $_.Id
                    name = $_.ProcessName
                    memMB = [math]::Round($_.WorkingSet64 / 1MB, 1)
                    cpuSec = if ($null -ne $_.CPU) { [math]::Round([double]$_.CPU, 2) } else { 0 }
                    title = if ($_.MainWindowTitle) { $_.MainWindowTitle } else { '' }
                }
            })
            Write-JsonLine @{ id = $reqId; ok = $true; processes = $procs }
            continue
        }

        if ($cmd -eq 'gpu_counter') {
            try {
                $gpu = (Get-Counter '\GPU Engine(*engtype_3D)\Utilization Percentage' -ErrorAction Stop).CounterSamples | Measure-Object CookedValue -Sum
                $name = (Get-CimInstance Win32_VideoController | Select-Object -First 1 -ExpandProperty Name)
                Write-JsonLine @{ id = $reqId; ok = $true; available = $true; name = "$name"; percent = [math]::Min(100, [math]::Round($gpu.Sum, 0)) }
            } catch {
                Write-JsonLine @{ id = $reqId; ok = $true; available = $false }
            }
            continue
        }

        if ($cmd -eq 'system_stats') {
            $now = Get-Date

            # 1. Disco IO y Bateria (< 5 ms en C#/PDH nativo)
            $fastSample = [PhoneBoxNative]::SampleDiskAndBattery()

            # 2. Espacio en disco via DriveInfo (cacheado 30s, ~2 ms)
            if (($now - $script:cachedDrivesAt).TotalSeconds -ge 30) {
                try {
                    $script:cachedDrives = @([System.IO.DriveInfo]::GetDrives() |
                        Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady } |
                        ForEach-Object {
                            $total = [double]$_.TotalSize
                            $free = [double]$_.AvailableFreeSpace
                            $used = [math]::Max([double]0, $total - $free)
                            @{
                                id = ([string]$_.Name).TrimEnd('\')
                                usedGB = [math]::Round($used / 1GB, 1)
                                freeGB = [math]::Round($free / 1GB, 1)
                                totalGB = [math]::Round($total / 1GB, 1)
                                usedPercent = if ($total -gt 0) { [math]::Round(($used / $total) * 100) } else { 0 }
                            }
                        })
                    $script:cachedDrivesAt = $now
                } catch {}
            }

            # 3. Red / Wi-Fi via NetworkInterface delta (~5 ms) + netsh cacheado 30s
            $netInfo = @{ adapter = ''; rxKBs = 0; txKBs = 0; linkMbps = 0; ssid = ''; signalPercent = $null }
            try {
                $elapsedSec = if ($script:prevNetAt -ne [DateTime]::MinValue) { ($now - $script:prevNetAt).TotalSeconds } else { 0 }
                $nics = @([System.Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() |
                    Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -ne 'Loopback' -and $_.NetworkInterfaceType -ne 'Tunnel' })
                $nextNetStats = @{}
                $candidates = @()
                foreach ($nic in $nics) {
                    $st = $nic.GetIPStatistics()
                    $rx = [double]$st.BytesReceived
                    $tx = [double]$st.BytesSent
                    $nextNetStats[$nic.Id] = @{ rx = $rx; tx = $tx }
                    $rxRate = 0
                    $txRate = 0
                    if ($elapsedSec -gt 0.1 -and $script:prevNetStats.ContainsKey($nic.Id)) {
                        $prev = $script:prevNetStats[$nic.Id]
                        $rxRate = [math]::Max(0, ($rx - $prev.rx) / $elapsedSec / 1KB)
                        $txRate = [math]::Max(0, ($tx - $prev.tx) / $elapsedSec / 1KB)
                    }
                    $isWifi = ($nic.NetworkInterfaceType -eq 'Wireless80211' -or $nic.Name -match 'Wi-Fi|WLAN')
                    $candidates += [PSCustomObject]@{
                        name = [string]$nic.Description
                        isWifi = $isWifi
                        rxKBs = [math]::Round($rxRate, 1)
                        txKBs = [math]::Round($txRate, 1)
                        traffic = ($rxRate + $txRate)
                        linkMbps = [math]::Round(([double]$nic.Speed) / 1000000, 0)
                    }
                }
                $script:prevNetStats = $nextNetStats
                $script:prevNetAt = $now
                if ($candidates.Count -gt 0) {
                    $chosen = $candidates | Sort-Object @{Expression={$_.isWifi}; Descending=$true}, @{Expression={$_.traffic}; Descending=$true} | Select-Object -First 1
                    $netInfo.adapter = $chosen.name
                    $netInfo.rxKBs = $chosen.rxKBs
                    $netInfo.txKBs = $chosen.txKBs
                    $netInfo.linkMbps = $chosen.linkMbps
                }
            } catch {}

            if (($now - $script:cachedWifiAt).TotalSeconds -ge 30) {
                try {
                    $wlanOut = netsh wlan show interfaces 2>$null
                    $ssid = ''
                    $sig = $null
                    foreach ($wLine in $wlanOut) {
                        if ($wLine -match '^\s*SSID\s*:\s*(.+)$' -and $wLine -notmatch 'BSSID') {
                            $ssid = $matches[1].Trim()
                        } elseif ($wLine -match '^\s*(?:Se.al|Signal)\s*:\s*(\d+)\s*%') {
                            $sig = [int]$matches[1]
                        }
                    }
                    $script:cachedWifi = @{ ssid = $ssid; signalPercent = $sig }
                    $script:cachedWifiAt = $now
                } catch {}
            }
            $netInfo.ssid = $script:cachedWifi.ssid
            $netInfo.signalPercent = $script:cachedWifi.signalPercent

            # 4. Adaptadores GPU (GPU 0 integrada + GPU 1 dedicada)
            if (($now - $script:cachedVideoControllersAt).TotalSeconds -ge 60) {
                try {
                    $script:cachedVideoControllers = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue |
                        Where-Object { $_.Name -and $_.Name -notmatch 'Microsoft Basic' } |
                        ForEach-Object { [string]$_.Name })
                    $script:cachedVideoControllersAt = $now
                } catch {}
            }

            $gpuAdapters = @()
            try {
                $samples = (Get-Counter '\GPU Engine(*engtype_3D)\Utilization Percentage','\GPU Adapter Memory(*)\Dedicated Usage','\GPU Adapter Memory(*)\Shared Usage' -ErrorAction Stop).CounterSamples
                $grouped = $samples | Group-Object {
                    if ($_.InstanceName -match 'luid_0x[0-9a-f]+_0x([0-9a-f]+)') { $matches[1] } else { 'other' }
                }
                foreach ($grp in $grouped) {
                    if ($grp.Name -eq 'other') { continue }
                    $u = ($grp.Group | Where-Object { $_.Path -like '*Utilization Percentage*' } | Measure-Object CookedValue -Sum).Sum
                    $ded = ($grp.Group | Where-Object { $_.Path -like '*Dedicated Usage*' } | Measure-Object CookedValue -Sum).Sum
                    $shr = ($grp.Group | Where-Object { $_.Path -like '*Shared Usage*' } | Measure-Object CookedValue -Sum).Sum
                    $gpuAdapters += @{
                        luid = $grp.Name
                        percent = [math]::Min(100, [math]::Max(0, [math]::Round($u, 0)))
                        dedicatedMB = [math]::Round($ded / 1MB, 0)
                        sharedMB = [math]::Round($shr / 1MB, 0)
                    }
                }
            } catch {}

            Write-JsonLine @{
                id = $reqId
                ok = $true
                disk = @{
                    activePercent = $fastSample.activePercent
                    readMBs = $fastSample.readMBs
                    writeMBs = $fastSample.writeMBs
                    drives = $script:cachedDrives
                }
                network = $netInfo
                battery = @{
                    present = $fastSample.batteryPresent
                    percent = if ($fastSample.batteryPresent) { $fastSample.batteryPercent } else { $null }
                    charging = $fastSample.batteryCharging
                }
                videoControllers = $script:cachedVideoControllers
                gpuAdapters = $gpuAdapters
            }
            continue
        }

        if ($cmd -eq 'open_uri') {
            $uri = [string]$req.uri
            if ($uri -match '^(?:spotify:|https://open\.spotify\.com/|https://music\.youtube\.com/|discord://)') {
                Start-Process $uri
                Write-JsonLine @{ id = $reqId; ok = $true }
            } else {
                Write-JsonLine @{ id = $reqId; ok = $false; error = 'URI no permitida.' }
            }
            continue
        }

        if ($cmd -eq 'launch_app') {
            $target = ([string]$req.target).Trim()
            if ([string]::IsNullOrWhiteSpace($target) -or $target -match '[&|;><`$\r\n]') {
                Write-JsonLine @{ id = $reqId; ok = $false; error = 'Destino de aplicacion no valido.' }
                continue
            }

            $blocked = @('cmd', 'powershell', 'pwsh', 'wscript', 'cscript', 'mshta', 'rundll32', 'regsvr32', 'certutil', 'bitsadmin')
            $baseName = ([System.IO.Path]::GetFileNameWithoutExtension($target)).ToLowerInvariant()
            if ($blocked -contains $baseName) {
                Write-JsonLine @{ id = $reqId; ok = $false; error = 'Ejecutable bloqueado por seguridad.' }
                continue
            }

            try {
                $argList = @()
                if ($null -ne $req.args) {
                    foreach ($a in $req.args) {
                        $sa = [string]$a
                        if ($sa -match '[&|;><`$\r\n]') {
                            throw 'Argumento no permitido.'
                        }
                        if (-not [string]::IsNullOrWhiteSpace($sa)) {
                            $argList += $sa
                        }
                    }
                }
                if ($argList.Count -gt 0) {
                    Start-Process -FilePath $target -ArgumentList $argList -ErrorAction Stop
                } else {
                    Start-Process -FilePath $target -ErrorAction Stop
                }
                Write-JsonLine @{ id = $reqId; ok = $true }
            } catch {
                Write-JsonLine @{ id = $reqId; ok = $false; error = $_.Exception.Message }
            }
            continue
        }

        if ($cmd -eq 'send_hotkey') {
            $rawVks = @($req.vks | ForEach-Object { [int]$_ })
            if ($rawVks.Count -lt 1 -or $rawVks.Count -gt 4) {
                Write-JsonLine @{ id = $reqId; ok = $false; error = 'Combinación de teclas no válida.' }
                continue
            }
            $bytes = New-Object byte[] $rawVks.Count
            for ($i = 0; $i -lt $rawVks.Count; $i++) {
                $code = $rawVks[$i]
                if ($code -lt 1 -or $code -gt 254) {
                    Write-JsonLine @{ id = $reqId; ok = $false; error = 'Código de tecla fuera de rango.' }
                    $bytes = $null
                    break
                }
                $bytes[$i] = [byte]$code
            }
            if ($null -ne $bytes) {
                [PhoneBoxNative]::SendHotkey($bytes)
                Write-JsonLine @{ id = $reqId; ok = $true }
            }
            continue
        }

        if ($cmd -eq 'is_running') {
            $procName = [string]$req.name
            $running = [bool](Get-Process -Name $procName -ErrorAction SilentlyContinue | Select-Object -First 1)
            Write-JsonLine @{ id = $reqId; ok = $true; running = $running }
            continue
        }

        if ($cmd -eq 'kill_process') {
            $targetPid = [int]$req.pid
            $forceKill = [bool]$req.force
            if ($targetPid -le 4) {
                Write-JsonLine @{ id = $reqId; ok = $false; code = 403; error = 'No se permite cerrar procesos críticos del sistema.' }
                continue
            }
            try {
                $proc = Get-Process -Id $targetPid -ErrorAction Stop
                $pName = [string]$proc.ProcessName
                if ($script:protectedProcs -contains $pName.ToLowerInvariant()) {
                    Write-JsonLine @{ id = $reqId; ok = $false; code = 403; error = "El proceso protegido $pName no se puede cerrar." }
                    continue
                }
                $closedGracefully = $false
                if (-not $forceKill -and $proc.MainWindowHandle -ne [IntPtr]::Zero) {
                    $null = $proc.CloseMainWindow()
                    $closedGracefully = $proc.WaitForExit(800)
                }
                if (-not $closedGracefully) {
                    Stop-Process -Id $targetPid -Force -ErrorAction Stop
                }
                Write-JsonLine @{ id = $reqId; ok = $true; pid = $targetPid; name = $pName }
            } catch {
                Write-JsonLine @{ id = $reqId; ok = $false; code = 500; error = $_.Exception.Message }
            }
            continue
        }

        Write-JsonLine @{ id = $reqId; ok = $false; error = "Comando desconocido: $cmd" }
    } catch {
        Write-JsonLine @{ id = $reqId; ok = $false; error = $_.Exception.Message }
    }
}
