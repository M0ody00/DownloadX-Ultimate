import path from 'node:path';

const QUALITY = {
  best: 'bv*+ba/b',
  '2160': 'bv*[height<=2160]+ba/b[height<=2160]',
  '1440': 'bv*[height<=1440]+ba/b[height<=1440]',
  '360': 'bv*[height<=360]+ba/b[height<=360]',
  '240': 'bv*[height<=240]+ba/b[height<=240]',
  '1080': 'bv*[height<=1080]+ba/b[height<=1080]',
  '720': 'bv*[height<=720]+ba/b[height<=720]',
  '480': 'bv*[height<=480]+ba/b[height<=480]',
  audio: 'ba/b',
};

export function planVideoCommand(input) {
  if (!input || typeof input !== 'object') throw new Error('Video options required');
  const url = new URL(input.url);
  if (url.username||url.password||url.href.length>16000) throw new Error('Invalid media URL');
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Only HTTP(S) URLs are supported');
  if (!path.isAbsolute(input.directory || '')) throw new Error('Destination must be an absolute directory');
  if (!path.isAbsolute(input.ytDlp || '') || !path.isAbsolute(input.ffmpegDirectory || ''))
    throw new Error('Use locally verified absolute tool paths');
  const quality = input.quality || 'best';
  if (!Object.hasOwn(QUALITY,quality)) throw new Error('Unsupported quality preset');
  if (input.mode && !['download', 'analyze','catalog'].includes(input.mode)) throw new Error('Unsupported mode');
  const formatId=input.formatId;
  if(formatId!==undefined&&(typeof formatId!=='string'||! /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,79}$/.test(formatId)))throw new Error('Invalid format ID');
  const formatKind=input.formatKind;
  if(formatKind!==undefined&&(formatId===undefined||!['combined','video','audio','unknown'].includes(formatKind)))throw new Error('Invalid format kind');
  if(formatId!==undefined&&quality!=='best')throw new Error('Exact format selection requires best preset');
  if(input.audioFormat!==undefined&&!['mp3','m4a','opus','flac','wav'].includes(input.audioFormat))throw new Error('Unsupported audio format');
  const playlist = input.playlist === true;
  if(input.mode==='catalog'&&playlist)throw new Error('Catalog requires a single media item');
  if (input.playlist !== undefined && typeof input.playlist !== 'boolean') throw new Error('Playlist mode must be boolean');
  const playlistEnd = input.playlistEnd ?? 20;
  if (!Number.isInteger(playlistEnd) || playlistEnd < 1 || playlistEnd > 100) throw new Error('Playlist limit must be 1–100');
  const subtitles = input.subtitles ?? 'none';
  if (!['none','download','embed'].includes(subtitles)) throw new Error('Unsupported subtitle mode');
  if (subtitles !== 'none' && quality === 'audio') throw new Error('Video subtitles cannot be embedded in audio-only output');
  if (input.autoSubtitles !== undefined && typeof input.autoSubtitles !== 'boolean') throw new Error('Auto subtitles option must be boolean');
  const languages = input.subtitleLanguages ?? ['ar','en'];
  if (!Array.isArray(languages) || languages.length < 1 || languages.length > 8 ||
      languages.some(lang => typeof lang !== 'string' || !/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/.test(lang)))
    throw new Error('Invalid subtitle language codes');
  const fragments = input.concurrentFragments ?? 4;
  if (!Number.isInteger(fragments) || fragments < 1 || fragments > 8) throw new Error('Concurrent fragments must be 1–8');
  const args = [
    '--ignore-config', playlist?'--yes-playlist':'--no-playlist', '--no-overwrites', '--continue',
    '--restrict-filenames', '--ffmpeg-location', input.ffmpegDirectory,
    '--newline', '--windows-filenames',
  ];
  if (input.mode === 'catalog') {
    args.push('--dump-single-json','--skip-download','--no-playlist','--no-warnings');
  } else if (input.mode === 'analyze') {
    args.push('--list-formats');
  } else {
    if (playlist) args.push('--playlist-end', String(playlistEnd));
    args.push('--concurrent-fragments',String(fragments),'--retries','4','--fragment-retries','4');
    // Older yt-dlp treats unquoted numeric format IDs as numbers (upstream #10403).
    // ID alphabet validated above: literal inner quotes force exact string matching.
    const filter=formatId===undefined?null:"[format_id='"+formatId+"']";
    const exact=filter===null?null:'all'+filter;
    const selector=formatKind==='video'?exact+'+ba/'+exact:formatKind!==undefined?exact:formatId===undefined?QUALITY[quality]:'b'+filter+'/bv'+filter+'+ba/ba'+filter+'/'+exact;
    args.push('-f',selector);
    if (quality === 'audio') args.push('-x', '--audio-format', input.audioFormat||'mp3');
    else args.push('--merge-output-format', input.container === 'mkv' ? 'mkv' : 'mp4');
    if (subtitles !== 'none') {
      args.push('--write-subs','--sub-langs',languages.join(','));
      if (input.autoSubtitles === true) args.push('--write-auto-subs');
      if (subtitles === 'embed')args.push('--embed-subs');
    }
    args.push('-P', input.directory, '-o', playlist?'%(playlist_index)03d - %(title).140s [%(id)s].%(ext)s':'%(title).160s [%(id)s].%(ext)s');
  }
  args.push('--', url.href);
  return { exe: input.ytDlp, args, unsafeDRMBypass: false, note: 'Use only authorized, unprotected media' };
}
