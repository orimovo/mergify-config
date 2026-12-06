'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { limitFromProperties, parseLimit, parseIgnore, overLimit } = require('../ci-ok/time-limit');

const job = (name, minutes, extra = {}) => ({
  name,
  status: 'completed',
  conclusion: 'success',
  started_at: '2026-12-06T10:00:00Z',
  completed_at: new Date(Date.parse('2026-12-06T10:00:00Z') + minutes * 60000).toISOString(),
  ...extra,
});

test('reads the limit from the test-time-limit property', () => {
  const props = [{ property_name: 'merge-queue', value: 'on' }, { property_name: 'test-time-limit', value: '15' }];
  assert.deepEqual(limitFromProperties(props), { limit: 15 });
});

for (const empty of [undefined, null, '', '  ']) {
  test(`no limit when the value is ${JSON.stringify(empty)}`, () => {
    assert.deepEqual(parseLimit(empty), { limit: null });
  });
}

test('no limit when the property is absent', () => {
  assert.deepEqual(limitFromProperties([{ property_name: 'merge-queue', value: 'on' }]), { limit: null });
  assert.deepEqual(limitFromProperties(undefined), { limit: null });
});

for (const bad of ['ten', '0', '-5', '5m']) {
  test(`a value of ${JSON.stringify(bad)} is an error`, () => {
    const result = parseLimit(bad);
    assert.equal(result.limit, null);
    assert.match(result.error, /not a number of minutes/);
  });
}

test('passes when every job is within the limit', () => {
  const { over, timed } = overLimit([job('lint', 2), job('test', 9.9)], 10);
  assert.deepEqual(over, []);
  assert.deepEqual(timed.map((j) => j.name), ['test', 'lint']);
});

test('names each job over the limit', () => {
  const { over } = overLimit([job('lint', 2), job('test (linux)', 12), job('test (mac)', 11)], 10);
  assert.deepEqual(over.map((j) => j.name), ['test (linux)', 'test (mac)']);
});

test('a job exactly at the limit passes', () => {
  assert.deepEqual(overLimit([job('test', 10)], 10).over, []);
});

test('failed jobs are timed too', () => {
  assert.equal(overLimit([job('test', 20, { conclusion: 'failure' })], 10).over.length, 1);
});

test('skipped, running and unstarted jobs are not timed', () => {
  const jobs = [
    job('skipped', 0, { conclusion: 'skipped' }),
    job('ci-ok', 0, { status: 'in_progress', completed_at: null }),
    job('queued', 0, { status: 'queued', started_at: null, completed_at: null }),
  ];
  assert.deepEqual(overLimit(jobs, 1).timed, []);
});

test('ignored jobs are not timed', () => {
  const ignore = parseIgnore('# release builds\nbuild*\npackage\n');
  assert.deepEqual(ignore, ['build*', 'package']);
  const { over } = overLimit([job('build (android)', 30), job('package', 30), job('packager', 30)], 10, ignore);
  assert.deepEqual(over.map((j) => j.name), ['packager']);
});
