'use strict';

// An entry is one change on the default branch: a merged pull request, or a commit pushed without one.
//   { title, number, ref, labels: [], bot: bool }

const has = (labels, names) => labels.some((label) => names.includes(label.toLowerCase()));
const startsWith = (ref, prefixes) => prefixes.some((p) => ref.toLowerCase().startsWith(p));

// The kind decides both the section an entry is listed under and how far the version moves. Signals, strongest
// first: a label, the branch prefix the repos already use for their own release bumps, a conventional-commit title.
function kind(entry) {
  const labels = entry.labels || [];
  const ref = entry.ref || '';
  const title = entry.title || '';
  if (has(labels, ['breaking-change', 'breaking']) || startsWith(ref, ['breaking/']) || /^\w+(\([^)]*\))?!:/.test(title)) {
    return 'breaking';
  }
  if (entry.bot || has(labels, ['dependencies']) || startsWith(ref, ['dependabot/', 'renovate/', 'deps/'])) return 'deps';
  if (has(labels, ['feature', 'enhancement', 'feat']) || startsWith(ref, ['feat/', 'feature/']) || /^feat(\([^)]*\))?:/i.test(title)) {
    return 'feature';
  }
  if (has(labels, ['fix', 'bug']) || startsWith(ref, ['fix/', 'bugfix/', 'hotfix/']) || /^fix(\([^)]*\))?:/i.test(title)) {
    return 'fix';
  }
  if (
    has(labels, ['maintenance', 'chore', 'ci', 'documentation', 'docs'])
    || startsWith(ref, ['ci/', 'chore/', 'docs/', 'build/', 'refactor/', 'test/', 'release/', 'infra/', 'style/'])
    || /^(chore|ci|docs|build|refactor|test|style)(\([^)]*\))?:/i.test(title)
  ) {
    return 'maintenance';
  }
  return 'other';
}

function level(entries) {
  const kinds = new Set(entries.map(kind));
  if (kinds.has('breaking')) return 'major';
  if (kinds.has('feature')) return 'minor';
  return 'patch';
}

const SECTIONS = [
  ['breaking', 'Breaking changes'],
  ['feature', 'New'],
  ['fix', 'Fixes'],
  ['other', 'Changes'],
  ['maintenance', 'Maintenance'],
  ['deps', 'Dependencies'],
];

const line = (entry) => `- ${entry.title}${entry.number ? ` (#${entry.number})` : ''}`;

function grouped(entries, kinds) {
  const out = [];
  for (const [k, heading] of SECTIONS) {
    if (!kinds.includes(k)) continue;
    const items = entries.filter((e) => kind(e) === k);
    if (items.length) out.push({ heading, lines: items.map(line) });
  }
  return out;
}

// The GitHub release body: every change, grouped, and a compare link.
function releaseNotes(entries, { repo, previous, tag, server = 'https://github.com' }) {
  const parts = [];
  for (const { heading, lines } of grouped(entries, SECTIONS.map(([k]) => k))) {
    parts.push(`### ${heading}\n\n${lines.join('\n')}`);
  }
  if (!parts.length) parts.push('No changes since the last release.');
  if (previous) parts.push(`**Full changelog:** ${server}/${repo}/compare/${previous}...${tag}`);
  return `${parts.join('\n\n')}\n`;
}

// CHANGELOG.md lists what people notice, so maintenance and dependency bumps stay out of it.
function changelogLines(entries) {
  const lines = grouped(entries, ['breaking', 'feature', 'fix', 'other']).flatMap((g) => g.lines);
  return lines.length ? lines : ['- Maintenance and dependency updates.'];
}

// Adds a section for this version to a changelog. Two layouts are kept as they are:
//   Keep a Changelog: "## [Unreleased]" then "## [1.2.3] - 2026-12-08". The new section goes under Unreleased.
//   Plain: "## 1.2.3" sections, newest first. The new section goes above the newest.
// Text already written under Unreleased is moved into the new section, above the generated lines.
function addToChangelog(text, version, entries, date) {
  const lines = changelogLines(entries);
  const keep = /^## \[Unreleased\][^\n]*$/im.exec(text);
  if (keep) {
    const start = keep.index + keep[0].length;
    const nextHeading = /^## /m.exec(text.slice(start));
    const end = nextHeading ? start + nextHeading.index : text.length;
    const unreleased = text.slice(start, end).trim();
    const body = unreleased ? `${unreleased}\n\n${lines.join('\n')}` : `### Changed\n\n${lines.join('\n')}`;
    const section = `\n\n## [${version}] - ${date}\n\n${body}\n\n`;
    return `${text.slice(0, start)}${section}${text.slice(end).replace(/^\n+/, '')}`.replace(/\n*$/, '\n');
  }
  const section = `## ${version}\n\n${lines.join('\n')}\n\n`;
  const first = /^## /m.exec(text);
  if (first) return text.slice(0, first.index) + section + text.slice(first.index);
  const head = text.trim() ? `${text.replace(/\n*$/, '')}\n\n` : '# Changelog\n\n';
  return `${head}${section}`.replace(/\n*$/, '\n');
}

module.exports = { kind, level, releaseNotes, changelogLines, addToChangelog };
