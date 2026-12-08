'use strict';

// A pull request's branch says what kind of change it is, and the release workflow reads that to pick the next
// version: feat/ is minor, breaking/ is major, the rest patch. So a branch has to start with one of these.
const DEFAULT_PREFIXES = [
  'feat', 'feature', 'fix', 'bugfix', 'hotfix', 'breaking', 'perf',
  'chore', 'docs', 'ci', 'build', 'refactor', 'test', 'style', 'revert', 'deps', 'infra', 'release',
];

// Pull requests opened before the rule existed keep their branch names.
const ENFORCED_FROM = '2026-12-08T14:00:00Z';

function parsePrefixes(text) {
  if (text === undefined || text === null) return DEFAULT_PREFIXES;
  return String(text).split(/[\s,]+/).map((p) => p.trim().replace(/\/$/, '')).filter(Boolean);
}

// pr is the event's pull_request. Returns { ok, reason }.
function checkBranchName(pr, repo, prefixes, enforcedFrom = ENFORCED_FROM) {
  if (!pr || !prefixes.length) return { ok: true, reason: 'not checked' };
  if (pr.head?.repo?.full_name && pr.head.repo.full_name !== repo) return { ok: true, reason: 'fork' };
  if (pr.user?.type === 'Bot') return { ok: true, reason: 'bot' };
  if (pr.created_at && Date.parse(pr.created_at) < Date.parse(enforcedFrom)) return { ok: true, reason: 'older' };
  const ref = pr.head?.ref || '';
  // Mergify's queue drafts are opened by Mergify, but say so anyway in case one is opened as a person.
  if (/^(mergify|dependabot|renovate|gh-readonly-queue)\//.test(ref)) return { ok: true, reason: 'bot branch' };
  const prefix = ref.split('/')[0];
  if (ref.includes('/') && prefixes.includes(prefix)) return { ok: true, reason: prefix };
  return { ok: false, reason: `branch ${ref} does not start with ${prefixes.map((p) => `${p}/`).join(', ')}` };
}

module.exports = { DEFAULT_PREFIXES, ENFORCED_FROM, parsePrefixes, checkBranchName };
