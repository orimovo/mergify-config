'use strict';

// Where a repo pins KScript, and how to move each pin to a release. A pin file is one of:
//   kscript.json          "kscript": "0.65.3"
//   a Dockerfile          ARG KSCRIPT_VERSION=v0.65.3 (or 0.65.3: the file's own form is kept)
//                         ARG KSCRIPT_REF=<the release tag's full commit SHA>
// Each returns { text, from } where from is the version the file named before, or null when it names none.

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function kind(path) {
  const name = path.split('/').pop();
  if (name === 'kscript.json') return 'kscript-json';
  if (/^Dockerfile/.test(name) || /\.Dockerfile$/.test(name)) return 'dockerfile';
  return null;
}

function updateKscriptJson(text, version) {
  const re = /("kscript"\s*:\s*")([^"]*)(")/;
  const m = text.match(re);
  if (!m) return { text, from: null };
  return { text: text.replace(re, `$1${version}$3`), from: m[2] };
}

function updateDockerfile(text, version, sha) {
  let from = null;
  let out = text.replace(/^(ARG\s+KSCRIPT_VERSION=)(v?)(\S+)$/m, (_, head, v, old) => {
    from = old;
    return `${head}${v}${version}`;
  });
  if (/^ARG\s+KSCRIPT_REF=[0-9a-f]{40}$/m.test(out)) {
    if (!sha || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('KSCRIPT_REF needs the release commit\'s full SHA');
    out = out.replace(/^(ARG\s+KSCRIPT_REF=)[0-9a-f]{40}$/m, `$1${sha}`);
  }
  return { text: out, from };
}

function update(path, text, version, sha) {
  if (!VERSION.test(version)) throw new Error(`not a version: ${version}`);
  switch (kind(path)) {
    case 'kscript-json': return updateKscriptJson(text, version);
    case 'dockerfile': return updateDockerfile(text, version, sha);
    default: throw new Error(`${path}: not a kscript.json or a Dockerfile, so I don't know where its KScript pin is`);
  }
}

module.exports = { VERSION, kind, update };
