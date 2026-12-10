# Explicit opt-in registration. Never replaces the existing com.downloadx.host.
[CmdletBinding()]
param(
 [string]$NodeExecutable,
 [string]$ProjectRoot=(Join-Path ([Environment]::GetFolderPath('Desktop')) 'DownloadX Ultimate'),
 [ValidateSet('Chrome','Brave','Edge')][string]$Browser='Chrome',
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
if(-not $NodeExecutable){$NodeExecutable=(Get-Command node.exe -ErrorAction Stop).Source}
$NodeExecutable=[IO.Path]::GetFullPath($NodeExecutable)
if(-not (Test-Path -LiteralPath $NodeExecutable -PathType Leaf)){throw 'NODE_RUNTIME_REQUIRED'}
$nodeVersion=& $NodeExecutable --version
if($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(2[2-9]|[3-9][0-9])\.'){throw 'NODE_22_REQUIRED'}
$compiler=Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
if(-not (Test-Path -LiteralPath $compiler)){throw 'FRAMEWORK_CSC_REQUIRED'}
$source=Join-Path $PSScriptRoot 'TakeoverLauncher.cs'
$tools=Join-Path $root 'Tools'
$folder=Join-Path $tools 'TakeoverHost'
$exe=Join-Path $folder 'DownloadX.TakeoverHost.exe'
$manifestPath=Join-Path $folder ($Browser+'.json')
$registries=@{Chrome='Software\Google\Chrome\NativeMessagingHosts';Brave='Software\BraveSoftware\Brave-Browser\NativeMessagingHosts';Edge='Software\Microsoft\Edge\NativeMessagingHosts';Firefox='Software\Mozilla\NativeMessagingHosts'}
$registry='HKCU:\'+$registries[$Browser]+'\com.downloadx.takeover'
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
 if($LASTEXITCODE -ne 0){throw 'TAKEOVER_HOST_COMPILE_FAILED'}
}
$runtime=Join-Path $folder 'node-runtime.json'
$runtimeJson=@{node=$NodeExecutable}|ConvertTo-Json -Compress
if(Test-Path -LiteralPath $runtime){
 $previous=Get-Content -LiteralPath $runtime -Raw|ConvertFrom-Json
 if($previous.node -ne $NodeExecutable){throw 'EXISTING_RUNTIME_REQUIRES_REVIEW'}
}else{[IO.File]::WriteAllText($runtime,$runtimeJson,(New-Object System.Text.UTF8Encoding($false)))}
$manifest=[ordered]@{name='com.downloadx.takeover';description='DownloadX verified download takeover';path=$exe;type='stdio'}
if($Browser -eq 'Firefox'){$manifest.allowed_extensions=@($ExtensionId)}
else{$manifest.allowed_origins=@('chrome-extension://'+$ExtensionId+'/')}
$json=$manifest|ConvertTo-Json -Depth 4
if(Test-Path -LiteralPath $manifestPath){
 $old=Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
 if($old.path -ne $exe -or $old.name -ne 'com.downloadx.takeover' -or
  (($Browser -eq 'Firefox') -and (($old.allowed_extensions -join ',') -ne $ExtensionId)) -or
  (($Browser -ne 'Firefox') -and (($old.allowed_origins -join ',') -ne ('chrome-extension://'+$ExtensionId+'/')))){
   throw 'EXISTING_MANIFEST_REQUIRES_REVIEW'
 }
}else{
 [IO.File]::WriteAllText($manifestPath,$json,(New-Object System.Text.UTF8Encoding($false)))
}
if(-not(Test-Path -LiteralPath $registry)){New-Item -Path $registry -Force | Out-Null}
Set-Item -LiteralPath $registry -Value $manifestPath
Write-Output 'TAKEOVER_HOST_REGISTERED=TRUE'
Write-Output 'EXISTING_DOWNLOADX_HOST_UNCHANGED=TRUE'
