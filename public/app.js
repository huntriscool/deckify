'use strict';

const $ = (id) => document.getElementById(id);
const COLS = 5;
const ICON_SIZE = 102; // pixels visible on each physical key, measured from a photo of the dock
const SENT_SIZE = 112; // the dock crops this to the key; sending too few pixels leaves a gap
const DEFAULT_BG = '#0d111b';
const UNSENT_STORE = 'deckify-unsent';
// The dock numbers its keys up each column from the bottom left. People read from the top left,
// so the interface shows positions 1-15 and only the dock sees hardware numbers.
const ORDER = [3, 6, 9, 12, 15, 2, 5, 8, 11, 14, 1, 4, 7, 10, 13];
const numberOf = (key) => ORDER.indexOf(key) + 1;
const positionOf = (key) => {
  const i = ORDER.indexOf(key);
  return `Row ${Math.floor(i / COLS) + 1}, column ${i % COLS + 1}`;
};

/* Server */

const CLIENT = Math.random().toString(36).slice(2);
let token = document.querySelector('meta[name="token"]').content;

async function request(url, options = {}) {
  let response;
  try { response = await fetch(url, { ...options, headers: { 'x-token': token, 'x-client': CLIENT } }); }
  catch { throw new Error('Deckify stopped responding. Close it and open it again.'); }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Server error ${response.status}`);
  return data;
}
const post = (url, body) => request(url, { method: 'POST', body });

/* State. `cfg` is never modified in place, so undo history can simply keep old versions. */

let cfg = { rotation: 90, brightness: 60, keys: {} };
let past = [];
let future = [];
let lastTag = '';
let lastTagTime = 0;
let selected = ORDER[0];
let connected = false;
let sending = false;
let clipboard = null;
const onDock = new Map(); // key -> what the dock last received, or null when unknown

const FIELDS = ['image', 'icon', 'caption', 'background', 'fit', 'flipH', 'flipV'];
const sameKey = (a = {}, b = {}) => FIELDS.every((field) => a[field] === b[field]);
const sameLayout = (a, b) => a.rotation === b.rotation && a.brightness === b.brightness && ORDER.every((key) => sameKey(a.keys[key], b.keys[key]));
const isUnsent = (key) => {
  const sent = onDock.get(key);
  return !sent || sent.rotation !== cfg.rotation || !sameKey(sent.data, cfg.keys[key]);
};
const unsentKeys = () => ORDER.filter(isUnsent);

function tidyKey(data) {
  const out = {};
  if (data.image) out.image = data.image;
  else if (data.icon) out.icon = data.icon;
  if (data.caption) out.caption = data.caption;
  if (data.background && data.background !== DEFAULT_BG) out.background = data.background;
  if (data.fit === 'contain') out.fit = 'contain';
  if (data.flipH) out.flipH = true;
  if (data.flipV) out.flipV = true;
  return out;
}

// Edits that share a tag in quick succession (typing, dragging a slider) undo as one step.
function commit(next, tag = '') {
  if (sameLayout(cfg, next)) return;
  const now = Date.now();
  if (!tag || tag !== lastTag || now - lastTagTime > 1000) {
    past.push(cfg);
    if (past.length > 100) past.shift();
  }
  lastTag = tag;
  lastTagTime = now;
  future = [];
  show(next);
  scheduleSave();
}
function editKeys(changes, tag) {
  const keys = { ...cfg.keys };
  for (const [key, data] of Object.entries(changes)) {
    keys[key] = tidyKey(data);
    if (sameKey(keys[key])) delete keys[key];
  }
  commit({ ...cfg, keys }, tag);
}
const editSelected = (patch, tag) => editKeys({ [selected]: { ...cfg.keys[selected], ...patch } }, tag && `${tag}:${selected}`);

function travel(from, to) {
  if (!from.length) return;
  to.push(cfg);
  lastTag = '';
  show(from.pop());
  scheduleSave();
}
const undo = () => travel(past, future);
const redo = () => travel(future, past);

/* Saving on this computer */

let dirty = false;
let saving = null;
let saveTimer = 0;

function setSaveStatus(text, failed = false) {
  $('saveStatus').textContent = text;
  $('saveStatus').classList.toggle('failed', failed);
}
function scheduleSave() {
  dirty = true;
  setSaveStatus('Saving…');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => save().catch(() => {}), 300);
}
function save() {
  clearTimeout(saveTimer);
  if (!saving && dirty) saving = writeUntilClean().finally(() => { saving = null; });
  return saving || Promise.resolve();
}
async function writeUntilClean() {
  while (dirty) {
    dirty = false;
    try { await post('/api/config', JSON.stringify(cfg)); }
    catch (error) {
      dirty = true;
      setSaveStatus('Not saved', true);
      notify(`Your changes could not be saved. ${error.message}`, true);
      throw error;
    }
  }
  setSaveStatus('Saved');
}

/* Drawing icons */

const images = new Map();
function loadImage(src) {
  if (!images.has(src)) {
    const image = new Image();
    image.src = src;
    images.set(src, image.decode().then(() => image, () => null));
    if (images.size > 60) images.delete(images.keys().next().value);
  }
  return images.get(src);
}
function makeCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  return canvas;
}
function inkFor(background) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(background.slice(i, i + 2), 16));
  return r * .299 + g * .587 + b * .114 > 150 ? '#000' : '#fff';
}
const allIcons = new Map(Object.values(ICONS).flatMap(Object.entries));
async function drawIcon(data = {}, size = ICON_SIZE) {
  const image = data.image ? await loadImage(data.image) : null;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const background = data.background || DEFAULT_BG;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, size, size);
  if (image) {
    const scale = (data.fit === 'contain' ? Math.min : Math.max)(size / image.width, size / image.height);
    const [w, h] = [image.width * scale, image.height * scale];
    ctx.save();
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(size / 2, size / 2);
    ctx.scale(data.flipH ? -1 : 1, data.flipV ? -1 : 1);
    ctx.drawImage(image, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  const caption = (data.caption || '').trim();
  const icon = !image && allIcons.get(data.icon);
  if (icon) {
    const [, , path, brand] = icon;
    const side = size * (caption ? .52 : .64);
    ctx.save();
    ctx.translate((size - side) / 2, caption ? size * .13 : (size - side) / 2);
    ctx.scale(side / 24, side / 24);
    ctx.fillStyle = ctx.strokeStyle = inkFor(background);
    ctx.lineWidth = 2;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx[brand ? 'fill' : 'stroke'](new Path2D(path));
    ctx.restore();
  }
  if (caption) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const setFont = (px) => { ctx.font = `600 ${px}px system-ui, sans-serif`; };
    if (image) {
      const band = Math.round(size * .27);
      ctx.fillStyle = '#000b';
      ctx.fillRect(0, size - band, size, band);
      ctx.fillStyle = '#fff';
      setFont(size * .15);
      ctx.fillText(caption, size / 2, size - band / 2, size * .92);
    } else if (icon) {
      setFont(size * .15);
      ctx.fillStyle = inkFor(background);
      ctx.fillText(caption, size / 2, size * .82, size * .92);
    } else {
      // With no image the label is the icon: centre it, as large as fits.
      setFont(size * .3);
      setFont(Math.max(size * .13, size * .3 * Math.min(1, size * .86 / ctx.measureText(caption).width)));
      ctx.fillStyle = inkFor(background);
      ctx.fillText(caption, size / 2, size / 2, size * .92);
    }
  }
  return canvas;
}
async function iconJpeg(data, rotation) {
  const upright = await drawIcon(data);
  const canvas = makeCanvas(SENT_SIZE);
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.translate(ICON_SIZE / 2, ICON_SIZE / 2);
  ctx.rotate(rotation * Math.PI / 180);
  ctx.drawImage(upright, -ICON_SIZE / 2, -ICON_SIZE / 2);
  ctx.restore();
  // The dock shows the top left corner. Stretch the last column and row over the rest.
  const extra = SENT_SIZE - ICON_SIZE;
  ctx.imageSmoothingEnabled = false; // smoothing would fade the stretched edge to black
  ctx.drawImage(canvas, ICON_SIZE - 1, 0, 1, ICON_SIZE, ICON_SIZE, 0, extra, ICON_SIZE);
  ctx.drawImage(canvas, 0, ICON_SIZE - 1, SENT_SIZE, 1, 0, ICON_SIZE, SENT_SIZE, extra);
  const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', .94); });
  if (!blob) throw new Error('The icon could not be encoded.');
  return blob;
}
async function fileToImage(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('That file is not a PNG, JPG or WebP image.');
  if (file.size > 12 * 1024 * 1024) throw new Error('That image is over 12 MB. Choose a smaller one.');
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('That image could not be opened. It may be damaged.'); });
  const scale = Math.min(1, 420 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/webp', .85); // browsers without WebP encoding return PNG
}

/* Interface */

const tiles = new Map();
let toastTimer = 0;

function notify(message, error = false) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.toggle('error', error);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 8000 : 3500);
}

function show(next, redrawAll = false) {
  const previous = cfg;
  cfg = next;
  for (const key of ORDER) if (redrawAll || !sameKey(previous.keys[key], cfg.keys[key])) drawTile(key);
  showInspector();
  showStatus();
}
async function drawTile(key) {
  const tile = tiles.get(key);
  const data = cfg.keys[key];
  const icon = await drawIcon(data, tile.canvas.width);
  if (!sameKey(data, cfg.keys[key])) return; // a newer edit is already being drawn
  tile.canvas.getContext('2d').drawImage(icon, 0, 0);
  tile.el.classList.toggle('filled', !sameKey(data, {}));
  if (key === selected) showPreview();
}
function showPreview() {
  const canvas = $('preview');
  canvas.getContext('2d').drawImage(tiles.get(selected).canvas, 0, 0, canvas.width, canvas.height);
  canvas.parentElement.classList.toggle('filled', !sameKey(cfg.keys[selected]));
}
function setValue(input, value) {
  if (input.value !== value) input.value = value; // reassigning would move the text cursor
}
function showInspector() {
  const data = cfg.keys[selected] || {};
  $('keyTitle').textContent = `Key ${numberOf(selected)}`;
  $('keyPosition').textContent = positionOf(selected);
  $('choose').textContent = data.image ? 'Replace image' : 'Choose image';
  $('imageOptions').hidden = !data.image;
  $('removeImage').hidden = !data.image && !data.icon;
  $('removeImage').textContent = data.image ? 'Remove image' : 'Remove icon';
  showPreview();
  document.querySelector(`[name="fit"][value="${data.fit || 'cover'}"]`).checked = true;
  $('flipH').checked = !!data.flipH;
  $('flipV').checked = !!data.flipV;
  setValue($('caption'), data.caption || '');
  setValue($('background'), data.background || DEFAULT_BG);
  $('backgroundValue').textContent = data.background || 'Default';
  $('clearKey').disabled = sameKey(data, {});
  $('pasteKey').disabled = !clipboard;
  setValue($('brightness'), String(cfg.brightness));
  $('brightnessValue').textContent = `${cfg.brightness}%`;
  $('grid').style.setProperty('--lit', .4 + .6 * cfg.brightness / 100); // never so dim that it cannot be edited
  setValue($('rotation'), String(cfg.rotation));
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
}
function showStatus() {
  const unsent = unsentKeys();
  for (const [key, { el }] of tiles) {
    const waiting = unsent.includes(key);
    el.classList.toggle('unsent', waiting);
    el.setAttribute('aria-checked', String(key === selected));
    el.tabIndex = key === selected ? 0 : -1;
    const label = cfg.keys[key]?.caption;
    el.setAttribute('aria-label', `Key ${numberOf(key)}${label ? `, ${label}` : ''}${waiting ? ', not on dock yet' : ''}`);
  }
  const count = unsent.length === 1 ? '1 key' : `${unsent.length} keys`;
  if (!sending) {
    $('sendStatus').textContent = unsent.length ? `${count} not on the dock yet` : 'No unsent changes';
    $('sendStatus').classList.toggle('unsent', unsent.length > 0);
  }
  $('sendChanges').textContent = unsent.length ? `Send ${count}` : 'Send changes';
  $('sendChanges').disabled = !connected || sending || !unsent.length;
  $('sendAll').disabled = !connected || sending;
  try { localStorage.setItem(UNSENT_STORE, JSON.stringify(unsent)); } catch { /* storage is optional */ }
}
function select(key, focus = false) {
  selected = key;
  showInspector();
  showStatus();
  if (focus) tiles.get(key).el.focus();
}

async function addImage(file, key = selected) {
  try {
    const image = await fileToImage(file);
    editKeys({ [key]: { ...cfg.keys[key], image } });
  } catch (error) { notify(error.message, true); }
}
const NO_PICTURE = { image: '', icon: '', fit: '', flipH: false, flipV: false };
// Typing a label or searching for an icon must not trigger shortcuts that act on the key.
const inText = () => $('iconDialog').open || document.activeElement === $('caption');
const swapKeys = (a, b) => editKeys({ [a]: cfg.keys[b] || {}, [b]: cfg.keys[a] || {} });

function copyKey() {
  clipboard = cfg.keys[selected] || {};
  showInspector();
  notify(`Key ${numberOf(selected)} copied`);
}
function pasteKey() { if (clipboard) editKeys({ [selected]: clipboard }); }

async function sendKeys(keys) {
  if (!connected || sending || !keys.length) return;
  sending = true;
  const { keys: layout, rotation } = cfg; // edits made while sending stay marked as unsent
  const status = $('sendStatus');
  const progress = $('sendProgress');
  status.classList.remove('unsent');
  progress.value = 0;
  progress.hidden = false;
  try {
    for (const [i, key] of keys.entries()) {
      status.textContent = `Sending ${i + 1} of ${keys.length}…`;
      await post(`/api/key/${key}`, await iconJpeg(layout[key], rotation));
      onDock.set(key, { data: layout[key], rotation });
      progress.value = (i + 1) / keys.length;
      showStatus();
    }
    notify(keys.length === 1 ? `Key ${numberOf(keys[0])} is on the dock` : `${keys.length} keys are on the dock`);
  } catch (error) {
    notify(`Sending stopped. ${error.message}`, true);
  } finally {
    sending = false;
    progress.hidden = true;
    showStatus();
  }
}

function exportLayout() {
  const href = URL.createObjectURL(new Blob([JSON.stringify(cfg, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = `deckify-layout-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
}
async function importLayout(file) {
  try {
    let layout;
    try { layout = JSON.parse(await file.text()); } catch { throw new Error('It is not a Deckify layout.'); }
    if (!layout?.keys) throw new Error('It is not a Deckify layout.');
    await save(); // an older autosave must not land after the import
    const { config } = await post('/api/config', JSON.stringify(layout)); // the server validates it
    commit(config);
    notify('Layout imported. Undo brings back the previous one.');
  } catch (error) { notify(`That file could not be imported. ${error.message}`, true); }
}

