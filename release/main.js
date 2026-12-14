'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const semver = require('./semver');
const changelog = require('./changelog');
const files = require('./files');

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] || '').trim();
const gitRaw = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const git = (...args) => gitRaw(...args).trim();
const api = process.env.GITHUB_API_URL || 'https://api.github.com';
const server = process.env.GITHUB_SERVER_URL || 'https://github.com';
const repo = process.env.GITHUB_REPOSITORY;
const token = input('token');
const direct = ['true', 'resume'].includes(input('direct-release'))
  ? require('./direct').directRelease({ repo, token, request, git, gitRaw, summary }) : null;

async function request(method, route, body) {
  const res = await fetch(`${api}${route}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = new Error(`${method} ${route.split('?')[0]} failed: ${res.status} ${await res.text()}`);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}
function summary(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}

// Release pull requests and the commits they merge are the release itself, not a change in it.
const isReleaseItself = (e) => /^release v?\d+\.\d+\.\d+/i.test(e.title) || /^merge pull request #\d+ from [^ ]+\/release\//i.test(e.title);

async function entryFor(sha, subject, defaultBranch) {
  let prs = [];
  try {
    prs = await request('GET', `/repos/${repo}/commits/${sha}/pulls`);
  } catch (err) {
    console.log(`::warning::Could not look up the pull request for ${sha.slice(0, 7)}: ${err.message}`);
  }
  const pr = prs.find((p) => p.merge_commit_sha === sha)
    || prs.find((p) => p.merged_at && p.base.ref === defaultBranch)
    || prs.find((p) => p.merged_at);
  if (!pr) return { title: subject, number: null, ref: '', labels: [], bot: false };
  return {
    title: pr.title.trim(),
    number: pr.number,
    ref: pr.head.ref,
    labels: pr.labels.map((l) => l.name),
    bot: pr.user.type === 'Bot',
  };
}

// Changes on the default branch's own line (first parent) since `base`, oldest first.
async function entriesSince(base, defaultBranch, limit = 250) {
  const range = base ? [`${base}..HEAD`] : ['HEAD', `--max-count=${limit}`];
  const out = git('log', '--first-parent', '--reverse', '--format=%H%x1f%s', ...range);
  const commits = out ? out.split('\n').map((l) => l.split('\x1f')) : [];
  const entries = [];
  for (let i = 0; i < commits.length; i += 10) {
    const batch = commits.slice(i, i + 10).map(([sha, subject]) => entryFor(sha, subject, defaultBranch));
    entries.push(...(await Promise.all(batch)));
  }
  const seen = new Set();
  return entries.filter((e) => {
    if (isReleaseItself(e)) return false;
    if (e.number && seen.has(e.number)) return false;
    if (e.number) seen.add(e.number);
    return true;
  });
}

function remoteUrl() {
  const host = new URL(server).host;
  return `https://x-access-token:${token}@${host}/${repo}.git`;
}

async function tagAndRelease({ tag, version, entries, previous, publish, dryRun }) {
  const notes = changelog.releaseNotes(entries, { repo, previous, tag, server });
  summary(`## ${tag}\n\n${notes}`);
  output('tag', tag);
  output('version', semver.format(version));
  if (dryRun) {
    summary(`Dry run: ${tag} was not tagged${publish ? ' or released' : ''}.`);
    return;
  }
  const sha = git('rev-parse', 'HEAD');
  git('-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
    'tag', '-a', tag, '-m', `${tag}\n\n${notes}`, sha);
  git('push', remoteUrl(), `refs/tags/${tag}`);
  summary(`Tagged ${sha.slice(0, 7)} as ${tag}.`);
  if (!publish) {
    summary(`The repo's own release workflow publishes ${tag} from the tag.`);
    return;
  }
  const release = await request('POST', `/repos/${repo}/releases`, {
    tag_name: tag,
    name: tag,
    body: notes,
    prerelease: Boolean(version.pre),
    make_latest: version.pre ? 'false' : 'true',
  });
  output('release-url', release.html_url);
  summary(`Released: ${release.html_url}`);
}

async function openReleasePullRequest({ tag, version, entries, previous, specs, defaultBranch, dryRun }) {
  const v = semver.format(version);
  const branch = `release/${tag}`;
  const owner = repo.split('/')[0];
  const open = await request('GET', `/repos/${repo}/pulls?state=open&head=${owner}:${encodeURIComponent(branch)}`);
  if (open.length) {
    if (direct && !dryRun) await direct.finish(open[0].number);
    summary(`${tag} already has a release pull request: ${open[0].html_url}`);
    output('pull-request', open[0].html_url);
    return;
  }

  const changed = [];
  for (const spec of specs) {
    const text = fs.readFileSync(spec.file, 'utf8');
    fs.writeFileSync(spec.file, files.write(spec, text, v));
    changed.push(spec.file);
    const lock = path.join(path.dirname(spec.file), 'package-lock.json');
    if (path.basename(spec.file) === 'package.json' && fs.existsSync(lock)) {
      fs.writeFileSync(lock, files.writePackageLock(fs.readFileSync(lock, 'utf8'), v));
      changed.push(lock);
    }
  }
  const changelogFile = input('changelog-file');
  if (changelogFile) {
    const text = fs.existsSync(changelogFile) ? fs.readFileSync(changelogFile, 'utf8') : '';
    const date = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(changelogFile, changelog.addToChangelog(text, v, entries, date));
    changed.push(changelogFile);
  }
  const notesFile = input('notes-file').replaceAll('{tag}', tag).replaceAll('{version}', v);
  if (notesFile) {
    fs.mkdirSync(path.dirname(notesFile), { recursive: true });
    fs.writeFileSync(notesFile, `${changelog.changelogLines(entries).join('\n')}\n`);
    changed.push(notesFile);
  }

  const notes = changelog.releaseNotes(entries, { repo, previous, tag, server });
  const body = direct
    ? `<!-- direct-release -->\nOpened by the Cut release workflow. This version bump merges directly${direct.last ? ' after Merge last clears' : ''}.\n\n${notes}`
    : `Merging this releases **${tag}** from ${defaultBranch}: it bumps ${changed.map((f) => `\`${f}\``).join(', ')}, `
    + `and the version change tags and releases it.\n\nOpened by the Cut release workflow. Edit the changelog here before it merges `
    + `if it needs it, or close this to skip the release.\n\n${notes}`;
  summary(`## ${tag} (release pull request)\n\n${git('diff')}\n\n${notes}`);
  output('tag', tag);
  output('version', v);
  if (dryRun) {
    summary(`Dry run: no pull request opened for ${tag}.`);
    return;
  }

  git('checkout', '-B', branch);
  git('add', '--', ...changed);
  git('-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
    'commit', '-m', `Release ${tag}${direct ? ' [skip ci]' : ''}`);
  const attest = direct?.prepare(branch, defaultBranch);
  git('push', '--force', remoteUrl(), `HEAD:refs/heads/${branch}`);
  const pr = await request('POST', `/repos/${repo}/pulls`, {
    title: `Release ${tag}`,
    head: branch,
    base: defaultBranch,
    body,
    draft: false,
  });
  const labels = input('labels').split(/[\n,]/).map((l) => l.trim()).filter(Boolean);
  if (direct?.last) labels.push('merge-last');
  if (labels.length) await request('POST', `/repos/${repo}/issues/${pr.number}/labels`, { labels });
  output('pull-request', pr.html_url);
  if (direct) {
    await attest(pr);
    await direct.finish(pr.number);
    return;
  }
  summary(`Opened ${pr.html_url}. It merges once its checks pass, and the merge tags ${tag}.`);
}

