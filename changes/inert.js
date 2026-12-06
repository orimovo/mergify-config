'use strict';

// Glob to RegExp. `**/` spans any number of directories (including none),
// `**` spans anything, `*` stays inside one path segment.
function globToRegExp(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        out += '(?:.*/)?';
        i += 2;
      } else {
        out += '.*';
        i += 1;
      }
    } else if (ch === '*') {
      out += '[^/]*';
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`);
}

function parsePatterns(text) {
  return String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map(globToRegExp);
}

// True unless every file is inert. An empty or unknown file list counts as
// code: the gate must never skip checks on a diff it could not read.
function touchesCode(files, inertPatterns, codePatterns = []) {
  if (!Array.isArray(files) || files.length === 0) return true;
  return files.some(
    (file) =>
      codePatterns.some((re) => re.test(file)) || !inertPatterns.some((re) => re.test(file)),
  );
}

module.exports = { globToRegExp, parsePatterns, touchesCode };