/* Dock and server events */

function setDevice(text, offline, detail = '') {
  $('device').textContent = text;
  $('device').parentElement.classList.toggle('unplugged', offline);
  $('device').title = detail;
}
function subscribe() {
  const events = new EventSource(`/api/events?t=${token}`);
  events.addEventListener('status', (event) => {
    const status = JSON.parse(event.data);
    connected = status.connected;
    if (connected) setDevice(status.mock ? 'Demo dock' : 'Dock connected', false);
    else setDevice(status.message, true);
    if (connected && status.blank) for (const key of ORDER) onDock.set(key, null);
    showStatus();
    if (dirty) save().catch(() => {});
    if (status.blank) sendKeys(ORDER); // the dock was just connected and cleared
  });
  events.addEventListener('key', (event) => {
    const { key, state } = JSON.parse(event.data);
    if (!state || !tiles.has(key)) return;
    const { el } = tiles.get(key);
    el.classList.add('pressed');
    setTimeout(() => el.classList.remove('pressed'), 250);
    if (!inText()) select(key); // do not redirect typing to another key
  });
  events.addEventListener('layout', (event) => {
    if (JSON.parse(event.data).from !== CLIENT && !dirty && !saving) loadLayout().catch(() => {});
  });
  events.onerror = () => {
    connected = false;
    setDevice('Deckify is not running', true);
    showStatus();
    // A restarted server has a new token, which ends the stream for good.
    if (events.readyState === EventSource.CLOSED) setTimeout(resume, 1500);
  };
}
async function resume() {
  try {
    const page = new DOMParser().parseFromString(await (await fetch('/')).text(), 'text/html');
    token = page.querySelector('meta[name="token"]').content;
    if (!dirty) await loadLayout();
    subscribe();
  } catch { setTimeout(resume, 1500); }
}
async function loadLayout() {
  const { config } = await request('/api/config');
  if (dirty || sameLayout(cfg, config)) return;
  // Changed elsewhere (another tab): old undo steps no longer describe this layout.
  past = [];
  future = [];
  show(config);
}

