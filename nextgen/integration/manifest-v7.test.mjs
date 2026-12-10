import {test} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest=JSON.parse(await fs.readFile(path.join(root,'sha256-manifest.json'),'utf8'));
async function collect(dir,base=''){
 const out=[];
 for(const item of await fs.readdir(dir,{withFileTypes:true})){
  const relative=base?`${base}/${item.name}`:item.name;
  if(relative==='sha256-manifest.json')continue;
  if(item.isSymbolicLink())throw Error('SYMLINK_IN_PACKAGE '+relative);
  if(item.isDirectory())out.push(...await collect(path.join(dir,item.name),relative));
  else if(item.isFile())out.push(relative);
 }
 return out;
}
test('v7 package manifest hashes every included source/test file with no hidden extras or path traversal',async()=>{
 assert.equal(manifest.schema,7);assert.equal(manifest.version,'v7');
 assert.equal(manifest.expectedBaseline,'0.9.0.0');assert.equal(manifest.owner,'Ahmed Nasr');
 const listed=manifest.files.map(x=>x.path);
 assert.deepEqual(listed,[...listed].sort());
 assert.equal(new Set(listed).size,listed.length);
 assert.deepEqual(listed,(await collect(root)).sort());
 assert.ok(listed.length>50);
 for(const item of manifest.files){
  assert.match(item.path,/^[a-zA-Z0-9_./-]+$/);
  assert.ok(!item.path.includes('..')&&!item.path.startsWith('/'));
  const raw=await fs.readFile(path.join(root,item.path));
  assert.equal(raw.length,item.bytes,item.path);
  assert.equal(crypto.createHash('sha256').update(raw).digest('hex'),item.sha256,item.path);
 }
});
