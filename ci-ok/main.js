'use strict';
const fs = require('node:fs');
const { verdict } = require('./verdict');
const { parsePrefixes, checkBranchName } = require('./branch-name');
const { PROPERTY, GATED_EVENTS, limitFromProperties, parseIgnore, overLimit } = require('./time-limit');

async function get(path) {
  const res = await fetch(`${process.env.GITHUB_API_URL || 'https://api.github.com'}${path}`, {
    headers: {
      authorization: `Bearer ${process.env.INPUT_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!res.ok) {
    const err = new Error(`GET ${path.split('?')[0]} failed: ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

async function runJobs(repo, runId, attempt) {
  const jobs = [];
  for (let page = 1; ; page += 1) {
    const body = await get(`/repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100&page=${page}`);
    jobs.push(...body.jobs);
    if (body.jobs.length < 100) return jobs;
  }
}

const fmt = (minutes) => `${minutes.toFixed(1)} min`;

// Returns true when the time limit passes or does not apply.
async function checkTimeLimit() {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!GATED_EVENTS.has(process.env.GITHUB_EVENT_NAME)) return true;

  let properties;
  try {
    properties = await get(`/repos/${repo}/properties/values`);
  } catch (err) {
    console.log(`::error::Could not read the ${PROPERTY} property: ${err.message}`);
    return false;
  }
  const { limit, error } = limitFromProperties(properties);
  if (error) {
    console.log(`::error::${error}. Set it to a whole number of minutes, or clear it.`);
    return false;
  }
  if (limit === null) {
    console.log(`No ${PROPERTY} set for ${repo}, so job times are not checked.`);
    return true;
  }

  let jobs;
  try {
    jobs = await runJobs(repo, process.env.GITHUB_RUN_ID, process.env.GITHUB_RUN_ATTEMPT || '1');
  } catch (err) {
    const hint = err.status === 403 || err.status === 404 ? ' Give this job `permissions: actions: read`.' : '';
    console.log(`::error::Could not read this run's job times: ${err.message}.${hint}`);
    return false;
  }

  const { timed, over } = overLimit(jobs, limit, parseIgnore(process.env.INPUT_IGNORE));
  for (const job of timed) console.log(`${job.name}: ${fmt(job.minutes)}`);
  for (const job of over) {
    console.log(`::error::${job.name} ran for ${fmt(job.minutes)}, over this repo's ${limit} min ${PROPERTY}.`);
  }
  if (!over.length) console.log(`Every job finished within the ${limit} min ${PROPERTY}.`);
  return over.length === 0;
}

// Returns true when the pull request's branch has an allowed prefix, or the check does not apply.
function checkBranch() {
  if (!process.env.GITHUB_EVENT_NAME?.startsWith('pull_request')) return true;
  let event;
  try {
    event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  } catch {
    return true;
  }
  const raw = process.env['INPUT_BRANCH-PREFIXES'];
  const prefixes = parsePrefixes(raw === undefined || raw.trim() === 'default' ? undefined : raw);
  const { ok, reason } = checkBranchName(event.pull_request, process.env.GITHUB_REPOSITORY, prefixes);
  if (ok) return true;
  console.log(`::error::The ${reason}. The prefix decides the release version (feat/ minor, breaking/ major, `
    + 'others patch): rename the branch, which keeps this pull request.');
  return false;
}

async function main() {
  let needs;
  try {
    needs = JSON.parse(process.env.INPUT_NEEDS || '');
  } catch {
    needs = undefined;
  }

  const result = verdict(needs);
  for (const job of result.blocking) {
    console.log(`::error::${job.name}: ${job.result}`);
  }
  if (result.reason === 'invalid-needs') {
    console.log('::error::The needs input is not a JSON object. Pass toJSON(needs).');
  }

  const inTime = await checkTimeLimit();
  const named = checkBranch();
  process.exitCode = result.ok && inTime && named ? 0 : 1;
}

main();
