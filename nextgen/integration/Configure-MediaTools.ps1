# Configure trusted local media binaries. No download, execution or overwrite by default.
[CmdletBinding()]
param([string]$ProjectRoot=(Join-Path ([Environment]::GetFolderPath('Desktop')) 'DownloadX Ultimate'),
 [Parameter(Mandatory=$true)][string]$YtDlp,[Parameter(Mandatory=$true)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$YtDlpSha256,
 [Parameter(Mandatory=$true)][string]$FFmpeg,[Parameter(Mandatory=$true)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$FFmpegSha256,
 [Parameter(Mandatory=$true)][string]$FFprobe,[Parameter(Mandatory=$true)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$FFprobeSha256,
 [switch]$Configure)
$ErrorActionPreference='Stop'
$root=[IO.Path]::GetFullPath($ProjectRoot).TrimEnd('\')
if(-not(Test-Path -LiteralPath (Join-Path $root 'portable.flag') -PathType Leaf)){throw 'CANONICAL_PORTABLE_FOLDER_REQUIRED'}
function Verify-Tool($file,$expected,$name){
 $p=[IO.Path]::GetFullPath($file)
 if(-not $p.StartsWith((Join-Path $root 'Tools')+'\',[StringComparison]::OrdinalIgnoreCase) -or [IO.Path]::GetFileName($p) -ne $name){throw 'TOOL_MUST_BE_IN_CANONICAL_TOOLS_FOLDER'}
 $i=Get-Item -LiteralPath $p -Force
 if($i.PSIsContainer){throw 'TOOL_FILE_REQUIRED'}
 for($q=$i;$null -ne $q;$q=if($q -is [IO.FileInfo]){$q.Directory}else{$q.Parent}){if($q.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'REPARSE_POINT_REFUSED'}}
 if((Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash -ne $expected){throw 'MEDIA_TOOL_HASH_MISMATCH'}
 return $p.Substring($root.Length+1).Replace('\','/')
}
$y=Verify-Tool $YtDlp $YtDlpSha256 'yt-dlp.exe'
$f=Verify-Tool $FFmpeg $FFmpegSha256 'ffmpeg.exe'
$b=Verify-Tool $FFprobe $FFprobeSha256 'ffprobe.exe'
if((Split-Path $f -Parent) -ne (Split-Path $b -Parent)){throw 'FFMPEG_TOOLS_MUST_SHARE_DIRECTORY'}
$folder=Join-Path $root 'Tools\TakeoverHost'
$config=Join-Path $folder 'media-tools.json'
$data=[ordered]@{schema=1;ytDlp=$y;ytDlpSha256=$YtDlpSha256.ToLowerInvariant();ffmpeg=$f;ffmpegSha256=$FFmpegSha256.ToLowerInvariant();ffprobe=$b;ffprobeSha256=$FFprobeSha256.ToLowerInvariant()}
if(-not $Configure){Write-Output 'VERIFIED_MEDIA_TOOLS_PREVIEW_ONLY';return}
if(-not(Test-Path -LiteralPath $folder -PathType Container)){throw 'REGISTER_TAKEOVER_HOST_FIRST'}
if((Get-Item -LiteralPath $folder -Force).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'REPARSE_POINT_REFUSED'}
if(Test-Path -LiteralPath $config){throw 'EXISTING_MEDIA_CONFIG_REQUIRES_REVIEW'}
$stream=[IO.File]::Open($config,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{$bytes=[Text.Encoding]::UTF8.GetBytes(($data|ConvertTo-Json -Compress));$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
Write-Output 'MEDIA_TOOLS_CONFIGURED=TRUE'
