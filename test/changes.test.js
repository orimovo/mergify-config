'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parsePatterns, touchesCode } = require('../changes/inert');

// The default list is read from action.yml so the test covers what ships.
const actionYml = fs.readFileSync(path.join(__dirname, '../changes/action.yml'), 'utf8');
const block = actionYml.match(/inert:[\s\S]*?default: \|\n((?: {6}.*\n)+)/)[1];
const inert = parsePatterns(block);

const inertFiles = [
  'README.md',
  'docs/guide/setup.md',
  'docs/img/queue.png',
  'packages/api/README.md',
  'LICENSE',
  'LICENSE.txt',
  '.github/ISSUE_TEMPLATE/bug.yml',
  '.github/PULL_REQUEST_TEMPLATE/default.md',
];
const codeFiles = [
  'src/index.ts',
  '.github/workflows/ci.yml',
  '.mergify.yml',
  'package.json',
  'docs.ts',
  'mydocs/a.txt',
  'LICENSES/x',
  'README.mdx',
  'src/notes.md.ts',
];

for (const file of inertFiles) {
  test(`inert: ${file}`, () => assert.equal(touchesCode([file], inert), false));
}
for (const file of codeFiles) {
  test(`code: ${file}`, () => assert.equal(touchesCode([file], inert), true));
}

test('one code file among inert files is code', () => {
  assert.equal(touchesCode([...inertFiles, 'src/index.ts'], inert), true);
});

test('an empty or unreadable file list is code', () => {
  assert.equal(touchesCode([], inert), true);
  assert.equal(touchesCode(undefined, inert), true);
});

test('code-paths wins over an inert pattern', () => {
  const code = parsePatterns('content/**\nlib/**/*.md');
  assert.equal(touchesCode(['content/blog/post.md'], inert, code), true);
  assert.equal(touchesCode(['lib/README.md'], inert, code), true);
  assert.equal(touchesCode(['README.md'], inert, code), false);
});

test('comments and blank lines in a pattern list are ignored', () => {
  assert.equal(parsePatterns('# note\n\n  docs/**  \n').length, 1);
});