/* Setup */

function buildDock() {
  let dragged = null;
  const pixels = Math.round(SENT_SIZE * Math.max(1, Math.min(3, devicePixelRatio)));
  const clearDrag = () => { for (const { el } of tiles.values()) el.classList.remove('over', 'dragging'); };
  for (const key of ORDER) {
    const el = document.createElement('div');
    const canvas = makeCanvas(pixels);
    const number = document.createElement('span');
    el.className = 'key';
    el.draggable = true;
    el.setAttribute('role', 'radio');
    number.className = 'number';
    number.textContent = numberOf(key);
    el.append(canvas, number);
    el.addEventListener('click', () => select(key));
    el.addEventListener('dblclick', () => $('file').click());
    el.addEventListener('dragstart', (event) => {
      dragged = key;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', `Key ${numberOf(key)}`);
      event.dataTransfer.setDragImage(canvas, canvas.clientWidth / 2, canvas.clientHeight / 2);
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', () => { dragged = null; clearDrag(); });
    el.addEventListener('dragover', (event) => { event.preventDefault(); if (dragged !== key) el.classList.add('over'); });
    el.addEventListener('dragleave', () => el.classList.remove('over'));
    el.addEventListener('drop', (event) => {
      event.preventDefault();
      event.stopPropagation();
      clearDrag();
      const [file] = event.dataTransfer.files;
      if (dragged === null && !file) return;
      select(key, true);
      if (dragged === null) addImage(file, key);
      else if (dragged !== key) swapKeys(dragged, key);
      dragged = null;
    });
    tiles.set(key, { el, canvas });
    $('grid').append(el);
  }
  $('grid').addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); editKeys({ [selected]: {} }); return; }
    if (event.key === 'Enter') { event.preventDefault(); $('file').click(); return; }
    const i = ORDER.indexOf(selected);
    const col = i % COLS;
    const target = {
      ArrowLeft: col > 0 && i - 1,
      ArrowRight: col < COLS - 1 && i + 1,
      ArrowUp: i >= COLS && i - COLS,
      ArrowDown: i < ORDER.length - COLS && i + COLS,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    if (target === false) return;
    if (event.shiftKey) swapKeys(selected, ORDER[target]);
    select(ORDER[target], true);
  });
}
function buildIconDialog() {
  const svg = (path, brand) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    el.setAttribute('viewBox', '0 0 24 24');
    el.setAttribute('aria-hidden', 'true');
    el.classList.toggle('logo', !!brand);
    el.append(document.createElementNS(el.namespaceURI, 'path'));
    el.firstChild.setAttribute('d', path);
    return el;
  };
  const dialog = $('iconDialog');
  // A logo brings its brand colour, but never replaces a colour the user picked.
  const pick = (icon, brand) => {
    const { background = DEFAULT_BG, icon: old } = cfg.keys[selected] || {};
    const chosen = background !== DEFAULT_BG && background !== allIcons.get(old)?.[3];
    editSelected({ ...NO_PICTURE, icon, background: chosen ? background : brand || DEFAULT_BG });
  };
  const search = $('iconSearch');
  const groups = Object.entries(ICONS).map(([title, icons]) => {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    const grid = document.createElement('div');
    heading.textContent = title;
    const buttons = Object.entries(icons).map(([name, [label, words, path, brand]]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.append(svg(path, brand), label);
      button.dataset.icon = name;
      button.dataset.words = `${label} ${words} ${title}`.toLowerCase();
      button.addEventListener('click', () => { pick(name, brand); dialog.close(); });
      return button;
    });
    grid.append(...buttons);
    section.append(heading, grid);
    return { section, buttons };
  });
  $('iconList').append(...groups.map(({ section }) => section));
  const filter = () => {
    const words = search.value.toLowerCase().split(/\s+/);
    let found = 0;
    for (const { section, buttons } of groups) {
      for (const button of buttons) button.hidden = !words.every((word) => button.dataset.words.includes(word));
      const shown = buttons.filter((button) => !button.hidden).length;
      section.hidden = !shown;
      found += shown;
    }
    $('noIcons').textContent = found ? '' : 'No icons match that search';
  };
  search.addEventListener('input', filter);
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && search.value.trim()) $('iconList').querySelector('section:not([hidden]) button:not([hidden])')?.click();
  });
  $('closeIcons').addEventListener('click', () => dialog.close());
  $('chooseIcon').addEventListener('click', () => {
    search.value = '';
    filter();
    for (const { buttons } of groups) for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.icon === cfg.keys[selected]?.icon));
    dialog.showModal();
    $('iconList').scrollTop = 0;
  });
}
function pickFile(input, action) {
  input.addEventListener('change', () => {
    const [file] = input.files;
    input.value = ''; // so choosing the same file again still counts as a change
    if (file) action(file);
  });
}
function wire() {
  buildIconDialog();
  $('undo').addEventListener('click', undo);
  $('redo').addEventListener('click', redo);
  $('importLayout').addEventListener('click', () => $('importFile').click());
  $('exportLayout').addEventListener('click', exportLayout);
  pickFile($('importFile'), importLayout);
  $('choose').addEventListener('click', () => $('file').click());
  pickFile($('file'), (file) => addImage(file));
  $('removeImage').addEventListener('click', () => { editSelected(NO_PICTURE); $('choose').focus(); });
  for (const radio of document.getElementsByName('fit')) radio.addEventListener('change', () => editSelected({ fit: radio.value }));
  $('flipH').addEventListener('change', () => editSelected({ flipH: $('flipH').checked }));
  $('flipV').addEventListener('change', () => editSelected({ flipV: $('flipV').checked }));
  $('caption').addEventListener('input', () => editSelected({ caption: $('caption').value }, 'caption'));
  $('background').addEventListener('input', () => editSelected({ background: $('background').value }, 'background'));
  $('brightness').addEventListener('input', () => commit({ ...cfg, brightness: Number($('brightness').value) }, 'brightness'));
  $('rotation').addEventListener('change', () => commit({ ...cfg, rotation: Number($('rotation').value) }));
  $('copyKey').addEventListener('click', () => { copyKey(); navigator.clipboard?.writeText(`Deckify key ${numberOf(selected)}`).catch(() => {}); });
  $('pasteKey').addEventListener('click', pasteKey);
  $('clearKey').addEventListener('click', () => editKeys({ [selected]: {} }));
  $('sendChanges').addEventListener('click', () => sendKeys(unsentKeys()));
  $('sendAll').addEventListener('click', () => sendKeys(ORDER));

  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || $('iconDialog').open) return;
    const name = event.key.toLowerCase();
    if (name === 'z') { event.preventDefault(); (event.shiftKey ? redo : undo)(); }
    if (name === 'y') { event.preventDefault(); redo(); }
  });
  document.addEventListener('copy', (event) => {
    if (inText() || !getSelection().isCollapsed) return;
    event.preventDefault();
    event.clipboardData.setData('text/plain', `Deckify key ${numberOf(selected)}`); // replaces any older copied image
    copyKey();
  });
  document.addEventListener('paste', (event) => {
    const file = [...event.clipboardData.files].find((item) => item.type.startsWith('image/'));
    if (file) { event.preventDefault(); addImage(file); }
    else if (!inText()) pasteKey();
  });
  // A near miss must not make the browser open the image and leave the app.
  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('drop', (event) => {
    event.preventDefault();
    const [file] = event.dataTransfer.files;
    if (file) addImage(file);
  });
  addEventListener('beforeunload', (event) => { if (dirty || saving || sending) event.preventDefault(); });
}
async function init() {
  buildDock();
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem(UNSENT_STORE)); } catch { /* storage is optional */ }
  let warning;
  try {
    const loaded = await request('/api/config');
    warning = loaded.warning;
    // With no record, there is no telling whether the dock has these icons.
    const unsent = Array.isArray(stored) ? stored : Object.keys(loaded.config.keys).map(Number);
    for (const key of ORDER) onDock.set(key, unsent.includes(key) ? null : { data: loaded.config.keys[key], rotation: loaded.config.rotation });
    show(loaded.config, true);
  } catch (error) {
    // The page stays inert: editing now would overwrite a layout that exists but could not be read.
    setSaveStatus('Layout not loaded', true);
    document.body.classList.add('unavailable');
    notify(`Your layout could not be loaded. ${error.message}`, true);
    return;
  }
  wire();
  for (const el of document.querySelectorAll('[inert]')) el.inert = false;
  setSaveStatus('Saved');
  if (warning) notify(warning, true);
  subscribe();
}
init();
