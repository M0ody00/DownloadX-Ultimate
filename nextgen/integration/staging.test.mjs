import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const source=await fs.readFile(new URL('./Integrate-When-Online.ps1',import.meta.url),'utf8');
test('staging script requires explicit stage flag and never modifies stable exe',()=>{
 assert.match(source,/\[switch\]\$Stage/);
 assert.match(source,/if \(-not \$Stage\)/);
 assert.match(source,/PREVIEW_ONLY_NO_PROJECT_CHANGES/);
 assert.doesNotMatch(source,/Copy-Item.+DownloadX\.Desktop\.exe/);
});
test('staging checks baseline v0.9 company, version, and sha256 before copy',()=>{
 assert.match(source,/0\.9\.0\.0/);assert.match(source,/Ahmed Nasr/);
 assert.match(source,/Get-FileHash/);assert.match(source,/NODE_22_REQUIRED/);
});
test('staging uses a unique pending directory and does not delete original files',()=>{
 assert.match(source,/NextGen\.pending-/);assert.match(source,/Move-Item -LiteralPath \$pending/);
 assert.match(source,/NEXTGEN_SOURCE_ALREADY_EXISTS_REQUIRES_REVIEW/);
 assert.doesNotMatch(source,/Remove-Item -LiteralPath \$destination/);
});

test('staging includes benchmark, security and CSS modules but never invokes them as Windows installation',()=>{
 assert.match(source,/\'benchmark\'/);
 assert.match(source,/\'security\'/);
 assert.match(source,/v7/);
 assert.doesNotMatch(source,/Start-Process.+DownloadX\.Desktop\.exe/);
});

test('source staging includes CI workflow files so the full manifest is preserved',()=>{
 assert.match(source,/\'.github\'/);
});
