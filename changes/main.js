'use strict';
const fs = require('node:fs');
const { parsePatterns, touchesCode } = require('./inert');

// GitHub lists at most 3000 files for a pull request. At that size the list
// may be cut short, so it is treated as unreadable.
const MAX_LISTED_FILES = 3000;

async function listFiles({ api, repo, number, token }) {
  const files = [];
  for (let page = 1; files.length < MAX_LISTED_FILES; page += 1) {
    const res = await fetch(`${api}/repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`, {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
      },
    });
    if (!res.ok) throw new Error(`listing files failed: ${res.status}`);
    const batch = await res.json();
    for (const file of batch) {
      files.push(file.filename);
      // A rename away from a code path changes code too.
      if (file.previous_filename) files.push(file.previous_filename);
    }
    if (batch.length < 100) return files;
  }
  return null;
}

async function decide() {
  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const number = event.pull_request && event.pull_request.number;
  if (!number) return { code: true, why: 'not-a-pull-request' };

  const files = await listFiles({
    api: process.env.GITHUB_API_URL || 'https://api.github.com',
    repo: process.env.GITHUB_REPOSITORY,
    number,
    token: process.env.INPUT_TOKEN,
  });
  if (files === null) return { code: true, why: 'too-many-files' };

  const code = touchesCode(
    files,
    parsePatterns(process.env.INPUT_INERT),
    parsePatterns(process.env['INPUT_CODE-PATHS']),
  );
  return { code, why: code ? 'code-changed' : 'inert-only', count: files.length };
}

decide()
  .catch((error) => ({ code: true, why: 'diff-unreadable', error: error.message }))
  .then((result) => {
    console.log(JSON.stringify(result));
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `code=${result.code}\n`);
  });
