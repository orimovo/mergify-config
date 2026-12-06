'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { verdict } = require('../ci-ok/verdict');

test('passes when every job succeeded or was skipped', () => {
  const result = verdict({ changes: { result: 'success' }, test: { result: 'skipped' } });
  assert.equal(result.ok, true);
  assert.deepEqual(result.blocking, []);
});

test('passes with no needed jobs', () => {
  assert.equal(verdict({}).ok, true);
});

for (const bad of ['failure', 'cancelled', 'neutral', undefined]) {
  test(`blocks on a job whose result is ${bad}`, () => {
    const result = verdict({ lint: { result: 'success' }, test: { result: bad } });
    assert.equal(result.ok, false);
    assert.deepEqual(result.blocking.map((job) => job.name), ['test']);
  });
}

for (const invalid of [undefined, null, 'success', [], 3]) {
  test(`blocks on a needs value of ${JSON.stringify(invalid)}`, () => {
    const result = verdict(invalid);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid-needs');
  });
}

test('deliberately red: proves the queue holds a failing pull request', () => assert.equal(1, 2));
