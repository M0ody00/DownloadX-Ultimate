import {test} from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import {normalizeCatalog} from './catalog.mjs';
import {planVideoCommand} from './video-plan.mjs';
import {executeBounded} from './runner.mjs';
import {processRequest} from '../nextgen.mjs';
const fixture={duration:42,formats:[
 {format_id:'137',ext:'mp4',vcodec:'avc1.640028',acodec:'none',width:1920,height:1080,fps:60,filesize:100,url:'https://example.test/?token=secret',http_headers:{Cookie:'secret'}},
 {format_id:'140',ext:'m4a',vcodec:'none',acodec:'mp4a',abr:128,filesize_approx:80},
 {format_id:'2160',ext:'webm',vcodec:'vp9',acodec:'none',height:2160,has_drm:true},
 {format_id:'bad+id',vcodec:'vp9',height:720}
]};
const base={url:'https://example.test/media',directory:os.tmpdir(),ytDlp:path.join(os.tmpdir(),'yt-dlp'),ffmpegDirectory:os.tmpdir()};
test('catalog excludes protected formats and never leaks transport secrets',()=>{
 const r=normalizeCatalog(fixture);assert.equal(r.formats.length,2);assert.equal(r.formats[0].height,1080);assert.equal(r.formats[1].kind,'audio');
 assert.ok(!JSON.stringify(r).includes('secret'));assert.throws(()=>normalizeCatalog({...fixture,has_drm:true}));
});
test('real child process structured JSON catalog returns only safe metadata',async()=>{
 const r=await executeBounded({exe:process.execPath,args:['-e','process.stdout.write('+JSON.stringify(JSON.stringify(fixture))+')']},{captureJson:true,timeoutMs:5000});
 assert.deepEqual(r,normalizeCatalog(fixture));
});
test('quality ceilings never fall back to unrestricted higher resolution',()=>{
 for(const quality of ['2160','1440','1080','720','480','360','240']){const args=planVideoCommand({...base,quality}).args;const selector=args[args.indexOf('-f')+1];assert.ok(selector.includes('height<='+quality));assert.ok(!selector.endsWith('/b'));}
 assert.throws(()=>planVideoCommand({...base,formatId:'137+140'}));
 assert.match(planVideoCommand({...base,formatId:'137'}).args.join(' '),/format_id='137'/);
 assert.ok(planVideoCommand({...base,mode:'catalog'}).args.includes('--skip-download'));
 assert.throws(()=>planVideoCommand({...base,quality:'constructor'}));
});
test('IPC catalog enforces analysis-only mode and returns safe catalog',async()=>{
 const r=await processRequest({schema:1,action:'video-catalog',options:{...base,mode:'download'}},{video:async opt=>{assert.equal(opt.mode,'catalog');return normalizeCatalog(fixture)}});
 assert.equal(r.action,'video-catalog');assert.equal(r.formats.length,2);
});

test('catalog stream kinds select precisely the observed format without unrelated quality fallback',()=>{
 const selector=options=>{const a=planVideoCommand({...base,formatId:'137',...options}).args;return a[a.indexOf('-f')+1]};
 assert.equal(selector({formatKind:'combined'}),"all[format_id='137']");
 assert.equal(selector({formatKind:'audio'}),"all[format_id='137']");
 assert.equal(selector({formatKind:'unknown'}),"all[format_id='137']");
 assert.equal(selector({formatKind:'video'}),"all[format_id='137']+ba/all[format_id='137']");
 assert.throws(()=>selector({formatKind:'arbitrary'}));
});

test('numeric and nonnumeric format IDs are always literal string filters for older yt-dlp',()=>{
 for(const id of ['400','001','hls-360','audio.1','best']){
  const a=planVideoCommand({...base,formatId:id,formatKind:'combined'}).args;
  assert.equal(a[a.indexOf('-f')+1],"all[format_id='"+id+"']");
 }
 for(const id of ["4'00",'400+800','a]'])assert.throws(()=>planVideoCommand({...base,formatId:id}));
});
