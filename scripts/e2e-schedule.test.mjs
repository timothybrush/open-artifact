import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { it } from 'node:test';
import { bothFailed, casePatterns, failedCases, keepFailed, ranCases, readFailed } from '../e2e/lib/failed.mjs';
import { defaultConcurrency, FIRST_GUESS, keepTimes, longestFirst, oneByOne, readTimes, runAll } from '../e2e/lib/schedule.mjs';

it('the longest suites start first: by the last times, then by the first guess, then by name', () => {
  assert.deepEqual(longestFirst(['b', 'a', 'slides', 'quick'], { quick: 1, slides: 200 }), ['slides', 'a', 'b', 'quick']);
  assert.deepEqual(longestFirst(['pwa', 'design']), ['design', 'pwa']);
});

it('every suite of the first guess is a file in e2e/', () => {
  const missing = Object.keys(FIRST_GUESS).filter((suite) => !fs.existsSync(path.join(import.meta.dirname, '..', 'e2e', `${suite}.test.mjs`)));
  assert.deepEqual(missing, []);
});

it('runs so many at once, holds back a kind that has its most, and lets the others go ahead', async () => {
  const running = new Set();
  const order = [];
  let most = 0;
  let kind = 0;
  await runAll(['w1', 'w2', 'w3', 'a', 'b', 'c'], 3, async (suite) => {
    order.push(suite);
    running.add(suite);
    most = Math.max(most, running.size);
    kind = Math.max(kind, [...running].filter((s) => s.startsWith('w')).length);
    await new Promise((resolve) => setImmediate(resolve));
    running.delete(suite);
  }, [{ of: /^w/, most: 2 }]);
  assert.deepEqual(order.toSorted(), ['a', 'b', 'c', 'w1', 'w2', 'w3']);
  assert.deepEqual(order.slice(0, 3), ['w1', 'w2', 'a']);
  assert.equal(most, 3);
  assert.equal(kind, 2);
});

it('a run with nothing to do ends, and a suite that cannot be started ends the run', async () => {
  await runAll([], 4, () => assert.fail('nothing to start'));
  await assert.rejects(runAll(['a', 'b'], 1, async () => { throw new Error('no such file'); }), /no such file/);
});

it('takes two thirds of the cores, no more than the memory holds, 2 to 12', () => {
  assert.deepEqual([1, 4, 8, 18, 64].map((cores) => defaultConcurrency(cores)), [2, 2, 5, 12, 12]);
  assert.deepEqual([4, 16, 32, 128].map((gigabytes) => defaultConcurrency(18, gigabytes * 2 ** 30)), [2, 5, 10, 12]);
});

it('keeps the times beside earlier ones, and reads a broken file as none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-times-'));
  try {
    const file = path.join(dir, 'deep', 'times.json');
    assert.deepEqual(readTimes(file), {});
    keepTimes(file, { a: 3 });
    keepTimes(file, { b: 4 });
    assert.deepEqual(readTimes(file), { a: 3, b: 4 });
    fs.writeFileSync(file, 'not json');
    assert.deepEqual(readTimes(file), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it('several suites are never run one after another; a single one, or two at once, may be', () => {
  assert.match(oneByOne(1, 19, 12), /^19 suites one after another .*\(12 at once.*--failed --repeat 5$/);
  assert.equal(oneByOne(1, 1, 12), null);
  assert.equal(oneByOne(2, 19, 12), null);
});

const event = (type, name, { nesting = 1, kind = 'test', why, file = '/e2e/a.test.mjs', ...rest } = {}) => ({ type, data: { name, nesting, file, details: { type: kind, ...(why ? { error: { failureType: why } } : {}) }, ...rest } });

it('the cases that failed are taken by name, without the groups around them', () => {
  const events = [
    event('test:pass', 'fine'),
    event('test:fail', 'menu (one)', { why: 'testCodeFailure' }),
    event('test:fail', 'later', { why: 'testCodeFailure', todo: true }),
    event('test:fail', 'the group', { nesting: 0, kind: 'suite', why: 'subtestsFailed' }),
    event('test:pass', 'left out', { skip: true }),
  ];
  assert.deepEqual(failedCases(events), ['menu (one)']);
  assert.deepEqual([...ranCases(events)], ['fine', 'menu (one)', 'later']);
  assert.deepEqual(failedCases([]), []);
});

it('a hook or a file that failed is the whole suite', () => {
  const cancelled = event('test:fail', 'never ran', { why: 'cancelledByParent' });
  assert.equal(failedCases([cancelled, event('test:fail', 'the group', { nesting: 0, kind: 'suite', why: 'hookFailed' })]), null);
  assert.equal(failedCases([event('test:fail', '/e2e/a.test.mjs', { nesting: 0, why: 'testCodeFailure' })]), null);
  assert.equal(bothFailed(['a'], null), null);
  assert.deepEqual(bothFailed(['a', 'b'], ['b', 'c']), ['a', 'b', 'c']);
});

it('a pattern takes its case alone, whatever signs the name has', () => {
  const [pattern] = casePatterns(['Copy as HTML/SVG (1.5×) [new] costs $1?']);
  assert.ok(pattern.test('Copy as HTML/SVG (1.5×) [new] costs $1?'));
  assert.ok(!pattern.test('Copy as HTML/SVG (1.5×) [new] costs $1? Twice'));
  assert.ok(!pattern.test('Copy as HTML/SVG (1x5×) [new] costs $1?'));
});

it('what failed is kept by suite until that suite passes', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e2e-failed-'));
  try {
    const file = path.join(dir, 'deep', 'failed.json');
    assert.equal(readFailed(file), null);
    keepFailed(file, 'docs', ['a', 'b']);
    keepFailed(file, 'design-3', null);
    keepFailed(file, 'slides', []);
    assert.deepEqual(readFailed(file), { docs: ['a', 'b'], 'design-3': null });
    keepFailed(file, 'docs', []);
    keepFailed(file, 'design-3', ['c']);
    assert.deepEqual(readFailed(file), { 'design-3': ['c'] });
    fs.writeFileSync(file, 'not json');
    assert.equal(readFailed(file), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
