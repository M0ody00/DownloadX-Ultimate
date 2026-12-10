# Read-only by default. Detect supported browser binaries and inspect native host registration.
[CmdletBinding()]
param([string]$ProjectRoot=(Join-Path ([Environment]::GetFolderPath('Desktop')) 'DownloadX Ultimate'),
 [ValidateSet('All','Chrome','Brave','Edge')][string]$Browser='All',
 [string]$ExtensionId,[string]$NodeExecutable,[switch]$Register)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($ProjectRoot)
if(-not(Test-Path -LiteralPath (Join-Path $root 'portable.flag') -PathType Leaf)){throw 'CANONICAL_PORTABLE_FOLDER_REQUIRED'}
$items=@(
 @{name='Chrome'; vendor='Google\Chrome';exe='chrome.exe';folder='Google\Chrome\Application';ext='mv3';page='chrome://extensions/'},
 @{name='Brave';vendor='BraveSoftware\Brave-Browser';exe='brave.exe';folder='BraveSoftware\Brave-Browser\Application';ext='mv3';page='brave://extensions/'},
 @{name='Edge';vendor='Microsoft\Edge';exe='msedge.exe';folder='Microsoft\Edge\Application';ext='edge';page='edge://extensions/'}
)
if($Register -and ($Browser -eq 'All' -or $ExtensionId -notmatch '^[a-p]{32}$')){throw 'EXACT_BROWSER_AND_EXTENSION_ID_REQUIRED'}
foreach($b in $items){
 if($Browser -ne 'All' -and $b.name -ne $Browser){continue}
 $exe=$null
 foreach($base in @($env:ProgramFiles,[Environment]::GetEnvironmentVariable('ProgramFiles(x86)'),$env:LOCALAPPDATA)){
  if($base){$candidate=Join-Path (Join-Path $base $b.folder) $b.exe;if(Test-Path -LiteralPath $candidate -PathType Leaf){$exe=$candidate;break}}
 }
 $ext=[IO.Path]::GetFullPath((Join-Path (Join-Path $PSScriptRoot '..\extension') $b.ext))
 $manifest=Join-Path $ext 'manifest.json'
 $nativeKey='HKCU:\Software\'+$b.vendor+'\NativeMessagingHosts\com.downloadx.takeover'
 $registered=$false;$allowed=@();$hostExists=$false
 if(Test-Path -LiteralPath $nativeKey){
  $m=(Get-Item -LiteralPath $nativeKey).GetValue('')
  if($m -and (Test-Path -LiteralPath $m -PathType Leaf)){
   try{$parsed=Get-Content -LiteralPath $m -Raw|ConvertFrom-Json
    $registered=$parsed.name -eq 'com.downloadx.takeover'
    $allowed=@($parsed.allowed_origins);$hostExists=Test-Path -LiteralPath $parsed.path -PathType Leaf
   }catch{}
  }
 }
 if($Register){
  if(-not $exe){throw 'BROWSER_NOT_DETECTED'}
  if(-not(Test-Path -LiteralPath $manifest -PathType Leaf)){throw 'EXTENSION_SOURCE_NOT_STAGED'}
  $reg=@{ProjectRoot=$root;Browser=$b.name;ExtensionId=$ExtensionId;Register=$true}
  if($NodeExecutable){$reg.NodeExecutable=$NodeExecutable}
  & (Join-Path $PSScriptRoot 'Register-TakeoverHost.ps1') @reg
 }
 [pscustomobject]@{Browser=$b.name;Detected=[bool]$exe;BrowserPath=$exe;ExtensionPath=$ext;ExtensionsPage=$b.page;SourceReady=(Test-Path -LiteralPath $manifest -PathType Leaf);Registered=$registered;HostExecutablePresent=$hostExists;AllowedOrigins=$allowed}
}
