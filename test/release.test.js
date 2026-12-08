'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const semver = require('../release/semver');
const { kind, level, releaseNotes, addToChangelog } = require('../release/changelog');
const files = require('../release/files');

const v = (text) => semver.parse(text);
const f = (version) => semver.format(version);

test('reads only <prefix><semver> tags, highest first', () => {
  const tags = semver.versionTags(['v0.9.0', 'relay-v9.0.0', 'v1', 'v0.10.0', 'v0.10.1-rc.1', 'latest'], 'v');
  assert.deepEqual(tags.map((t) => t.tag), ['v0.10.1-rc.1', 'v0.10.0', 'v0.9.0']);
});

test('orders prereleases below their release, numerically', () => {
  assert.ok(semver.compare(v('1.0.0-rc.2'), v('1.0.0')) < 0);
  assert.ok(semver.compare(v('1.0.0-rc.10'), v('1.0.0-rc.9')) > 0);
});

test('bumps by level, with breaking as minor before 1.0', () => {
  assert.equal(f(semver.nextVersion(v('1.5.1'), 'patch')), '1.5.2');
  assert.equal(f(semver.nextVersion(v('1.5.1'), 'minor')), '1.6.0');
  assert.equal(f(semver.nextVersion(v('1.5.1'), 'major')), '2.0.0');
  assert.equal(f(semver.nextVersion(v('0.11.1'), 'major')), '0.12.0');
});

test('promotes a release candidate instead of bumping past it', () => {
  assert.equal(f(semver.nextVersion(v('0.26.70-rc.2'), 'minor')), '0.26.70');
});

test('kinds come from labels, branch prefixes and conventional titles', () => {
  assert.equal(kind({ title: 'Add x', ref: 'feat/x', labels: [] }), 'feature');
  assert.equal(kind({ title: 'Add x', ref: 'claude/x', labels: ['enhancement'] }), 'feature');
  assert.equal(kind({ title: 'feat(api)!: drop v1', ref: 'x', labels: [] }), 'breaking');
  assert.equal(kind({ title: 'Stop a crash', ref: 'fix/crash', labels: [] }), 'fix');
  assert.equal(kind({ title: 'Bump x', ref: 'dependabot/npm/x', labels: [], bot: true }), 'deps');
  assert.equal(kind({ title: 'Pin ci-ok', ref: 'ci/pin', labels: [] }), 'maintenance');
  assert.equal(kind({ title: 'Make it faster', ref: 'claude/x', labels: [] }), 'other');
});

test('the strongest change decides the level', () => {
  assert.equal(level([{ title: 'a', ref: 'x', labels: [] }]), 'patch');
  assert.equal(level([{ title: 'a', ref: 'x', labels: [] }, { title: 'b', ref: 'feat/b', labels: [] }]), 'minor');
  assert.equal(level([{ title: 'b', ref: 'breaking/b', labels: [] }]), 'major');
  assert.equal(level([]), 'patch');
});

test('release notes group changes and link the comparison', () => {
  const notes = releaseNotes([
    { title: 'New thing', number: 3, ref: 'feat/x', labels: [] },
    { title: 'Tidy CI', number: 4, ref: 'ci/x', labels: [] },
    { title: 'Direct push', number: null, ref: '', labels: [] },
  ], { repo: 'o/r', previous: 'v1.0.0', tag: 'v1.1.0' });
  assert.match(notes, /### New\n\n- New thing \(#3\)/);
  assert.match(notes, /### Changes\n\n- Direct push\n/);
  assert.match(notes, /### Maintenance\n\n- Tidy CI \(#4\)/);
  assert.match(notes, /compare\/v1\.0\.0\.\.\.v1\.1\.0/);
});

const entries = [
  { title: 'Timed unlocks', number: 9, ref: 'feat/unlock', labels: [] },
  { title: 'Tidy CI', number: 10, ref: 'ci/x', labels: [] },
];

test('a plain changelog gets a section above the newest', () => {
  const out = addToChangelog('# Changelog\n\n## 0.11.1\n\n- Moved.\n', '0.12.0', entries, '2026-12-08');
  assert.equal(out, '# Changelog\n\n## 0.12.0\n\n- Timed unlocks (#9)\n\n## 0.11.1\n\n- Moved.\n');
});

test('Keep a Changelog: a dated section under Unreleased, keeping what was written there', () => {
  const before = '# Changelog\n\n## [Unreleased]\n\n## [1.5.1] - 2026-12-06\n\n### Changed\n\n- Moved.\n';
  const out = addToChangelog(before, '1.5.2', entries, '2026-12-08');
  assert.equal(out, '# Changelog\n\n## [Unreleased]\n\n## [1.5.2] - 2026-12-08\n\n### Changed\n\n- Timed unlocks (#9)\n\n'
    + '## [1.5.1] - 2026-12-06\n\n### Changed\n\n- Moved.\n');
  const written = '# Changelog\n\n## [Unreleased]\n\n### Added\n\n- Hand written.\n\n## [1.5.1] - 2026-12-06\n';
  assert.match(addToChangelog(written, '1.5.2', entries, '2026-12-08'),
    /## \[Unreleased\]\n\n## \[1\.5\.2\] - 2026-12-08\n\n### Added\n\n- Hand written\.\n\n- Timed unlocks \(#9\)\n\n## \[1\.5\.1\]/);
});

test('a missing changelog is started', () => {
  assert.equal(addToChangelog('', '0.1.0', entries, 'd'), '# Changelog\n\n## 0.1.0\n\n- Timed unlocks (#9)\n');
});

test('version files keep everything but the version', () => {
  const pkg = '{\n  "name": "keyhop",\n  "version": "0.11.1",\n  "dependencies": { "x": { "version": "9.9.9" } }\n}\n';
  const spec = files.parseSpecs('package.json')[0];
  assert.equal(files.read(spec, pkg), '0.11.1');
  assert.equal(files.write(spec, pkg, '0.12.0'), pkg.replace('0.11.1', '0.12.0'));

  const pubspec = files.parseSpecs('pubspec.yaml')[0];
  assert.equal(files.read(pubspec, 'name: f\nversion: 0.1.30+31\n'), '0.1.30');
  assert.equal(files.write(pubspec, 'name: f\nversion: 0.1.30+31\n', '0.1.31'), 'name: f\nversion: 0.1.31+32\n');

  const dart = files.parseSpecs("app/lib/ui/whats_new_screen.dart :: ^const appVersion = '([^']+)';")[0];
  const src = "import 'x';\nconst appVersion = '0.26.70-rc.2';\n";
  assert.equal(files.read(dart, src), '0.26.70-rc.2');
  assert.equal(files.write(dart, src, '0.26.70'), "import 'x';\nconst appVersion = '0.26.70';\n");

  const version = files.parseSpecs('VERSION')[0];
  assert.equal(files.write(version, '0.65.0\n', '0.66.0'), '0.66.0\n');
});

test('package-lock.json gets both copies of the version', () => {
  const lock = JSON.stringify({ name: 'x', version: '1.0.0', packages: { '': { version: '1.0.0' }, 'node_modules/y': { version: '2.0.0' } } });
  const out = JSON.parse(files.writePackageLock(lock, '1.0.1'));
  assert.equal(out.version, '1.0.1');
  assert.equal(out.packages[''].version, '1.0.1');
  assert.equal(out.packages['node_modules/y'].version, '2.0.0');
});

test('an unknown file without a pattern is refused', () => {
  assert.throws(() => files.read(files.parseSpecs('app.gradle')[0], 'x'), /no pattern given/);
});
