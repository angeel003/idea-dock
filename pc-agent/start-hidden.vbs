Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
agentJs = fso.BuildPath(scriptDir, "phonebox-agent.js")

shell.CurrentDirectory = rootDir
shell.Run "node.exe --max-old-space-size=48 """ & agentJs & """", 0, False
