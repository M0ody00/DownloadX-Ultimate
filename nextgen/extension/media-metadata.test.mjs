import test from 'node:test';
import assert from 'node:assert/strict';
import {mediaDescriptor,mergeMedia} from './mv3/media-metadata.mjs';
const evt=(url,headers,extra={})=>({tabId:5,url,statusCode:200,method:'GET',responseHeaders:Object.entries(headers).map(([name,value])=>({name,value})),...extra});
test('early media metadata distinguishes HLS and DASH manifests and ignores login pages and fragments',()=>{
 assert.equal(mediaDescriptor(evt('https://example.test/live',{'content-type':'application/vnd.apple.mpegurl'})).format,'HLS');
 assert.equal(mediaDescriptor(evt('https://example.test/manifest',{'content-type':'application/dash+xml'})).kind,'stream');
 assert.equal(mediaDescriptor(evt('https://example.test/video.mp4',{'content-type':'text/html'})),null);
 assert.equal(mediaDescriptor(evt('https://example.test/frag.m4s',{'content-type':'video/mp4'})),null);
 assert.equal(mediaDescriptor(evt('https://example.test/video.mp4',{}, {incognito:true})),null);
});
test('size is total file length from Content-Range and never a fragment length',()=>{
 const r=mediaDescriptor(evt('https://example.test/track',{'content-type':'audio/mpeg','content-length':'64','content-range':'bytes 0-63/4096'},{statusCode:206}));
 assert.equal(r.kind,'audio');assert.equal(r.bytes,4096);
 assert.equal(mediaDescriptor(evt('https://example.test/video.mp4',{'content-length':'64'},{statusCode:206})).bytes,null);
 const updated=mergeMedia([r],{...r,bytes:null});assert.equal(updated.length,1);assert.equal(updated[0].bytes,4096);
});
test('metadata list stays bounded and deduplicated',()=>{
 let list=[];for(let i=0;i<50;i++)list=mergeMedia(list,{url:'https://example.test/'+i+'.mp4',bytes:i});
 assert.equal(list.length,30);assert.equal(list[0].bytes,49);
});
