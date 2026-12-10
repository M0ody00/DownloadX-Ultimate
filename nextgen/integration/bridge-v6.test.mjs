import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const file=await fs.readFile(new URL('./NextGenBridgeV6.cs',import.meta.url),'utf8');
test('Windows candidate bridge writes JSON links through stdin, never process arguments',()=>{
 assert.match(file,/StandardInput\.WriteLine\(request\)/);
 assert.match(file,/Arguments="\\\""\+worker/);
 assert.doesNotMatch(file,/Arguments.*\+url/);
});
test('Windows candidate bridge uses graceful pause and reports progress fields',()=>{
 assert.match(file,/StandardInput\.WriteLine\("\{\\"schema\\":1,\\"action\\":\\"cancel\\"\}"\)/);
 assert.match(file,/void Pause\(\)/);
 assert.match(file,/etaSeconds/);
 assert.match(file,/speedBytesPerSec/);
});
test('candidate bridge never claims that stage equals Windows integration',()=>{
 assert.match(file,/REVIEW CANDIDATE ONLY/);
 assert.match(file,/File.Exists\(worker\)/);
});

test('Windows .NET Framework 4.0 bridge uses ASCII-safe stdin JSON without unsupported input encoding property',()=>{
 assert.doesNotMatch(file,/^\s*StandardInputEncoding\s*=/m);
 assert.match(file,/request=ToAsciiJson\(request\)/);
 assert.match(file,/result\.Append\("\\\\u"\)/);
});
