'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const pins = require('../kscript-bump/pins');

const SHA = 'c68d23a7b73f2f8cca4bb34866eec26bc2aae483';
const NEW = 'a'.repeat(40);

test('moves the kscript key of a kscript.json and nothing else', () => {
  const text = '{\n  "name": "site",\n  "kscript": "0.65.0",\n  "libraries": { "x": { "commit": "1ca5" } }\n}\n';
  const { text: out, from } = pins.update('site/kscript.json', text, '0.66.0');
  assert.equal(from, '0.65.0');
  assert.equal(out, text.replace('"0.65.0"', '"0.66.0"'));
});

test('keeps a Dockerfile version\'s v prefix, or its absence', () => {
  const v = pins.update('Dockerfile.kscript', 'FROM x\nARG KSCRIPT_VERSION=v0.65.3\nRUN y\n', '0.66.0');
  assert.equal(v.text, 'FROM x\nARG KSCRIPT_VERSION=v0.66.0\nRUN y\n');
  assert.equal(v.from, '0.65.3');
  const bare = pins.update('Dockerfile.kscript', 'ARG KSCRIPT_VERSION=0.65.3\n', '0.66.0', SHA);
  assert.equal(bare.text, 'ARG KSCRIPT_VERSION=0.66.0\n');
});

test('moves a commit pin to the release commit with its version', () => {
  const text = `ARG KSCRIPT_REF=${SHA}\nARG KSCRIPT_VERSION=0.65.3\nRUN git fetch origin "$KSCRIPT_REF"\n`;
  const { text: out } = pins.update('Dockerfile.kscript', text, '0.66.0', NEW);
  assert.equal(out, `ARG KSCRIPT_REF=${NEW}\nARG KSCRIPT_VERSION=0.66.0\nRUN git fetch origin "$KSCRIPT_REF"\n`);
  assert.throws(() => pins.update('Dockerfile.kscript', text, '0.66.0', 'abc123'), /full SHA/);
});

test('a file already on the version comes back unchanged', () => {
  const text = 'ARG KSCRIPT_VERSION=v0.66.0\n';
  assert.equal(pins.update('Dockerfile', text, '0.66.0').text, text);
});

test('reports a file with no pin, and refuses an unknown file or version', () => {
  assert.equal(pins.update('kscript.json', '{"name":"x"}', '0.66.0').from, null);
  assert.equal(pins.update('Dockerfile', 'FROM x\n', '0.66.0').from, null);
  assert.throws(() => pins.update('package.json', '{}', '0.66.0'), /don't know/);
  assert.throws(() => pins.update('kscript.json', '{}', 'latest'), /not a version/);
});
