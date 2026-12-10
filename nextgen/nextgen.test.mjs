import {test} from 'node:test';
import assert from 'node:assert/strict';
import {processRequest} from './nextgen.mjs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('unified orchestrator plans and executes a bounded batch without touching user files in tests',async()=>{
 const output=await processRequest({schema:1,action:'batch',urls:['https://files.example.net/a.zip','https://files.example.net/b.mp4'],
  settings:{root:path.resolve('/tmp/dx-nextgen-integration'),concurrency:2}},{
  downloader:async()=>({bytes:128})
 });
 assert.equal(output.action,'batch');
 assert.equal(output.completed,2);
 assert.equal(output.failed,0);
});
test('unified preflight dispatch returns read-only capability summary',async()=>{
 const result=await processRequest({schema:1,action:'inspect',url:'https://files.example.net/a.zip'},
  {inspect:async()=>({sizeBytes:400,resumable:false,protocol:'HTTP/1.1'})});
 assert.equal(result.action,'inspect');assert.equal(result.sizeBytes,400);
});
test('unified mirror invocation uses validated options and fake target',async()=>{
 const result=await processRequest({schema:1,action:'mirror',options:{url:'https://example.net',outputDirectory:'/tmp'}},
  {mirror:async()=>({pagesSaved:2,assetsSaved:3})});
 assert.equal(result.action,'mirror');assert.equal(result.pagesSaved,2);
});
test('unified rejects unlisted or destructive commands',async()=>{
 for(const action of ['delete','execute','shell','chmod']){
  await assert.rejects(processRequest({schema:1,action}),/UNSUPPORTED_REQUEST_ACTION/);
 }
 await assert.rejects(processRequest({schema:99,action:'download'}),/INVALID_REQUEST_SCHEMA/);
});

test('unified CLI processes stdin JSON as a real subprocess',async()=>{
 const file=fileURLToPath(new URL('./nextgen.mjs',import.meta.url));
 const child=spawn(process.execPath,[file],{stdio:['pipe','pipe','pipe']});
 let output='';child.stdout.on('data',b=>output+=b);
 child.stdin.end(JSON.stringify({schema:1,action:'unsupported'}));
 const code=await new Promise(resolve=>child.on('close',resolve));
 assert.equal(code,1);
 assert.equal(JSON.parse(output.trim()).ok,false);
 assert.match(output,/UNSUPPORTED_REQUEST_ACTION/);
});

test('unified video plan never echoes secret URL query strings to caller',async()=>{
 const url='https://media.example.org/video.mp4?token=SENSITIVE_TOKEN';
 const v=await processRequest({schema:1,action:'video-plan',options:{url,
  directory:path.resolve('/tmp/dx-output'),ffmpegDirectory:path.resolve('/tmp/dx-tools'),
  ytDlp:path.resolve('/tmp/dx-tools/yt-dlp.exe'),quality:'best'}});
 assert.equal(v.action,'video-plan');
 assert.equal(v.args.at(-1),'[URL_REDACTED]');
 assert.ok(!JSON.stringify(v).includes('SENSITIVE_TOKEN'));
});
