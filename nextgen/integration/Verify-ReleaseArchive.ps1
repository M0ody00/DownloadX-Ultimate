# Read-only archive preflight for an explicitly trusted release SHA-256. No extraction or installation.
[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$Archive,[Parameter(Mandatory=$true)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ExpectedSha256)
$ErrorActionPreference='Stop'
$item=Get-Item -LiteralPath $Archive -Force
if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'INVALID_ARCHIVE'}
$actual=(Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash
if($actual -ne $ExpectedSha256){throw 'RELEASE_ARCHIVE_HASH_MISMATCH'}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip=[IO.Compression.ZipFile]::OpenRead($item.FullName)
try {
 $seen=@{};$total=[long]0;$files=0
 foreach($entry in $zip.Entries){
  $n=$entry.FullName
  if($n -notmatch '^[a-zA-Z0-9_./-]+$' -or $n.StartsWith('/') -or $n.Contains('..') -or $n.Contains('//')){throw 'UNSAFE_ARCHIVE_PATH'}
  if($seen.ContainsKey($n.TrimEnd('/'))){throw 'DUPLICATE_ARCHIVE_PATH'}
  $seen[$n.TrimEnd('/')]=$true
  if(($entry.ExternalAttributes -shr 16 -band 0xF000) -eq 0xA000){throw 'ARCHIVE_SYMLINK_REFUSED'}
  $total+=$entry.Length
  if($total -gt 256MB -or $zip.Entries.Count -gt 3000){throw 'ARCHIVE_LIMIT'}
  if(-not $n.EndsWith('/')){$files++}
 }
 if($files -lt 65 -or -not (@($zip.Entries|Where-Object {$_.FullName -match '(^|/)sha256-manifest\.json$'}).Count -eq 1)){throw 'PACKAGE_MANIFEST_REQUIRED'}
 [pscustomobject]@{SHA256=$actual.ToLowerInvariant();Files=$files;UncompressedBytes=$total;Verified=$true;Installed=$false}
}finally{$zip.Dispose()}
