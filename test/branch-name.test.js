'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_PREFIXES, parsePrefixes, checkBranchName } = require('../ci-ok/branch-name');

const pr = (ref, extra = {}) => ({
  head: { ref, repo: { full_name: 'o/r' } }, user: { type: 'User' }, created_at: '2026-12-09T00:00:00Z', ...extra,
});
const check = (p, prefixes = DEFAULT_PREFIXES) => checkBranchName(p, 'o/r', prefixes);

for (const ref of ['feat/x', 'fix/y', 'breaking/z', 'chore/kit-autosync', 'docs/a', 'release/v1.2.3', 'ci/b']) {
  test(`allows ${ref}`, () => assert.equal(check(pr(ref)).ok, true));
}

for (const ref of ['claude/project-thread-x', 'codex/x', 'my-branch', 'feat', 'feats/x', 'Feat/x']) {
  test(`refuses ${ref}`, () => {
    const result = check(pr(ref));
    assert.equal(result.ok, false);
    assert.match(result.reason, /does not start with feat\//);
  });
}

test('forks, bots, bot branches and older pull requests are not checked', () => {
  assert.equal(check(pr('patch-1', { head: { ref: 'patch-1', repo: { full_name: 'someone/r' } } })).ok, true);
  assert.equal(check(pr('anything', { user: { type: 'Bot' } })).ok, true);
  assert.equal(check(pr('mergify/merge-queue/abc')).ok, true);
  assert.equal(check(pr('dependabot/npm/x')).ok, true);
  assert.equal(check(pr('claude/x', { created_at: '2026-12-01T00:00:00Z' })).ok, true);
});

test('prefixes can be set, and an empty list turns the check off', () => {
  assert.deepEqual(parsePrefixes('feat/, fix  breaking'), ['feat', 'fix', 'breaking']);
  assert.equal(check(pr('docs/x'), parsePrefixes('feat fix')).ok, false);
  assert.equal(check(pr('claude/x'), parsePrefixes('')).ok, true);
  assert.equal(parsePrefixes(undefined), DEFAULT_PREFIXES);
});
