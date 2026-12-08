Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
hiddenVbs = fso.BuildPath(rootDir, "pc-agent\start-hidden.vbs")

shell.CurrentDirectory = rootDir
shell.Run "wscript.exe """ & hiddenVbs & """", 0, False
