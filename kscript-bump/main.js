'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const pins = require('./pins');

const input = (name) => (process.env[`INPUT_${name.toUpperCase().replace(/ /g, '_')}`] || '').trim();
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const api = process.env.GITHUB_API_URL || 'https://api.github.com';
const server = process.env.GITHUB_SERVER_URL || 'https://github.com';
const repo = process.env.GITHUB_REPOSITORY;
const token = input('token');
const kscriptRepo = input('kscript-repo') || 'orimovo/kscript';
const dryRun = input('dry-run') === 'true';
const PREFIX = 'chore/kscript-';

async function request(method, route, body, { allow404 = false } = {}) {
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
  if (allow404 && res.status === 404) return null;
  if (!res.ok) throw new Error(`${method} ${route.split('?')[0]} failed: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}
function summary(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}

// The commit a release tag names (an annotated tag points at a tag object first).
async function tagCommit(tag) {
  const ref = await request('GET', `/repos/${kscriptRepo}/git/ref/tags/${encodeURIComponent(tag)}`);
  let { sha, type } = ref.object;
  while (type === 'tag') ({ sha, type } = (await request('GET', `/repos/${kscriptRepo}/git/tags/${sha}`)).object);
  return sha;
}

async function main() {
  const files = input('files').split('\n').map((f) => f.trim()).filter(Boolean);
  if (!files.length) throw new Error('files is empty');

  const release = input('version')
    ? await request('GET', `/repos/${kscriptRepo}/releases/tags/v${input('version').replace(/^v/, '')}`)
    : await request('GET', `/repos/${kscriptRepo}/releases/latest`);
  const tag = release.tag_name;
  const version = tag.replace(/^v/, '');
  output('version', version);
  const sha = await tagCommit(tag);

  const changed = [];
  let from = null;
  for (const file of files) {
    const before = fs.readFileSync(file, 'utf8');
    const { text, from: was } = pins.update(file, before, version, sha);
    if (was === null) throw new Error(`${file} names no KScript version`);
    from = from || was;
    if (text !== before) {
      changed.push(file);
      if (!dryRun) fs.writeFileSync(file, text);
    }
  }
  if (!changed.length) {
    summary(`Already on KScript ${version}.`);
    return;
  }

  const owner = repo.split('/')[0];
  const branch = `${PREFIX}${version}`;
  const { default_branch: base } = await request('GET', `/repos/${repo}`);
  const open = await request('GET', `/repos/${repo}/pulls?state=open&base=${encodeURIComponent(base)}&per_page=100`);
  const mine = open.find((p) => p.head.ref === branch && p.head.repo?.full_name === repo);
  if (mine) {
    output('pull-request', mine.html_url);
    summary(`The pull request for KScript ${version} is already open: ${mine.html_url}`);
    return;
  }
  if (await request('GET', `/repos/${repo}/git/ref/heads/${branch}`, null, { allow404: true })) {
    // A branch with no open pull request was closed by hand: don't open it again.
    const closed = await request('GET', `/repos/${repo}/pulls?state=closed&head=${owner}:${branch}`);
    summary(`${branch} already exists${closed[0] ? ` (${closed[0].html_url}, closed)` : ''}; nothing opened.`
      + ' Delete the branch to have the next run open it again.');
    return;
  }

  const title = `Bump KScript to ${version}`;
  const body = [
    `Moves KScript from ${from} to [${version}](${server}/${kscriptRepo}/releases/tag/${tag}), its newest release.`,
    '',
    changed.map((f) => `- \`${f}\``).join('\n'),
    '',
    'Opened by the KScript bump workflow (orimovo/mergify-config `kscript-bump`). The merge queue merges it once',
    'ci-ok is green, and the merge deploys it. If CI fails it stays open: fix it here or close it.',
  ].join('\n');

  if (dryRun) {
    summary(`Would open "${title}" from ${branch} changing ${changed.join(', ')}.`);
    return;
  }

  git('config', 'user.name', 'github-actions[bot]');
  git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
  git('checkout', '-b', branch);
  git('add', '--', ...changed);
  git('commit', '-m', title);
  const remote = `${server.replace('://', `://x-access-token:${token}@`)}/${repo}.git`;
  execFileSync('git', ['push', remote, `HEAD:refs/heads/${branch}`], { stdio: 'inherit' });

  const pr = await request('POST', `/repos/${repo}/pulls`, { title, head: branch, base, body, draft: false });
  output('pull-request', pr.html_url);
  summary(`Opened ${pr.html_url}`);

  // An older bump still open is out of date now: this one replaces it.
  for (const old of open) {
    if (!old.head.ref.startsWith(PREFIX) || old.head.ref === branch || old.head.repo?.full_name !== repo) continue;
    await request('POST', `/repos/${repo}/issues/${old.number}/comments`, { body: `Replaced by #${pr.number} (KScript ${version}).` });
    await request('PATCH', `/repos/${repo}/pulls/${old.number}`, { state: 'closed' });
    await request('DELETE', `/repos/${repo}/git/refs/heads/${old.head.ref}`, null, { allow404: true });
    summary(`Closed #${old.number} (${old.head.ref}), replaced by #${pr.number}.`);
  }
}

main().catch((err) => {
  console.log(`::error::${err.message}`);
  process.exitCode = 1;
});
