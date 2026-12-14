'use strict';
const { createHmac, timingSafeEqual } = require('node:crypto');
const files = require('./files');
const semver = require('./semver');

const policies = {
  'orimovo/flowide': { base: 'main', file: 'pubspec.yaml' },
  'orimovo/kscript': { base: 'master', file: 'VERSION', last: true },
};
const branch = /^release\/v(\d+\.\d+\.\d+)$/;
const has = (pr, label) => pr.labels.some(l => l.name === label);

function validate(file, before, after, version) {
  const spec = { file };
  const old = semver.parse(files.read(spec, before));
  const next = semver.parse(version);
  if (!old || !next || next.pre || semver.compare(next, old) <= 0 ||
      (file === 'pubspec.yaml' && !/^version: \d+\.\d+\.\d+\+\d+$/m.test(before)) ||
      files.write(spec, before, version) !== after) {
    throw new Error('Expected only a version bump and, for Flutter, the next build number');
  }
}

function directRelease({ repo, token, request, git, gitRaw, summary }) {
  const policy = policies[repo.toLowerCase()];
  if (!policy || !token) throw new Error('Direct release requires a supported repository and PR_UPDATE_TOKEN');
  const { base, file, last } = policy;
  const api = (method, path, body) => request(method, `/repos/${repo}/${path}`, body);

  // A waiting PR can be edited. Bind the validated commit and original file to
  // this PR so a copied description, changed head or retarget cannot authorize a merge.
  function signature(number, ref, sha, blob) {
    return createHmac('sha256', token).update(JSON.stringify([repo, base, number, ref, sha, blob])).digest('hex');
  }

  function prepare(ref, target) {
    const version = branch.exec(ref)?.[1];
    if (!version || target !== base ||
        git('diff', '--name-status', 'HEAD^', 'HEAD') !== `M\t${file}` ||
        git('diff', '--summary', 'HEAD^', 'HEAD')) throw new Error('Unexpected release diff or target');
    validate(file, gitRaw('show', `HEAD^:${file}`), gitRaw('show', `HEAD:${file}`), version);
    const sha = git('rev-parse', 'HEAD');
    const blob = git('rev-parse', `HEAD^:${file}`);
    return async pr => {
      if (pr.head.sha !== sha) throw new Error('Release head changed during creation');
      const proof = signature(pr.number, ref, sha, blob);
      await api('PATCH', `pulls/${pr.number}`, { body: `${pr.body}\n\n<!-- validated ${blob} ${proof} -->` });
    };
  }

  function verified(pr) {
    const match = /<!-- validated ([a-f0-9]{40}) ([a-f0-9]{64}) -->/.exec(pr.body);
    if (!match || !pr.body.startsWith('<!-- direct-release -->') || pr.base.ref !== base || pr.head.repo?.full_name !== repo || !branch.test(pr.head.ref)) return false;
    const expected = signature(pr.number, pr.head.ref, pr.head.sha, match[1]);
    return timingSafeEqual(Buffer.from(expected), Buffer.from(match[2])) && match[1];
  }

  async function list() {
    const open = [];
    for (let page = 1; ; page++) {
      const batch = await api('GET', `pulls?state=open&per_page=100&page=${page}`);
      open.push(...batch);
      if (batch.length < 100) return open;
    }
  }

  async function finish(number) {
    const isRelease = pr => pr.base.ref === base && pr.head.repo?.full_name === repo && branch.test(pr.head.ref);
    const releases = (await list()).filter(isRelease).sort((a, b) => b.number - a.number);
    const [latest, ...older] = releases;
    if (!latest || (number && latest.number !== number) || !verified(latest)) {
      if (number) throw new Error('Expected the newest validated release PR');
      return;
    }
    const id = latest.number;
    const version = branch.exec(latest.head.ref)[1];
    if (latest.draft || has(latest, 'do-not-merge')) return;
    for (const old of older) {
      const previous = branch.exec(old.head.ref)[1];
      if (semver.compare(semver.parse(previous), semver.parse(version)) >= 0)
        throw new Error('An equal or higher release is already open');
      // Also retire PRs from the previous Cut release workflow, never arbitrary branches.
      if (!verified(old) && !(old.user.login === latest.user.login && old.title === `Release v${previous}` &&
          old.body?.includes('Opened by the Cut release workflow. Edit the changelog here'))) continue;
      await api('PATCH', `pulls/${old.number}`, { state: 'closed' });
      summary(`Closed superseded release #${old.number}.`);
    }
    // Recheck after cleanup, including when another cut started during a resume.
    const open = await list();
    if (open.some(p => p.number > id && isRelease(p)))
      throw new Error('A newer release appeared');
    if (last && open.some(p => p.number !== id && !p.head.ref.startsWith('mergify/') &&
        !p.user.login.endsWith('[bot]') && !has(p, 'do-not-merge') && !has(p, 'merge-last') &&
        !p.head.ref.startsWith('release/'))) {
      summary(`Release #${id} is waiting for Merge last.`);
      return;
    }
    const current = await api('GET', `pulls/${id}`);
    const blob = verified(current);
    if (!blob || current.state !== 'open' || current.draft || has(current, 'do-not-merge') ||
        (last && !has(current, 'merge-last')) || current.changed_files !== 1 || current.commits !== 1 ||
        current.additions !== 1 || current.deletions !== 1 ||
        (await api('GET', `contents/${file}?ref=${base}`)).sha !== blob)
      throw new Error('Release PR or base version changed');
    // Keep the branch's CI skip directive out of the push that starts tagging.
    const result = await api('PUT', `pulls/${id}/merge`, {
      sha: current.head.sha, merge_method: 'squash', commit_title: `Release v${version} (#${id})`, commit_message: '',
    });
    if (!result.merged) throw new Error(result.message || 'Release merge refused');
    summary(`Merged release #${id} at ${result.sha}.`);
  }
  return { prepare, finish, last, file };
}

module.exports = { directRelease, validate };
