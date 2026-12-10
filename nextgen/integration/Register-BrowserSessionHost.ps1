# Explicit opt-in registration. Never replaces the existing com.downloadx.host.
[CmdletBinding()]
param(
 [string]$ProjectRoot=(Join-Path ([Environment]::GetFolderPath('Desktop')) 'DownloadX Ultimate'),
 [ValidateSet('Chrome','Brave','Edge','Firefox')][string]$Browser='Chrome',
 [string]$ExtensionId,
 [switch]$Register
)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($ProjectRoot)
if(-not (Test-Path -LiteralPath (Join-Path $root 'portable.flag') -PathType Leaf)){throw 'CANONICAL_PORTABLE_FOLDER_REQUIRED'}
if($Browser -eq 'Firefox'){
 if($ExtensionId -and $ExtensionId -ne 'downloadx-nextgen@ahmednasr.local'){throw 'INVALID_FIREFOX_ID'}
 $ExtensionId='downloadx-nextgen@ahmednasr.local'
}elseif($ExtensionId -notmatch '^[a-p]{32}$'){throw 'EXACT_INSTALLED_EXTENSION_ID_REQUIRED'}
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
if(-not (Test-Path -LiteralPath $compiler)){throw 'FRAMEWORK_CSC_REQUIRED'}
$source=Join-Path $PSScriptRoot 'BrowserSessionHost.cs'
$tools=Join-Path $root 'Tools'
$folder=Join-Path $tools 'BrowserSessionHost'
$exe=Join-Path $folder 'DownloadX.SessionHost.exe'
$manifestPath=Join-Path $folder ($Browser+'.json')
$registries=@{Chrome='Software\Google\Chrome\NativeMessagingHosts';Brave='Software\BraveSoftware\Brave-Browser\NativeMessagingHosts';Edge='Software\Microsoft\Edge\NativeMessagingHosts';Firefox='Software\Mozilla\NativeMessagingHosts'}
$registry='HKCU:\'+$registries[$Browser]+'\com.downloadx.session'
if(-not $Register){
 Write-Output ('PREVIEW_ONLY_BROWSER='+$Browser)
 Write-Output ('EXTENSION_ID='+$ExtensionId)
 Write-Output ('MANIFEST='+$manifestPath)
 Write-Output ('REGISTRY='+$registry)
 return
}
foreach($p in @($root,$tools,$folder)){
 if(Test-Path -LiteralPath $p){if((Get-Item -LiteralPath $p -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'REPARSE_POINT_REFUSED'}}
}
New-Item -ItemType Directory -Path $folder -Force | Out-Null
# Refuse overwriting a different installed registration. No existing files are deleted.
if(Test-Path -LiteralPath $registry){
 $existing=(Get-Item -LiteralPath $registry).GetValue('')
 if($existing -ne $manifestPath){throw 'EXISTING_SESSION_HOST_REGISTRATION_REQUIRES_REVIEW'}
}
if(-not(Test-Path -LiteralPath $exe)){
 & $compiler /nologo /target:exe '/reference:System.Web.Extensions.dll' ('/out:'+$exe) $source
 if($LASTEXITCODE -ne 0){throw 'BROWSER_SESSION_HOST_COMPILE_FAILED'}
}
$manifest=[ordered]@{name='com.downloadx.session';description='DownloadX completed browser session receipt';path=$exe;type='stdio'}
if($Browser -eq 'Firefox'){$manifest.allowed_extensions=@($ExtensionId)}
else{$manifest.allowed_origins=@('chrome-extension://'+$ExtensionId+'/')}
$json=$manifest|ConvertTo-Json -Depth 4
if(Test-Path -LiteralPath $manifestPath){
 $old=Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
 if($old.path -ne $exe -or $old.name -ne 'com.downloadx.session' -or
  (($Browser -eq 'Firefox') -and (($old.allowed_extensions -join ',') -ne $ExtensionId)) -or
  (($Browser -ne 'Firefox') -and (($old.allowed_origins -join ',') -ne ('chrome-extension://'+$ExtensionId+'/')))){
   throw 'EXISTING_MANIFEST_REQUIRES_REVIEW'
 }
}else{
 [IO.File]::WriteAllText($manifestPath,$json,(New-Object System.Text.UTF8Encoding($false)))
}
if(-not(Test-Path -LiteralPath $registry)){New-Item -Path $registry -Force | Out-Null}
Set-Item -LiteralPath $registry -Value $manifestPath
Write-Output 'BROWSER_SESSION_HOST_REGISTERED=TRUE'
Write-Output 'EXISTING_DOWNLOADX_HOST_UNCHANGED=TRUE'