async function main() {
  if (input('direct-release') === 'resume') {
    if (!direct.last) throw new Error('Only KScript releases wait for Merge last');
    return direct.finish();
  }
  if (direct && input('version-files') !== direct.file) throw new Error('Unexpected direct release file');
  const prefix = input('tag-prefix') || 'v';
  const specs = files.parseSpecs(input('version-files'));
  const publish = input('publish') !== 'false';
  const dryRun = input('dry-run') === 'true';
  const initial = semver.parse(input('initial-version') || '0.1.0');
  if (!initial) throw new Error(`initial-version is not a version: ${input('initial-version')}`);
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH || '/dev/null', 'utf8') || '{}');
  const defaultBranch = event.repository?.default_branch || 'main';
  const isPush = process.env.GITHUB_EVENT_NAME === 'push';

  const tags = semver.versionTags(git('tag', '-l').split('\n').filter(Boolean), prefix);
  const latest = tags[0] || null;
  const hasTag = (v) => tags.some((t) => t.tag === `${prefix}${semver.format(v)}`);
  // The changelog runs from the newest release below `v`; candidates (-rc.N) don't end one.
  const previousBelow = (v) => tags.find((t) => !t.version.pre && semver.compare(t.version, v) < 0) || null;

  // 1. The code already names a version that has no tag: release exactly that.
  if (specs.length) {
    const declared = semver.parse(files.read(specs[0], fs.readFileSync(specs[0].file, 'utf8')));
    if (!declared) throw new Error(`${specs[0].file} has a version I can't read`);
    if (!hasTag(declared) && (!latest || semver.compare(declared, latest.version) > 0)) {
      const previous = previousBelow(declared);
      const entries = await entriesSince(previous?.tag, defaultBranch);
      await tagAndRelease({
        tag: `${prefix}${semver.format(declared)}`, version: declared, entries, previous: previous?.tag, publish, dryRun,
      });
      return;
    }
    if (isPush) {
      console.log(`${specs[0].file} names ${semver.format(declared)}, which is already tagged: nothing to release.`);
      return;
    }
  } else if (isPush) {
    console.log('Pushes only release a version named in version-files; nothing to do.');
    return;
  }

  // 2. Work out the next version from what changed since the last release.
  if (latest && !latest.version.pre && git('rev-list', '--count', `${latest.tag}..HEAD`) === '0') {
    summary(`Nothing to release: ${defaultBranch} is ${latest.tag}.`);
    return;
  }
  const previous = latest ? previousBelow(semver.nextVersion(latest.version, 'patch')) : null;
  const entries = await entriesSince(previous?.tag, defaultBranch);
  const version = latest ? semver.nextVersion(latest.version, changelog.level(entries)) : initial;
  const tag = `${prefix}${semver.format(version)}`;
  console.log(`Last release ${latest?.tag || '(none)'}; ${entries.length} changes since; next ${tag}.`);

  if (specs.length || input('notes-file')) {
    await openReleasePullRequest({ tag, version, entries, previous: previous?.tag, specs, defaultBranch, dryRun });
  } else {
    await tagAndRelease({ tag, version, entries, previous: previous?.tag, publish, dryRun });
  }
}

main().catch((err) => {
  console.log(`::error::${err.message}`);
  process.exit(1);
});
