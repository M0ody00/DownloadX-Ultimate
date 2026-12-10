import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateReadiness,readReadiness} from './readiness.mjs';
test('readiness reports real number of acceptance gates without manufacturing a parity percent',async()=>{
 const report=await readReadiness();
 assert.ok(report.totalFeatures>=25);
 assert.equal(report.certified100PercentParity,false);
 assert.equal(report.productionCertifiedItems,0);
 assert.ok(report.blockerCount>=20);
 assert.ok(report.notCoveredByOfflineFixture>0);
 assert.equal(Object.hasOwn(report,'percentage'),false);
});
test('readiness forbids certification if one acceptance item has no proof',()=>{
 const report=evaluateReadiness({windowsIntegrated:true,certified100PercentParity:true,items:[
  {id:'one',feature:'A',offlineTests:true,windowsIntegrated:true,productionCertified:true},
  {id:'two',feature:'B',offlineTests:true,windowsIntegrated:false,productionCertified:false},
 ]});
 assert.equal(report.certified100PercentParity,false);
 assert.equal(report.blockerCount,1);
});
test('readiness can certify only after every gate and installed status are evidenced',()=>{
 const report=evaluateReadiness({windowsIntegrated:true,certified100PercentParity:true,items:[
  {id:'one',feature:'A',offlineTests:true,windowsIntegrated:true,productionCertified:true},
  {id:'two',feature:'B',offlineTests:true,windowsIntegrated:true,productionCertified:true},
 ]});
 assert.equal(report.certified100PercentParity,true);
 assert.equal(report.blockerCount,0);
});
test('invalid acceptance matrix is rejected',()=>{
 assert.throws(()=>evaluateReadiness({}),/Malformed/);
});
