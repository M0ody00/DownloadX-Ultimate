import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadFile } from '../engine/lib/downloader.mjs';
import { safeDiagnostic } from '../security/diagnostics.mjs';
import { validatePlan, makeInitialState, dueJobs, finishRun, scheduledFilename } from './plan.mjs';
import {saveSchedulerState,loadSchedulerState} from './state-store.mjs';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = process.argv[2];
if (!configPath || !path.isAbsolute(configPath)) {
  console.error('Usage: node run-scheduler.mjs ABSOLUTE_PLAN_JSON_PATH');process.exit(2);
}
const statePath = configPath + '.state.json';
const lockPath = configPath + '.running.lock';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const canceled = new AbortController();
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => canceled.abort());
let lock;
try {
  try {
    lock = await fsp.open(lockPath, 'wx', 0o600);
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    const previous = Number((await fsp.readFile(lockPath, 'utf8')).trim());
    if (!Number.isSafeInteger(previous) || previous < 1) throw new Error('Existing scheduler lock is unreadable; inspect manually');
    try { process.kill(previous, 0); throw new Error('Scheduler is already running'); }
    catch (check) {
      if (check.code !== 'ESRCH') throw check;
      // The original lock-owning process is gone. Delete only our own stale lock file.
      await fsp.rm(lockPath);
      lock = await fsp.open(lockPath, 'wx', 0o600);
    }
  }
  await lock.writeFile(String(process.pid));
  const plan = validatePlan(JSON.parse(await fsp.readFile(configPath, 'utf8')));
  const state = await loadSchedulerState(statePath,plan,makeInitialState);
  for (const job of plan.jobs) {
    if (!state.jobs[job.id]) state.jobs[job.id] = makeInitialState({ jobs: [job] }).jobs[job.id];
    // An interrupted prior execution can resume the same checkpointed output.
    if (state.jobs[job.id].status === 'running') state.jobs[job.id].status = 'scheduled';
  }
  await saveSchedulerState(statePath, state);
  console.log(JSON.stringify({ state: 'scheduler_started', scheduledJobs: plan.jobs.length }));
  while (!canceled.signal.aborted) {
    for (const job of dueJobs(plan, state)) {
      if (canceled.signal.aborted) break;
      const slot = new Date(state.jobs[job.id].slotAt ?? state.jobs[job.id].nextAt);
      const target = scheduledFilename(job, slot, state.jobs[job.id].runs);
      state.jobs[job.id].status = 'running';
      await saveSchedulerState(statePath, state);
      let success = false, error = '';
      try {
        // Fail closed if output already exists. User files are never replaced.
        const result = await downloadFile({ url: job.url, output: target, concurrency: job.concurrency,
          chunkBytes: job.chunkBytes ?? 2097152, retries: 3, signal: canceled.signal },
        event => { if (event.state === 'completed') console.log(JSON.stringify({ job: job.id, state: 'completed', bytes: event.bytes })); });
        success = !!result;
      } catch (err) {
        error = safeDiagnostic(err,300);
        console.error(JSON.stringify({ job: job.id, state: 'failed', reason: error }));
      }
      if (canceled.signal.aborted) {
        state.jobs[job.id].status = 'scheduled';
        await saveSchedulerState(statePath, state);
        break;
      }
      finishRun(job, state, new Date(), { success, error });
      await saveSchedulerState(statePath, state);
    }
    await wait(2000);
  }
} catch (err) {
  console.error(JSON.stringify({ state: 'scheduler_error', reason: safeDiagnostic(err,300) }));
  process.exitCode = 1;
} finally {
  try { await lock?.close(); } catch {}
  if (lock) await fsp.rm(lockPath, { force: true });
}
