'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalizeConfig, loadConfig, writeConfig } = require('../config');

const tempFile = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deckify-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'layout.json');
};

test('a missing layout loads as an empty one', (t) => {
  assert.deepEqual(loadConfig(tempFile(t)), { config: { rotation: 90, brightness: 60, keys: {} } });
});

test('a saved layout survives a round trip', (t) => {
  const file = tempFile(t);
  const layout = { rotation: 180, brightness: 5, keys: { 1: { image: 'data:image/png;base64,AAAA', caption: 'Mail', flipH: true, background: '#ffffff', fit: 'contain' }, 2: { icon: 'mic-off', caption: 'Mute' }, 15: { caption: 'x' } } };
  writeConfig(file, layout);
  assert.deepEqual(loadConfig(file).config, layout);
});

test('a damaged layout is kept aside instead of blocking the app', (t) => {
  const file = tempFile(t);
  fs.writeFileSync(file, '{bad');
  const { config, warning } = loadConfig(file);
  assert.deepEqual(config.keys, {});
  const kept = fs.readdirSync(path.dirname(file));
  assert.equal(kept.length, 1);
  assert.match(warning, new RegExp(kept[0]));
  assert.equal(fs.readFileSync(path.join(path.dirname(file), kept[0]), 'utf8'), '{bad');
});

test('invalid layouts are rejected', () => {
  for (const bad of [null, [], { rotation: 45 }, { brightness: 101 }, { keys: { 16: {} } }, { keys: { 1: { image: 'https://example.com/a.png' } } }, { keys: { 1: { image: 'data:image/svg+xml;base64,AAAA' } } }, { keys: { 1: { icon: '<svg>' } } }, { keys: { 1: { caption: 'x'.repeat(13) } } }, { keys: { 1: { background: 'red' } } }]) {
    assert.throws(() => normalizeConfig(bad), { statusCode: 400 });
  }
});
