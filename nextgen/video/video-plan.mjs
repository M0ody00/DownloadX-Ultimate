import path from 'node:path';

const QUALITY = {
  best: 'bv*+ba/b',
  '1080': 'bv*[height<=1080]+ba/b[height<=1080]/b',
  '720': 'bv*[height<=720]+ba/b[height<=720]/b',
  '480': 'bv*[height<=480]+ba/b[height<=480]/b',
  audio: 'ba/b',
};

export function planVideoCommand(input) {
  if (!input || typeof input !== 'object') throw new Error('Video options required');
  const url = new URL(input.url);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Only HTTP(S) URLs are supported');
  if (!path.isAbsolute(input.directory || '')) throw new Error('Destination must be an absolute directory');
  if (!path.isAbsolute(input.ytDlp || '') || !path.isAbsolute(input.ffmpegDirectory || ''))
    throw new Error('Use locally verified absolute tool paths');
  const quality = input.quality || 'best';
  if (!(quality in QUALITY)) throw new Error('Unsupported quality preset');
  if (input.mode && !['download', 'analyze'].includes(input.mode)) throw new Error('Unsupported mode');
  const playlist = input.playlist === true;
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
  if (input.mode === 'analyze') {
    args.push('--list-formats');
  } else {
    if (playlist) args.push('--playlist-end', String(playlistEnd));
    args.push('--concurrent-fragments',String(fragments),'--retries','4','--fragment-retries','4');
    args.push('-f', QUALITY[quality]);
    if (quality === 'audio') args.push('-x', '--audio-format', 'mp3');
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
