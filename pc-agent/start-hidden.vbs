Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
trayPs1 = fso.BuildPath(scriptDir, "tray-app.ps1")

shell.CurrentDirectory = rootDir
shell.Run "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -STA -ExecutionPolicy Bypass -File """ & trayPs1 & """", 0, False
