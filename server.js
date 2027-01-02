'use strict';
// Deckify is a LOCAL desktop companion; no public network access or cloud service.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { exec } = require('node:child_process');
const { Dock, MockDock } = require('./dock');
const { loadConfig, writeConfig } = require('./config');

const HOST = '127.0.0.1';
const RETRY_MS = 2500;
const KEEP_ALIVE_MS = 10000; // the interval the manufacturer's SDK uses
const PUB = path.join(__dirname, 'public');
const STATIC = {
  '/app.js': 'text/javascript; charset=utf-8',
  '/icons.js': 'text/javascript; charset=utf-8',
  '/styles.css': 'text/css; charset=utf-8',
  '/favicon.svg': 'image/svg+xml',
};
const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; base-uri 'none'; object-src 'none'; form-action 'none'; frame-ancestors 'none'",
};

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= limit) { chunks.push(chunk); return; }
      // Keep draining without storing, so the browser receives the 413 instead of a dropped connection.
      chunks = [];
      reject(httpError(413, 'Request too large'));
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function send(res, code, type, body) {
  if (res.headersSent) return;
  res.writeHead(code, { ...SECURITY_HEADERS, 'Content-Type': type });
  res.end(body);
}
const json = (res, code, obj) => send(res, code, 'application/json; charset=utf-8', JSON.stringify(obj));

function createDeckify({ configPath, mock = false, openDock = () => (mock ? new MockDock() : new Dock()), retryMs = RETRY_MS, keepAliveMs = KEEP_ALIVE_MS }) {
  const token = crypto.randomBytes(24).toString('hex');
  const clients = new Set();
  let dock = null;
  let brightness = 60;
  let warning = '';
  // `blank` means the dock was cleared on connecting and still needs the layout.
  let status = { connected: false, blank: false, mock, message: 'Looking for the dock…' };
  let timers = [];

  function broadcast(event, data) {
    const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(message);
  }
  function setStatus(connected, message = '') {
    if (status.connected === connected && status.message === message) return;
    status = { connected, blank: connected, mock, message };
    broadcast('status', status);
  }
  function loseDock(error) {
    if (!dock) return;
    dock.close();
    dock = null;
    setStatus(false, `Connection lost: ${error.message}`);
  }
  // Every write goes through here: a failed write means the dock is gone.
  function withDock(action) {
    if (!dock) throw httpError(409, 'Dock not connected');
    try { action(dock); }
    catch (error) {
      loseDock(error);
      throw httpError(502, `The dock stopped responding: ${error.message}`);
    }
  }
  function connect() {
    if (dock) return;
    try {
      const device = openDock();
      device.onKey((key, state) => { if (dock === device) broadcast('key', { key, state }); });
      device.onError((error) => { if (dock === device) loseDock(error); });
      dock = device;
      device.start(brightness);
      setStatus(true);
    } catch (error) {
      if (dock) dock.close();
      dock = null;
      setStatus(false, error.message);
    }
  }

  function keepAlive() {
    if (dock) try { withDock((device) => device.keepAlive()); } catch { /* reported through the status */ }
  }

  function readLayout() {
    const loaded = loadConfig(configPath);
    if (loaded.warning) warning = loaded.warning;
    return loaded.config;
  }

  async function handle(req, res) {
    const { port } = server.address();
    const host = req.headers.host || '';
    if (host !== `localhost:${port}` && host !== `${HOST}:${port}`) throw httpError(403, 'Forbidden host');
    const url = new URL(req.url, `http://${HOST}:${port}`);
    const route = `${req.method} ${url.pathname}`;

    if (route === 'GET /') {
      const html = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8').replace('__TOKEN__', token);
      return send(res, 200, 'text/html; charset=utf-8', html);
    }
    if (req.method === 'GET' && Object.hasOwn(STATIC, url.pathname)) {
      return send(res, 200, STATIC[url.pathname], fs.readFileSync(path.join(PUB, url.pathname)));
    }
    if (!url.pathname.startsWith('/api/')) throw httpError(404, 'Not found');
    // EventSource cannot set headers, so the event stream passes the token in the query.
    if ((req.headers['x-token'] || url.searchParams.get('t')) !== token) throw httpError(403, 'Invalid session token');

    if (route === 'GET /api/events') {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream' });
      res.write(`event: status\ndata: ${JSON.stringify(status)}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      res.on('close', () => { clearInterval(ping); clients.delete(res); });
      return undefined;
    }
    if (route === 'GET /api/config') {
      const config = readLayout();
      json(res, 200, { ok: true, config, warning });
      warning = ''; // shown once
      return undefined;
    }
    if (route === 'POST /api/config') {
      const config = writeConfig(configPath, JSON.parse((await readBody(req, 26e6)).toString('utf8')));
      if (config.brightness !== brightness) {
        brightness = config.brightness;
        // The layout is saved either way; losing the dock is reported through its status.
        if (dock) try { withDock((device) => device.brightness(brightness)); } catch { /* reported */ }
      }
      broadcast('layout', { from: req.headers['x-client'] || '' });
      return json(res, 200, { ok: true, config });
    }
    const match = route.match(/^POST \/api\/key\/([1-9]|1[0-5])$/);
    if (match) {
      const jpeg = await readBody(req, 300000);
      if (jpeg.length < 4 || jpeg.readUInt16BE(0) !== 0xffd8 || jpeg.readUInt16BE(jpeg.length - 2) !== 0xffd9) throw httpError(400, 'A JPEG image is required');
      withDock((device) => device.setKey(Number(match[1]), jpeg));
      status.blank = false;
      return json(res, 200, { ok: true });
    }
    throw httpError(404, 'Unknown endpoint');
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      json(res, error.statusCode || (error instanceof SyntaxError ? 400 : 500), { ok: false, error: error.message });
    });
  });

  function start(port) {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, HOST, () => {
        try { brightness = readLayout().brightness; } catch { /* the page reports it */ }
        connect();
        timers = [setInterval(connect, retryMs), setInterval(keepAlive, keepAliveMs)];
        resolve(server.address().port);
      });
    });
  }
  function stop() {
    timers.forEach(clearInterval);
    if (dock) dock.close();
    dock = null;
    return new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections(); // open event streams would otherwise keep the process alive
    });
  }
  return { start, stop };
}

async function main() {
  const port = Number(process.env.PORT) || 4310;
  const mock = process.argv.includes('--demo') || process.env.DOCK_MOCK === '1';
  const configPath = process.env.DECKIFY_CONFIG_PATH || path.join(__dirname, 'dock_layout.json');
  const app = createDeckify({ configPath, mock });
  try { await app.start(port); }
  catch (error) {
    console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Deckify may already be running at http://localhost:${port}/` : error.message);
    process.exit(1);
  }
  const url = `http://localhost:${port}/`;
  console.log(`Deckify is running at ${url}${mock ? ' (demo, no dock needed)' : ''}`);
  console.log('Press Ctrl+C to stop.');
  const stop = () => app.stop().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  if (process.env.NO_OPEN !== '1') {
    const opener = { win32: 'start ""', darwin: 'open' }[process.platform] || 'xdg-open';
    exec(`${opener} "${url}"`, () => {});
  }
}

if (require.main === module) main();
module.exports = { createDeckify };
