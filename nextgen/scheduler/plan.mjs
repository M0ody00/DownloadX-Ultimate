import path from 'node:path';

const MAX_SCHEDULED_JOBS = 100;
export function validatePlan(plan) {
  if (!plan || !Array.isArray(plan.jobs) || plan.jobs.length > MAX_SCHEDULED_JOBS)
    throw new Error('Plan requires jobs array (up to 100)');
  const seen = new Set();
  const jobs = plan.jobs.map(item => {
    if (!/^[a-zA-Z0-9_-]{1,50}$/.test(item.id ?? '')) throw new Error('Invalid job ID');
    if (seen.has(item.id)) throw new Error('Duplicate job ID');
    seen.add(item.id);
    const url = new URL(item.url);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP(S) scheduler URLs allowed');
    if (!path.isAbsolute(item.directory || '')) throw new Error('Job directory must be an absolute path');
    if (!item.filename || path.basename(item.filename) !== item.filename ||
      /[<>:"/\\|?*\x00-\x1F]/.test(item.filename) || item.filename.length > 170 || item.filename === '..')
      throw new Error('Job filename must be a simple local filename');
    const at = Date.parse(item.at);
    if (!Number.isFinite(at)) throw new Error('Invalid ISO 8601 schedule date');
    const everyMinutes = item.everyMinutes ?? 0;
    const maxRuns = item.maxRuns ?? 1;
    const retryAttempts = item.retryAttempts ?? 0;
    const retryDelayMinutes = item.retryDelayMinutes ?? 5;
    if (!Number.isInteger(everyMinutes) || everyMinutes < 0 || everyMinutes > 525600)
      throw new Error('Invalid repeat interval');
    if (!Number.isInteger(maxRuns) || maxRuns < 1 || maxRuns > 365)
      throw new Error('Invalid maximum run count');
    if (maxRuns > 1 && everyMinutes === 0) throw new Error('Repeat interval required for multiple runs');
    if (!Number.isInteger(retryAttempts) || retryAttempts < 0 || retryAttempts > 5) throw new Error('Retry attempts must be 0–5');
    if (!Number.isInteger(retryDelayMinutes) || retryDelayMinutes < 1 || retryDelayMinutes > 60) throw new Error('Retry delay must be 1–60 minutes');
    return { ...item, url: url.href, at: new Date(at).toISOString(), everyMinutes, maxRuns,
      concurrency: Math.min(8, Math.max(1, item.concurrency ?? 4)), retryAttempts, retryDelayMinutes };
  });
  return { version: 1, jobs };
}

export function makeInitialState(plan) {
  const state = {};
  for (const item of plan.jobs) state[item.id] = { nextAt: item.at, slotAt: item.at, runs: 0, failures: 0, status: 'scheduled' };
  return { version: 1, jobs: state };
}

export function dueJobs(plan, state, now = new Date()) {
  const clock = now.getTime();
  return plan.jobs.filter(item => {
    const s = state.jobs[item.id];
    return s && s.status !== 'running' && s.runs < item.maxRuns && Date.parse(s.nextAt) <= clock;
  });
}

export function finishRun(item, state, clock = new Date(), { success, error = '' } = {}) {
  const prior = state.jobs[item.id];
  if (!prior) throw new Error('Unknown job');
  // Transient failures can retry the SAME scheduled output/checkpoint rather
  // than creating a second filename and abandoning the previous partial file.
  const failures = prior.failures ?? 0;
  if (!success && failures < (item.retryAttempts ?? 0)) {
    state.jobs[item.id] = { ...prior, status:'scheduled', failures:failures+1,
      nextAt:new Date(clock.getTime() + (item.retryDelayMinutes ?? 5)*60000).toISOString(),
      slotAt:prior.slotAt ?? prior.nextAt, lastOk:false,
      lastCompletedAt:clock.toISOString(),lastError:String(error).slice(0,300) };
    return state;
  }
  const runs = prior.runs + 1;
  // Advance relative to the prior scheduled slot, skipping expired slots rather than flooding the network.
  let nextAt = null;
  if (runs < item.maxRuns && item.everyMinutes) {
    let next = Date.parse(prior.nextAt) + item.everyMinutes * 60000;
    while (next <= clock.getTime()) next += item.everyMinutes * 60000;
    nextAt = new Date(next).toISOString();
  }
  state.jobs[item.id] = { nextAt, slotAt:nextAt, runs, failures:0,
    status: nextAt ? 'scheduled' : 'finished', lastOk: !!success,
    lastCompletedAt: clock.toISOString(), lastError: String(error).slice(0, 300) };
  return state;
}

export function scheduledFilename(job, time = new Date(), runIndex = 0) {
  const p = path.parse(job.filename);
  const stamp = time.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').replace('T', '_');
  return path.join(job.directory, `${p.name}_${job.id}_${stamp}_${runIndex + 1}${p.ext}`);
}
