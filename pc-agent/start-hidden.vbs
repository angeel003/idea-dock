Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
trayPs1 = fso.BuildPath(scriptDir, "tray-app.ps1")

minFlag = ""
If WScript.Arguments.Count > 0 Then
  If LCase(WScript.Arguments(0)) = "/min" Then
    minFlag = " -Minimized"
  End If
End If

shell.CurrentDirectory = rootDir
shell.Run "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -STA -ExecutionPolicy Bypass -File """ & trayPs1 & """" & minFlag, 0, False
