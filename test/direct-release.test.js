'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { directRelease, validate } = require('../release/direct');

const flutter = 'name: flowide\nversion: 0.16.0+48\ndependencies: {}\n';
const bumped = flutter.replace('0.16.0+48', '0.17.0+49');
const blob = 'a'.repeat(40);
const sha = 'b'.repeat(40);

function fixture(last = false) {
  const repo = last ? 'orimovo/kscript' : 'orimovo/flowide';
  const base = last ? 'master' : 'main';
  const file = last ? 'VERSION' : 'pubspec.yaml';
  const pr = {
    number: 10, head: { repo: { full_name: repo }, ref: 'release/v0.17.0', sha },
    base: { ref: base }, body: '<!-- direct-release -->', user: { login: 'release-owner' },
    labels: last ? [{ name: 'merge-last' }] : [], state: 'open',
    additions: 1, deletions: 1, changed_files: 1, commits: 1,
  };
  const state = { pr, open: [pr], merges: [], closed: [], blob, diff: 'M\t' + file, base };
  const action = directRelease({
    repo, token: 'test', summary() {},
    git(cmd, arg) {
      if (cmd === 'diff') return arg === '--summary' ? '' : state.diff;
      return arg === 'HEAD' ? sha : blob;
    },
    gitRaw(cmd, ref) {
      if (last) return ref.includes('^') ? '0.16.0\n' : '0.17.0\n';
      return ref.includes('^') ? flutter : bumped;
    },
    async request(method, route, body) {
      const path = route.slice(('/repos/' + repo + '/').length);
      if (method === 'GET' && path.startsWith('pulls?')) {
        const at = (Number(new URLSearchParams(path.split('?')[1]).get('page')) - 1) * 100;
        const page = state.open.slice(at, at + 100);
        if (state.arrival) state.open.push(state.arrival);
        return page;
      }
      if (method === 'GET' && path === 'pulls/10') return { ...pr, ...state.fresh };
      if (method === 'GET' && path === 'contents/' + file + '?ref=' + base) return { sha: state.blob };
      if (method === 'PATCH' && body.body) { pr.body = body.body; return; }
      if (method === 'PATCH' && body.state === 'closed') {
        const id = Number(path.split('/')[1]);
        state.closed.push(id);
        state.open = state.open.filter(p => p.number !== id);
        return;
      }
      if (method === 'PUT' && path === 'pulls/10/merge') {
        state.merges.push(body);
        return { merged: !state.refused, sha };
      }
      assert.fail(method + ' ' + route);
    },
  });
  return Object.assign(state, action, { sign: () => action.prepare(pr.head.ref, base)(pr) });
}

test('FlowIDE merges the exact generated commit with a CI-enabled squash message', async () => {
  const f = fixture();
  await f.sign();
  await f.finish(10);
  assert.deepEqual(f.merges, [{ sha, merge_method: 'squash', commit_title: 'Release v0.17.0 (#10)', commit_message: '' }]);
});

test('rejects non-version edits, build jumps, stale versions, extra files and wrong refs', () => {
  for (const after of [bumped + 'extra', bumped.replace('+49', '+51'), bumped.replace('0.17', '0.18'), bumped.trim()])
    assert.throws(() => validate('pubspec.yaml', flutter, after, '0.17.0'));
  assert.throws(() => validate('VERSION', '1.0.0', '0.17.0', '0.17.0'));
  const f = fixture();
  assert.throws(() => f.prepare('release/v0.17.0', 'other'));
  assert.throws(() => f.prepare('release/foo', f.base));
  f.diff += '\nM\textra';
  assert.throws(() => f.prepare(f.pr.head.ref, f.base));
});

test('KScript waits for drafts across pages, then resumes with ignored and held peers', async () => {
  const f = fixture(true);
  await f.sign();
  const other = { ...f.pr, number: 11, head: { ref: 'feature' }, labels: [], draft: true };
  f.open.push(...Array(100).fill({ ...other, user: { login: 'helper[bot]' } }), other);
  await f.finish(10);
  assert.equal(f.merges.length, 0);
  f.open.pop();
  f.open.push({ ...other, labels: [{ name: 'do-not-merge' }] }, { ...other, labels: [{ name: 'merge-last' }] },
    { ...other, head: { ref: 'mergify/merge-queue/x' } });
  await f.finish();
  assert.equal(f.merges.length, 1);
});

test('closes older generated PRs only and ignores a fork', async () => {
  const f = fixture();
  await f.sign();
  const old = { ...f.pr, number: 8, head: { ...f.pr.head, ref: 'release/v0.16.1' },
    title: 'Release v0.16.1', body: 'Opened by the Cut release workflow. Edit the changelog here' };
  f.open.push(old, { ...old, number: 7, body: 'manual' },
    { ...old, number: 12, head: { ...old.head, repo: { full_name: 'fork/flowide' } } });
  await f.finish(10);
  assert.deepEqual(f.closed, [8]);
  assert.equal(f.merges.length, 1);
});

test('newer open release prevents an older one merging or closing it', async () => {
  const f = fixture();
  await f.sign();
  f.open.push({ ...f.pr, number: 11, head: { ...f.pr.head, ref: 'release/v0.18.0' } });
  await assert.rejects(f.finish(10));
  assert.deepEqual([f.closed, f.merges], [[], []]);
});

test('rechecks the PR and base, fails closed on tampering and reports refused merges', async () => {
  for (const fresh of [{ body: '' }, { number: 4 }, { state: 'closed' }, { draft: true }, { labels: [] },
    { labels: [{ name: 'do-not-merge' }] }, { changed_files: 2 }, { commits: 2 }, { base: { ref: 'other' } },
    { head: { ...fixture(true).pr.head, sha: 'changed' } }]) {
    const f = fixture(true);
    await f.sign();
    f.fresh = fresh;
    await assert.rejects(f.finish());
    assert.equal(f.merges.length, 0);
  }
  const f = fixture();
  await f.sign();
  f.blob = 'changed';
  await assert.rejects(f.finish(10));
  assert.equal(f.merges.length, 0);
  f.blob = blob;
  f.refused = true;
  await assert.rejects(f.finish(10), /refused/);
});

test('a newer release arriving during the check cancels a pending resume', async () => {
  const f = fixture(true);
  await f.sign();
  f.arrival = { ...f.pr, number: 11, head: { ...f.pr.head, ref: 'release/v0.18.0' } };
  await assert.rejects(f.finish(), /newer release/);
  assert.equal(f.merges.length, 0);
});
