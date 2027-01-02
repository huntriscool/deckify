'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Thrown for layouts that are malformed, as opposed to files that cannot be read.
class LayoutError extends Error {
  constructor(message) { super(message); this.name = 'LayoutError'; this.statusCode = 400; }
}
const DEFAULTS = Object.freeze({ rotation: 90, brightness: 60, keys: {} });
const MAX_ICON_CHARS = 1_500_000;
const IMAGE_PREFIX = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i;

function normalizeConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new LayoutError('Layout must be a JSON object');
  const rotation = input.rotation === undefined ? DEFAULTS.rotation : Number(input.rotation);
  const brightness = input.brightness === undefined ? DEFAULTS.brightness : Number(input.brightness);
  if (![0, 90, 180, 270].includes(rotation)) throw new LayoutError('Rotation must be 0, 90, 180 or 270 degrees');
  if (!Number.isInteger(brightness) || brightness < 0 || brightness > 100) throw new LayoutError('Brightness must be from 0 to 100');
  const keys = {};
  const incoming = input.keys === undefined ? {} : input.keys;
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) throw new LayoutError('Invalid keys');
  if (Object.keys(incoming).length > 15) throw new LayoutError('Layout has too many keys');
  for (const [id, value] of Object.entries(incoming)) {
    if (!/^(?:[1-9]|1[0-5])$/.test(id)) throw new LayoutError(`Invalid key number: ${id}`);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new LayoutError(`Invalid data for key ${id}`);
    const image = value.image || '';
    if (typeof image !== 'string' || image.length > MAX_ICON_CHARS || (image && !IMAGE_PREFIX.test(image))) {
      throw new LayoutError(`Invalid image for key ${id}`);
    }
    const icon = value.icon ?? '';
    if (typeof icon !== 'string' || !/^[a-z0-9-]{0,40}$/.test(icon)) throw new LayoutError(`Invalid icon for key ${id}`);
    const caption = value.caption ?? '';
    const background = value.background ?? '#0d111b';
    const fit = value.fit ?? 'cover';
    if (typeof background !== 'string' || !/^#[0-9a-f]{6}$/i.test(background)) throw new LayoutError(`Invalid background on key ${id}`);
    if (!['cover', 'contain'].includes(fit)) throw new LayoutError(`Invalid image fit on key ${id}`);
    if (typeof caption !== 'string' || caption.length > 12) throw new LayoutError(`Caption on key ${id} must be 12 characters or fewer`);
    if (typeof value.flipH !== 'undefined' && typeof value.flipH !== 'boolean') throw new LayoutError(`Invalid horizontal flip for key ${id}`);
    if (typeof value.flipV !== 'undefined' && typeof value.flipV !== 'boolean') throw new LayoutError(`Invalid vertical flip for key ${id}`);
    keys[id] = { ...(image ? { image } : icon ? { icon } : {}), ...(caption ? { caption } : {}), ...(value.flipH ? { flipH: true } : {}), ...(value.flipV ? { flipV: true } : {}), ...(background !== '#0d111b' ? { background } : {}), ...(fit !== 'cover' ? { fit } : {}) };
  }
  // Hardware key numbering is fixed, so layout data is not allowed to redefine it.
  return { rotation, brightness, keys };
}

function readConfig(filename) {
  let text;
  try { text = fs.readFileSync(filename, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return { ...DEFAULTS, keys: {} };
    throw error;
  }
  try { return normalizeConfig(JSON.parse(text)); }
  catch (error) { throw error instanceof SyntaxError ? new LayoutError('The file is not valid JSON') : error; }
}

// A damaged layout must not lock the user out, and must not be overwritten by the next autosave.
function loadConfig(filename) {
  try { return { config: readConfig(filename) }; }
  catch (error) {
    if (!(error instanceof LayoutError)) throw error;
    const { dir, name, ext } = path.parse(filename);
    const kept = path.join(dir, `${name}.damaged-${Date.now()}${ext}`);
    fs.renameSync(filename, kept);
    return { config: { ...DEFAULTS, keys: {} }, warning: `Your saved layout could not be read (${error.message}). It was kept as ${path.basename(kept)}.` };
  }
}

function writeConfig(filename, config) {
  const clean = normalizeConfig(config);
  const temp = path.join(path.dirname(filename), `.${path.basename(filename)}.${process.pid}.tmp`);
  try {
    fs.writeFileSync(temp, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(temp, filename);
  } finally {
    try { fs.unlinkSync(temp); } catch { /* already renamed */ }
  }
  return clean;
}

module.exports = { normalizeConfig, loadConfig, writeConfig };
