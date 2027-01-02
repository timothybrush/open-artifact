// What the agent apps' plugins carry, read as a strict plugin scanner reads it. Hermes Agent scans a plugin before
// `hermes plugins install` and `update` put it in place: some findings it asks about, these it refuses, and `--force`
// does not change that. Each one here was a false alarm that kept people from installing the plugin:
//
//  (a) Text with the shape of a provider's key. Base64 holds one by chance (scripts/embedded-base64.mjs).
//  (b) A command that deletes a folder under the home folder, in a guide. Every plugin carries the guides of all of them
//      (`vendor/agent-plugins/`), inside its skill, where Hermes reads a guide as instructions for the agent.
//
// The shapes are those of Hermes Agent's `tools/skills_guard.py`. To run the real scan: docs/references/build-test-release.md
// (Checking the Hermes Agent plugin).
//
// Needs `npm run build` and `node scripts/build-skill.mjs`; skipped, and says why, otherwise. No browser.
//
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { repoRoot } from './lib/target.mjs';

const SKILL = path.join(repoRoot, 'skills', 'open-artifacts');
const HERMES = path.join(repoRoot, 'plugins', 'hermes');

const missing = ['vendor/open-artifacts.mjs', 'vendor/type-server/editors', 'vendor/agent-plugins/hermes/README.md'].filter(f => !fs.existsSync(path.join(SKILL, f)));
const skip = missing.length ? `the skill folder is not built (npm run build, node scripts/build-skill.mjs): no ${missing.join(', ')}` : false;
if (skip) console.log(`# plugin-scan: skipped: ${skip}`);

const KEYS = /AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{80}|sk-[A-Za-z0-9]{20}|sk-ant-[A-Za-z0-9_-]{90}|glpat-[A-Za-z0-9_-]{20}|-----BEGIN\s+(?:RSA\s+)?PRIVATE\s+KEY-----/g;
const HOME_DELETE = /(?<![A-Za-z0-9])rm\s+(?:-[^\s]*)?r.*(?:\$HOME|~[/\s*]|~$)|(?<![A-Za-z0-9])rmdir\s+.*(?:\$HOME|~[/\s*]|~$)/gim;
const TEXT = new Set(['.md', '.txt', '.py', '.sh', '.js', '.mjs', '.cjs', '.ts', '.json', '.yaml', '.yml', '.toml', '.html', '.css', '.svg', '.xml']);

function* textFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '__pycache__' || entry.name === 'test') continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* textFiles(file);
    else if (TEXT.has(path.extname(entry.name).toLowerCase())) yield file;
  }
}

/** `file:line: what was found`, for every match of `pattern` in the plugin's files. */
function findings(pattern) {
  const found = [];
  let files = 0;
  for (const dir of [SKILL, HERMES]) {
    for (const file of textFiles(dir)) {
      files++;
      const text = fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(pattern)) {
        found.push(`${path.relative(repoRoot, file)}:${text.slice(0, match.index).split('\n').length}: ${match[0].slice(0, 80)}`);
      }
    }
  }
  assert.ok(files > 500, `only ${files} files read`);
  return found;
}

describe('what a plugin scan would refuse is not in the plugins', { skip }, () => {
  it('(a) no file holds text shaped like a provider\u2019s key', () => {
    assert.deepEqual(findings(KEYS), [], 'base64 written by a build goes through base64Literal (scripts/embedded-base64.mjs)');
  });

  it('(b) no guide has a command that deletes a folder under the home folder', () => {
    assert.deepEqual(findings(HOME_DELETE), [], 'name the command that does it (`open-artifacts agents …`), or move the folder aside with `mv`');
  });
});
