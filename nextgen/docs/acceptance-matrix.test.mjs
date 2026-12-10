import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const p=new URL('./ACCEPTANCE-MATRIX.json',import.meta.url);
test('parity certification must be evidence-based and cannot claim 100% from offline QA alone',async()=>{
 const matrix=JSON.parse(await fs.readFile(p,'utf8'));
 assert.equal(matrix.windowsIntegrated,false);
 assert.equal(matrix.certified100PercentParity,false);
 assert.ok(matrix.items.length>=15);
 const ids=new Set();
 for(const item of matrix.items){
  assert.ok(!ids.has(item.id));ids.add(item.id);
  assert.equal(typeof item.windowsIntegrated,'boolean');
  assert.equal(typeof item.productionCertified,'boolean');
  if(item.implementedIn==='none')assert.equal(item.offlineTests,false);
  assert.equal(item.productionCertified,false);
 }
});
