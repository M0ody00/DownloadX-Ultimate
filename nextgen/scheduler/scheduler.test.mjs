import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { validatePlan, makeInitialState, dueJobs, finishRun, scheduledFilename } from './plan.mjs';

const planRaw = { jobs: [{ id: 'one', url: 'https://example.org/file.zip', directory: os.tmpdir(),
  filename: 'file.zip', at: '2026-12-12T10:00:00.000Z', everyMinutes: 60, maxRuns: 2 }] };

test('validates safe named schedules', () => {
  const p = validatePlan(planRaw);
  assert.equal(p.jobs[0].maxRuns, 2);
});
test('prevents filename traversal and unsupported schemes', () => {
  assert.throws(() => validatePlan({ jobs: [{ ...planRaw.jobs[0], filename: '../passwords.txt' }] }));
  assert.throws(() => validatePlan({ jobs: [{ ...planRaw.jobs[0], url: 'file:///etc/passwd' }] }));
});
test('due work is not triggered prematurely', () => {
  const plan = validatePlan(planRaw); const state = makeInitialState(plan);
  assert.equal(dueJobs(plan, state, new Date('2026-12-11T00:00:00Z')).length, 0);
  assert.equal(dueJobs(plan, state, new Date('2026-12-12T10:00:01Z')).length, 1);
});
test('recurrence skips missed slots and respects maxRuns', () => {
  const plan = validatePlan(planRaw); const state = makeInitialState(plan);
  finishRun(plan.jobs[0], state, new Date('2026-12-12T12:15:00Z'), { success: true });
  assert.equal(state.jobs.one.nextAt, '2026-12-12T13:00:00.000Z');
  finishRun(plan.jobs[0], state, new Date('2026-12-12T13:05:00Z'), { success: false, error: 'service unavailable' });
  assert.equal(state.jobs.one.status, 'finished');
  assert.equal(state.jobs.one.runs, 2);
});
test('scheduled output uses unique timestamped destination without modifying original', () => {
  const p = validatePlan(planRaw); const target = scheduledFilename(p.jobs[0], new Date('2026-12-13T08:00:00Z'), 2);
  assert.match(target, /file_one_20261213_080000_3\.zip$/);
  assert.equal(path.basename(target).includes('..'), false);
});
