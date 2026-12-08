'use strict';

// Versions are MAJOR.MINOR.PATCH with an optional -prerelease part. Build metadata (+N) is not part of a tag.
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function parse(text) {
  const m = SEMVER.exec(String(text).trim());
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || '' };
}

const format = (v) => `${v.major}.${v.minor}.${v.patch}${v.pre ? `-${v.pre}` : ''}`;

function comparePre(a, b) {
  if (a === b) return 0;
  if (!a) return 1; // a release sorts above its prereleases
  if (!b) return -1;
  const as = a.split('.');
  const bs = b.split('.');
  for (let i = 0; i < Math.max(as.length, bs.length); i += 1) {
    if (as[i] === undefined) return -1;
    if (bs[i] === undefined) return 1;
    const an = /^\d+$/.test(as[i]);
    const bn = /^\d+$/.test(bs[i]);
    if (an && bn && +as[i] !== +bs[i]) return +as[i] - +bs[i];
    if (an !== bn) return an ? -1 : 1;
    if (!an && as[i] !== bs[i]) return as[i] < bs[i] ? -1 : 1;
  }
  return 0;
}

function compare(a, b) {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch || comparePre(a.pre, b.pre);
}

// Tags that read as <prefix><semver>, highest first. Anything else (relay-v1.0.0, v1, latest) is ignored.
function versionTags(tags, prefix) {
  return tags
    .filter((tag) => tag.startsWith(prefix))
    .map((tag) => ({ tag, version: parse(tag.slice(prefix.length)) }))
    .filter((t) => t.version)
    .sort((x, y) => compare(y.version, x.version));
}

// 0.x treats a breaking change as minor, as semver allows before 1.0.
function bump(version, level) {
  const v = { ...version, pre: '' };
  if (level === 'major' && v.major === 0) level = 'minor';
  if (level === 'major') return { major: v.major + 1, minor: 0, patch: 0, pre: '' };
  if (level === 'minor') return { major: v.major, minor: v.minor + 1, patch: 0, pre: '' };
  return { major: v.major, minor: v.minor, patch: v.patch + 1, pre: '' };
}

// What comes after the newest tag. A prerelease (v1.2.0-rc.2) is promoted to its release (v1.2.0) rather than bumped
// past, so the candidates people tested become the release.
function nextVersion(latest, level) {
  if (latest.pre) return { ...latest, pre: '' };
  return bump(latest, level);
}

module.exports = { parse, format, compare, versionTags, bump, nextVersion };
