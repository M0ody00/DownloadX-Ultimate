import {test} from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {planVideoCommand} from './video-plan.mjs';
const base={url:'https://example.org/video',directory:os.tmpdir(),ytDlp:path.join(os.tmpdir(),'yt-dlp.exe'),ffmpegDirectory:os.tmpdir()};
test('single authorized video defaults to no-playlist, bounded fragments and no-overwrite',()=>{
 const {args}=planVideoCommand(base);
 assert.ok(args.includes('--no-playlist'));assert.ok(args.includes('--no-overwrites'));
 assert.equal(args[args.indexOf('--concurrent-fragments')+1],'4');
 assert.ok(!args.includes('--write-subs'));
});
test('user-opt-in playlist is bounded and filenames include episode index',()=>{
 const {args}=planVideoCommand({...base,playlist:true,playlistEnd:12});
 assert.ok(args.includes('--yes-playlist'));
 assert.equal(args[args.indexOf('--playlist-end')+1],'12');
 assert.ok(args[args.indexOf('-o')+1].includes('playlist_index'));
});
test('download or embed selected Arabic and English subtitles only when requested',()=>{
 const a=planVideoCommand({...base,subtitles:'download',subtitleLanguages:['ar','en']}).args;
 assert.ok(a.includes('--write-subs'));assert.equal(a[a.indexOf('--sub-langs')+1],'ar,en');
 assert.ok(!a.includes('--embed-subs'));
 const b=planVideoCommand({...base,subtitles:'embed',autoSubtitles:true}).args;
 assert.ok(b.includes('--embed-subs'));assert.ok(b.includes('--write-auto-subs'));
});
test('rejects invalid subtitle language injection and incompatible audio/subtitles',()=>{
 assert.throws(()=>planVideoCommand({...base,subtitleLanguages:['ar;cat /etc/passwd']}),/language/);
 assert.throws(()=>planVideoCommand({...base,quality:'audio',subtitles:'embed'}),/audio-only/);
});
test('rejects excessive playlist scans and fragments',()=>{
 assert.throws(()=>planVideoCommand({...base,playlist:true,playlistEnd:500}),/Playlist limit/);
 assert.throws(()=>planVideoCommand({...base,concurrentFragments:64}),/fragments/);
 assert.throws(()=>planVideoCommand({...base,playlist:'true'}),/boolean/);
});
