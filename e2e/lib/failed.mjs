// What failed when each suite last ran in this checkout, so `npm run e2e -- --failed` runs just those cases again, side
// by side, and not their whole suites. Pure, but for the file it is kept in.
import fs from 'node:fs';
import path from 'node:path';

/**
 * The cases that failed among a suite's `node:test` events, by name; `null` when it was not a case: the file did not
 * load or end well, or a hook failed, so only the whole suite can be run again.
 */
export function failedCases(events) {
  const names = new Set();
  for (const { type, data } of events) {
    if (type !== 'test:fail' || data.todo) continue;
    const why = data.details?.error?.failureType;
    // A describe() fails with its cases, and a case is cancelled with a describe() whose hook failed.
    if (why === 'subtestsFailed' || why === 'cancelledByParent') continue;
    if (why === 'hookFailed' || data.details?.type === 'suite' || data.name === data.file || path.isAbsolute(data.name)) return null;
    names.add(data.name);
  }
  return [...names];
}

/** The names of the cases that ran, skipped ones left out. */
export const ranCases = (events) => new Set(events.filter(({ type, data }) => (type === 'test:pass' || type === 'test:fail') && data.details?.type !== 'suite' && !data.skip).map(({ data }) => data.name));

/** Patterns that take the cases of these names and no others. */
export const casePatterns = (names) => names.map((name) => new RegExp(`^${name.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')}$`));

/** What failed in two runs of a suite together. */
export const bothFailed = (a, b) => (a === null || b === null ? null : [...new Set([...a, ...b])]);

/** `{ suite: names, or null for the whole suite }`; null when nothing was ever kept here. */
export function readFailed(file) {
  try {
    const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.fromEntries(Object.entries(kept).filter(([, names]) => names === null || (Array.isArray(names) && names.length && names.every((name) => typeof name === 'string'))));
  } catch {
    return null;
  }
}

/** Keeps what failed in `suite` in place of what was there; nothing failed: the suite is taken out. */
export function keepFailed(file, suite, names) {
  const kept = readFailed(file) ?? {};
  delete kept[suite];
  if (names === null || names.length) kept[suite] = names;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(kept, null, 1)}\n`);
  } catch {}
}
