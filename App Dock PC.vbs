Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
hiddenVbs = fso.BuildPath(rootDir, "pc-agent\start-hidden.vbs")

extraArg = ""
If WScript.Arguments.Count > 0 Then
  If LCase(WScript.Arguments(0)) = "/min" Then
    extraArg = " /min"
  End If
End If

shell.CurrentDirectory = rootDir
shell.Run "wscript.exe """ & hiddenVbs & """" & extraArg, 0, False
