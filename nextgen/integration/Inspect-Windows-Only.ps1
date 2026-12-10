<# Read-only preflight for DownloadX. Does not start or stop apps, change registry,
   install services, overwrite user files, or copy anything. Suitable for Windows CI
   and for the canonical Windows desktop project when available. #>
[CmdletBinding()]
param(
 [string]$ProjectRoot = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'DownloadX Ultimate'),
 [switch]$RequireInstalled
)
$ErrorActionPreference='Stop'
$node=(Get-Command node.exe -ErrorAction SilentlyContinue)
$csc='C:\Windows\Microsoft.NET\Framework4.0.30319\csc.exe'
$baseExe=Join-Path $ProjectRoot 'DownloadX.Desktop.exe'
$present=(Test-Path -LiteralPath $baseExe -PathType Leaf)
if($RequireInstalled -and -not $present){throw 'DOWNLOADX_CANONICAL_EXE_NOT_AVAILABLE'}
$info=[ordered]@{
 schema=1
 operatingSystem=[Environment]::OSVersion.VersionString
 projectRoot=$ProjectRoot
 installedAppPresent=$present
 nodePresent=($null -ne $node)
 nodeVersion=if($node){[string](& $node.Source --version)}else{''}
 frameworkCscPresent=(Test-Path -LiteralPath $csc -PathType Leaf)
 windowsExeVersion='NOT_CHECKED'
 company='NOT_CHECKED'
 shortcutMatches='NOT_CHECKED'
 originalIDM='NOT_CHECKED'
 changedFiles=0
 }
if($present){
 $version=[Reflection.AssemblyName]::GetAssemblyName($baseExe).Version.ToString()
 $info.windowsExeVersion=$version
 $info.company=([Diagnostics.FileVersionInfo]::GetVersionInfo($baseExe)).CompanyName
 $shortcut=Join-Path ([Environment]::GetFolderPath('Desktop')) 'DownloadX Ultimate.lnk'
 if(Test-Path -LiteralPath $shortcut -PathType Leaf){
  $shell=New-Object -ComObject WScript.Shell
  $link=$shell.CreateShortcut($shortcut)
  $info.shortcutMatches=([IO.Path]::GetFullPath($link.TargetPath) -ieq [IO.Path]::GetFullPath($baseExe))
 }else{$info.shortcutMatches=$false}
 $idm='C:\Program Files (x86)\Internet Download Manager\IDMan.exe'
 $info.originalIDM=(Test-Path -LiteralPath $idm -PathType Leaf)
}
[pscustomobject]$info | ConvertTo-Json -Depth 6
if($RequireInstalled -and ($info.windowsExeVersion -ne '0.9.0.0' -or $info.company -ne 'Ahmed Nasr')){
 throw 'BASELINE_MISMATCH_REVIEW_REQUIRED'
}
