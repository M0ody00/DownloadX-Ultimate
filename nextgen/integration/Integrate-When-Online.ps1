<##
DownloadX NextGen v7 — verify or stage source. NEVER activates the new engine.
The stable v0.9 application, its Desktop shortcut, IDM, queued downloads and
user files remain untouched. This script does not delete existing project files.

Usage:
  powershell -File .\integration\Integrate-When-Online.ps1            # verify only
  powershell -File .\integration\Integrate-When-Online.ps1 -Stage     # stage source
##>
[CmdletBinding()]
param(
  [string]$ProjectRoot = (Join-Path ([Environment]::GetFolderPath('Desktop')) 'DownloadX Ultimate'),
  [switch]$Stage
)
$ErrorActionPreference = 'Stop'
$pack = Split-Path -Parent $PSScriptRoot
$manifestPath = Join-Path $pack 'sha256-manifest.json'
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {throw 'PACKAGE_HASH_MANIFEST_MISSING'}
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
if ($manifest.schema -ne 7 -or $manifest.version -ne 'v7') {throw 'UNEXPECTED_PACKAGE_MANIFEST'}
$entries = $manifest.files
$seen = @{}
if ($entries.Count -lt 65) {throw 'PACKAGE_FILE_LIST_INCOMPLETE'}
foreach ($entry in $entries) {
  $relative = [string]$entry.path
  if ($relative.StartsWith('/') -or $relative.Contains('..') -or $relative.Contains(':') -or
      $relative.Contains('\\') -or $relative -notmatch '^[a-zA-Z0-9_./-]+$') {
    throw ('PACKAGE_PATH_INVALID: ' + $relative)
  }
  if($seen.ContainsKey($relative)){throw ('DUPLICATE_PACKAGE_PATH: '+$relative)}
  $seen[$relative]=$true
  $source = Join-Path $pack ($relative.Replace('/', '\'))
  if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {throw ('PACKAGE_FILE_MISSING: ' + $relative)}
  $item = Get-Item -LiteralPath $source -Force
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {throw ('PACKAGE_SYMLINK_REFUSED: ' + $relative)}
  if($item.Length -ne [long]$entry.bytes){throw ('PACKAGE_LENGTH_MISMATCH: '+$relative)}
  for($parent=$item.Directory;$parent -and $parent.FullName -ne $pack;$parent=$parent.Parent){if($parent.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'PACKAGE_PARENT_REPARSE_POINT_REFUSED'}}
  $actual = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne ([string]$entry.sha256).ToLowerInvariant()) {throw ('PACKAGE_HASH_MISMATCH: ' + $relative)}
}
Write-Output ('NEXTGEN_PACKAGE_HASHES_VERIFIED=' + $entries.Count)
$exe = Join-Path $ProjectRoot 'DownloadX.Desktop.exe'
$sourceRoot = Join-Path $ProjectRoot 'Source'
if (-not (Test-Path -LiteralPath (Join-Path $ProjectRoot 'portable.flag') -PathType Leaf)) {throw 'CANONICAL_PORTABLE_FOLDER_MISSING'}
if (-not (Test-Path -LiteralPath $exe -PathType Leaf) -or
    -not (Test-Path -LiteralPath $sourceRoot -PathType Container)) {throw 'CANONICAL_APP_MISSING'}
$version = [Reflection.AssemblyName]::GetAssemblyName($exe).Version.ToString()
if ($version -ne '0.9.0.0') {throw ('UNEXPECTED_BASELINE_VERSION: ' + $version)}
$owner = ([Diagnostics.FileVersionInfo]::GetVersionInfo($exe)).CompanyName
if ($owner -ne 'Ahmed Nasr') {throw 'UNEXPECTED_COMPANY'}
$node = (Get-Command node.exe -ErrorAction Stop).Source
$nodeVersion = (& $node --version)
if ($LASTEXITCODE -ne 0 -or [int]($nodeVersion -replace '^v([0-9]+).*$', '$1') -lt 22) {
  throw ('NODE_22_REQUIRED: ' + $nodeVersion)
}
Push-Location $pack
try { & $node --test; if ($LASTEXITCODE -ne 0) {throw 'NEXTGEN_OFFLINE_QA_FAILED'} }
finally {Pop-Location}
Write-Output 'NEXTGEN_OFFLINE_TESTS_PASSED=TRUE'
if (-not $Stage) {
  Write-Output 'PREVIEW_ONLY_NO_PROJECT_CHANGES=TRUE'
  Write-Output 'Add -Stage to stage sources. The stable EXE is never replaced by this script.'
  exit 0
}
if (Get-Process -Name 'DownloadX.Desktop' -ErrorAction SilentlyContinue) {
  throw 'CLOSE_DOWNLOADX_GRACEFULLY_BEFORE_STAGING'
}
$destination = Join-Path $sourceRoot 'NextGen'
if (Test-Path -LiteralPath $destination) {throw 'NEXTGEN_SOURCE_ALREADY_EXISTS_REQUIRES_REVIEW'}
$pending = Join-Path $sourceRoot ('NextGen.pending-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $pending -ErrorAction Stop | Out-Null
# A failed copy leaves its uniquely identified pending folder intact for review.
# Known top-level components, only manifest-authenticated files are copied.
$allowedFolders=@('engine','extension','scheduler','video','site','batch','benchmark','security','docs','qa','integration','.github')
$allowedRoot=@('README.md','package.json','nextgen.mjs','nextgen.test.mjs')
foreach ($entry in $entries){
  $relative=[string]$entry.path
  $parts=$relative.Split('/')
  if(($parts.Count -gt 1 -and $parts[0] -notin $allowedFolders) -or ($parts.Count -eq 1 -and $relative -notin $allowedRoot)){throw 'UNEXPECTED_PACKAGE_COMPONENT'}
  $from=Join-Path $pack ($relative.Replace('/', '\'))
  $to=Join-Path $pending ($relative.Replace('/', '\'))
  New-Item -ItemType Directory -Path (Split-Path -Parent $to) -Force | Out-Null
  Copy-Item -LiteralPath $from -Destination $to -ErrorAction Stop
}
Copy-Item -LiteralPath $manifestPath -Destination (Join-Path $pending 'sha256-manifest.json') -ErrorAction Stop
foreach ($entry in $entries) {
  $relative = [string]$entry.path
  $target = Join-Path $pending ($relative.Replace('/', '\'))
  if (-not (Test-Path -LiteralPath $target -PathType Leaf)) {throw ('STAGED_FILE_MISSING: ' + $relative)}
  $hash = (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($hash -ne ([string]$entry.sha256).ToLowerInvariant()) {throw ('STAGED_HASH_MISMATCH: ' + $relative)}
}
Move-Item -LiteralPath $pending -Destination $destination -ErrorAction Stop
Write-Output ('NEXTGEN_STAGED_IN_ONE_PROJECT_FOLDER=' + $destination)
Write-Output 'BASELINE_DOWNLOADX_EXE_UNCHANGED=TRUE'
Write-Output 'ORIGINAL_IDM_UNCHANGED=TRUE'
Write-Output 'REQUIRES_SOURCE_AND_RUNTIME_INTEGRATION_BEFORE_ACTIVATION=TRUE'
