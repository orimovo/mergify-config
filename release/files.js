'use strict';
const path = require('node:path');

// A version file is a path, optionally followed by " :: " and a regular expression whose first group is the
// version. Without one the format is known from the file name.
function parseSpecs(text) {
  return String(text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => {
      const [file, pattern] = l.split(/\s+::\s+/);
      return { file: file.trim(), pattern: pattern ? new RegExp(pattern.trim(), 'm') : null };
    });
}

const KNOWN = {
  'package.json': /^\s*"version"\s*:\s*"([^"]+)"/m,
  'pubspec.yaml': /^version:\s*([^\s+#]+)/m,
  'pyproject.toml': /^version\s*=\s*"([^"]+)"/m,
  'Cargo.toml': /^version\s*=\s*"([^"]+)"/m,
  VERSION: /^\s*(\S+)\s*$/,
};

function patternFor(spec) {
  if (spec.pattern) return spec.pattern;
  const known = KNOWN[path.basename(spec.file)];
  if (!known) throw new Error(`${spec.file}: no pattern given and not a file I know (${Object.keys(KNOWN).join(', ')})`);
  return known;
}

function read(spec, text) {
  const m = patternFor(spec).exec(text);
  if (!m || m[1] === undefined) throw new Error(`${spec.file}: no version found`);
  return m[1];
}

// Replaces only the version inside the match, so the rest of the file stays byte for byte. pubspec.yaml's build
// number (+31) goes up by one with each release, as the stores require.
function write(spec, text, version) {
  const re = patternFor(spec);
  const m = re.exec(text);
  if (!m || m[1] === undefined) throw new Error(`${spec.file}: no version found`);
  const at = m.index + m[0].indexOf(m[1]);
  let out = text.slice(0, at) + version + text.slice(at + m[1].length);
  if (!spec.pattern && path.basename(spec.file) === 'pubspec.yaml') {
    out = out.replace(/^(version:\s*[^\s+#]+)\+(\d+)/m, (_, v, n) => `${v}+${+n + 1}`);
  }
  return out;
}

// package-lock.json repeats the version twice. It is rewritten the way npm writes it.
function writePackageLock(text, version) {
  const lock = JSON.parse(text);
  lock.version = version;
  if (lock.packages && lock.packages['']) lock.packages[''].version = version;
  return `${JSON.stringify(lock, null, 2)}\n`;
}

module.exports = { parseSpecs, read, write, writePackageLock };
