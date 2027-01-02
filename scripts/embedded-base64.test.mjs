// scripts/embedded-base64.mjs: base64 in a source file holds nothing shaped like a provider's key, and decodes the same.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { base64Literal } from './embedded-base64.mjs';

const KEY_SHAPES = /(?:AKIA|ASIA)[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}/;
const packages = new URL('../packages/', import.meta.url);
const valueOf = (literal) => new Function(`return ${literal}`)();
const atobBytes = (text) => Buffer.from(atob(text), 'latin1');

const SHAPED = {
  'an AWS access key ID': `AKIA${'B2'.repeat(8)}`,
  'a temporary AWS access key ID': `ASIA${'C'.repeat(16)}`,
  'two that overlap': `AKIAAKIA${'D'.repeat(16)}`,
  'a Google API key': `AIza${'eF3'.repeat(12)}`,
};

for (const [what, text] of Object.entries(SHAPED)) {
  test(`base64 with ${what} in it is broken there and decodes to the same bytes`, () => {
    const bytes = Buffer.from(`abcd${text}wxyz`, 'base64');
    assert.match(bytes.toString('base64'), KEY_SHAPES);
    const literal = base64Literal(bytes);
    assert.doesNotMatch(literal, KEY_SHAPES);
    const value = valueOf(literal);
    assert.doesNotMatch(value, KEY_SHAPES);
    assert.deepEqual(atobBytes(value), bytes);
    assert.deepEqual(Buffer.from(value, 'base64'), bytes);
  });
}

test('other base64 stays in one piece', () => {
  const bytes = Buffer.from('nothing here looks like a key');
  assert.equal(base64Literal(bytes), `'${bytes.toString('base64')}'`);
});

test('the committed WebAssembly modules hold no key shape and are modules', async () => {
  const embedded = readdirSync(packages).filter((name) => name.startsWith('wasm-') && readdirSync(new URL(`${name}/generated/`, packages)).includes('bytes.js'));
  assert.ok(embedded.length >= 5, embedded.join(', '));
  for (const name of embedded) {
    const file = new URL(`${name}/generated/bytes.js`, packages);
    const found = KEY_SHAPES.exec(readFileSync(file, 'utf8'));
    assert.equal(found, null, `${name}: key shape at ${found?.index}; write the string with base64Literal (scripts/build-wasm.mjs)`);
    const { WASM_BASE64 } = await import(file);
    assert.ok(WebAssembly.validate(atobBytes(WASM_BASE64)), name);
  }
});
