'use strict';

// The repository custom property that holds the limit, in minutes.
const PROPERTY = 'test-time-limit';

// Events where a limit applies: a pull request and the queue that merges it.
const GATED_EVENTS = new Set(['pull_request', 'pull_request_target', 'merge_group']);

// Read the limit from the property's value. Empty or absent means no limit.
// Anything else that is not a positive number is a configuration error.
function parseLimit(value) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return { limit: null };
  }
  const minutes = Number(String(value).trim());
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return { limit: null, error: `${PROPERTY} is "${value}", not a number of minutes` };
  }
  return { limit: minutes };
}

function limitFromProperties(properties) {
  if (!Array.isArray(properties)) return parseLimit(undefined);
  const entry = properties.find((p) => p && p.property_name === PROPERTY);
  return parseLimit(entry ? entry.value : undefined);
}

// "build*" matches every job whose name starts with "build"; anything else
// matches the name exactly. Matrix jobs are named "test (a, b)", so "test*"
// covers them.
function parseIgnore(text) {
  return String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

function ignored(name, patterns) {
  return patterns.some((p) => (p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : name === p));
}

// A job's time is how long it ran on its runner, from start to finish. Time
// spent waiting for a runner does not count, so a busy runner pool cannot
// fail a pull request. Jobs still running (this one) and skipped jobs have
// no time.
function jobMinutes(job) {
  if (!job || job.status !== 'completed' || !job.started_at || !job.completed_at) return null;
  if (job.conclusion === 'skipped') return null;
  const ms = Date.parse(job.completed_at) - Date.parse(job.started_at);
  return Number.isFinite(ms) && ms >= 0 ? ms / 60000 : null;
}

function overLimit(jobs, limit, ignorePatterns = []) {
  const timed = [];
  for (const job of jobs || []) {
    if (ignored(job.name, ignorePatterns)) continue;
    const minutes = jobMinutes(job);
    if (minutes !== null) timed.push({ name: job.name, minutes });
  }
  timed.sort((a, b) => b.minutes - a.minutes);
  return { timed, over: timed.filter((job) => job.minutes > limit) };
}

module.exports = { PROPERTY, GATED_EVENTS, parseLimit, limitFromProperties, parseIgnore, overLimit, jobMinutes };
