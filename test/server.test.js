'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { createDeckify } = require('../server');
const { Dock } = require('../dock');

const JPEG = Buffer.from([0xff, 0xd8, 1, 2, 0xff, 0xd9]);

// Stands in for node-hid, so the real Dock driver runs without hardware.
function fakeUsb() {
  const usb = { present: true, failWrites: false, opened: 0, closed: 0, writes: [], handlers: {} };
  usb.HID = {
    devices: () => (usb.present ? [{ usagePage: 1, path: 'keyboard' }, { usagePage: 0xff00, path: 'vendor' }] : []),
    HID: class {
      constructor(devicePath) { assert.equal(devicePath, 'vendor'); usb.opened++; }
      on(event, handler) { usb.handlers[event] = handler; }
      write(report) { if (usb.failWrites) throw new Error('unplugged'); usb.writes.push(Buffer.from(report)); }
      close() { usb.closed++; }
    },
  };
  usb.commands = () => usb.writes.filter((w) => w.toString('latin1', 1, 4) === 'CRT').map((w) => w.toString('latin1', 6, 9));
  return usb;
}

async function launch(t, usb = fakeUsb(), layout, keepAliveMs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deckify-'));
  const configPath = path.join(dir, 'layout.json');
  if (layout) fs.writeFileSync(configPath, layout);
  const app = createDeckify({ configPath, openDock: () => new Dock(usb.HID), retryMs: 20, keepAliveMs });
  const port = await app.start(0);
  let stopped = false;
  const stop = () => { if (!stopped) { stopped = true; return app.stop(); } return undefined; };
  t.after(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${port}`;
  const token = (await (await fetch(base)).text()).match(/name="token" content="([0-9a-f]+)"/)[1];
  const call = async (route, body) => {
    const res = await fetch(base + route, { method: body === undefined ? 'GET' : 'POST', body, headers: { 'x-token': token } });
    return { status: res.status, ...(await res.json()) };
  };
  const events = async () => {
    const reader = (await fetch(`${base}/api/events?t=${token}`)).body.getReader();
    let text = '';
    return async (pattern) => {
      while (!pattern.test(text)) {
        const { value, done } = await reader.read();
        if (done) throw new Error(`stream ended before ${pattern}`);
        text += Buffer.from(value).toString();
      }
      text = '';
    };
  };
  return { base, call, events, usb, configPath, stop };
}

test('API calls without the session token are refused', async (t) => {
  const { base } = await launch(t);
  assert.equal((await fetch(`${base}/api/config`)).status, 403);
  assert.equal((await fetch(`${base}/api/config?t=wrong`)).status, 403);
});

test('only listed files are served', async (t) => {
  const { base } = await launch(t);
  for (const file of ['app.js', 'icons.js']) assert.equal((await fetch(`${base}/${file}`)).status, 200);
  assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 404);
  assert.equal((await fetch(`${base}/dock_layout.json`)).status, 404);
});

test('an icon reaches the dock in the documented packet format', async (t) => {
  const { call, usb } = await launch(t);
  usb.writes.length = 0;
  const jpeg = Buffer.concat([JPEG.subarray(0, 2), Buffer.alloc(1500, 7), JPEG.subarray(4)]);
  assert.equal((await call('/api/key/11', jpeg)).status, 200);
  const [header, first, second, refresh] = usb.writes;
  assert.ok(usb.writes.every((w) => w.length === 1025));
  assert.equal(header.toString('latin1', 1, 9), 'CRT\0\0BAT');
  assert.equal(header.readUInt32BE(9), jpeg.length);
  assert.equal(header[13], 11);
  assert.deepEqual(Buffer.concat([first.subarray(1), second.subarray(1)]).subarray(0, jpeg.length), jpeg);
  assert.equal(refresh.toString('latin1', 6, 9), 'STP');
});

test('bad icon requests are refused with a readable response', async (t) => {
  const { call } = await launch(t);
  assert.equal((await call('/api/key/16', JPEG)).status, 404);
  assert.equal((await call('/api/key/1', Buffer.from('not a jpeg'))).status, 400);
  assert.equal((await call('/api/key/1', Buffer.alloc(400000))).status, 413);
});

test('saving returns the cleaned layout and applies a brightness change once', async (t) => {
  const { call, usb } = await launch(t);
  usb.writes.length = 0;
  const layout = JSON.stringify({ rotation: 0, brightness: 25, keys: { 2: { caption: 'Hi', junk: 1 } } });
  assert.deepEqual((await call('/api/config', layout)).config, { rotation: 0, brightness: 25, keys: { 2: { caption: 'Hi' } } });
  await call('/api/config', layout);
  assert.deepEqual(usb.commands(), ['LIG']);
  assert.equal(usb.writes[0][11], 25);
  assert.equal((await call('/api/config', 'null')).status, 400);
  assert.equal((await call('/api/config', '{bad')).status, 400);
});

test('a damaged layout file is reported once and the app still loads', async (t) => {
  const { call } = await launch(t, fakeUsb(), '{bad');
  assert.match((await call('/api/config')).warning, /could not be read/);
  assert.equal((await call('/api/config')).warning, '');
});

test('the dock reconnects by itself after being unplugged', async (t) => {
  const { call, events, usb } = await launch(t);
  const until = await events();
  await until(/"connected":true/);
  usb.present = false;
  usb.failWrites = true;
  assert.equal((await call('/api/key/1', JPEG)).status, 502);
  await until(/"connected":false/);
  assert.equal((await call('/api/key/1', JPEG)).status, 409);
  usb.present = true;
  usb.failWrites = false;
  await until(/"connected":true/);
  assert.equal((await call('/api/key/1', JPEG)).status, 200);
});

test('connecting clears the built-in picture before any icon is sent', async (t) => {
  const { usb } = await launch(t, fakeUsb(), JSON.stringify({ brightness: 40 }));
  assert.deepEqual(usb.commands().slice(0, 4), ['DIS', 'LIG', 'CLE', 'STP']);
  assert.equal(usb.writes[1][11], 40);
  assert.deepEqual([...usb.writes[2].subarray(1, 14)], [0x43, 0x52, 0x54, 0, 0, 0x43, 0x4c, 0x45, 0, 0, 0, 0xff, 0]);
});

test('a newly connected dock asks for the layout until an icon arrives', async (t) => {
  const { call, events } = await launch(t);
  await (await events())(/"connected":true,"blank":true/);
  await call('/api/key/1', JPEG);
  await (await events())(/"connected":true,"blank":false/);
});

test('the dock is kept awake, and an unplug is noticed without sending', async (t) => {
  const { events, usb } = await launch(t, fakeUsb(), undefined, 20);
  const until = await events();
  await until(/"connected":true/);
  await sleep(80);
  assert.ok(usb.writes.some((w) => w.toString('latin1', 1, 13) === 'CRT\0\0CONNECT'));
  usb.present = false;
  usb.failWrites = true;
  await until(/"connected":false/);
});

test('failed connection attempts do not leak USB handles', async (t) => {
  const usb = fakeUsb();
  usb.failWrites = true;
  await launch(t, usb);
  await sleep(80);
  assert.ok(usb.opened > 1);
  assert.equal(usb.opened, usb.closed);
});

test('physical key presses reach the browser', async (t) => {
  const { events, usb } = await launch(t);
  const until = await events();
  await until(/event: status/);
  const report = Buffer.alloc(64);
  report[9] = 0x01;
  report[10] = 1;
  usb.handlers.data(report);
  await until(/event: key\ndata: \{"key":1,"state":1\}/);
});

test('stopping works while a browser tab is still open', { timeout: 3000 }, async (t) => {
  const { events, stop, usb } = await launch(t);
  await (await events())(/event: status/);
  await stop();
  assert.equal(usb.closed, 1);
});
