'use strict';

// A needed job passes the gate when it succeeded or was skipped. Anything
// else (failure, cancelled, or a result this code does not know) blocks.
const PASSING = new Set(['success', 'skipped']);

function verdict(needs) {
  if (needs === null || typeof needs !== 'object' || Array.isArray(needs)) {
    return { ok: false, blocking: [], reason: 'invalid-needs' };
  }
  const blocking = Object.entries(needs)
    .filter(([, job]) => !job || !PASSING.has(job.result))
    .map(([name, job]) => ({ name, result: job ? job.result : undefined }));
  return { ok: blocking.length === 0, blocking, reason: blocking.length ? 'blocked' : 'ok' };
}

module.exports = { verdict };
