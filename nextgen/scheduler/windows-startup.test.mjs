import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const script = await fs.readFile(new URL('./Manage-Windows-Startup.ps1',import.meta.url),'utf8');
test('Windows task script is preview-only by default and requires explicit install switch',()=>{
  assert.match(script,/\[switch\]\$Install/);
  assert.match(script,/if \(-not \$Install\)/);
  assert.match(script,/PREVIEW_ONLY_NO_WINDOWS_TASK_CREATED/);
  assert.match(script,/Register-ScheduledTask/);
});
test('Windows scheduler is logon-only and does not claim to run while logged out',()=>{
  assert.match(script,/-AtLogOn/);
  assert.match(script,/-LogonType Interactive/);
  assert.match(script,/LOGON_ONLY=TRUE/);
  assert.doesNotMatch(script,/-LogonType Password/);
});
test('Windows task script refuses replacement of an existing task',()=>{
  assert.match(script,/DOWNLOADX_TASK_ALREADY_EXISTS/);
  assert.match(script,/\$Install -and \$Uninstall/);
});
