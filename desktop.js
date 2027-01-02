'use strict';
// Shows the same local server and page as `npm start`, in a window of its own.
const path = require('node:path');
const { app, BrowserWindow, Menu, dialog } = require('electron');
const { createDeckify } = require('./server');

let deckify;
let win;

async function open() {
  // macOS needs the Edit menu for copy and paste to work.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  deckify = createDeckify({ configPath: path.join(app.getPath('userData'), 'dock_layout.json'), mock: process.argv.includes('--demo') });
  const port = await deckify.start(0);
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 400,
    minHeight: 500,
    title: 'Deckify',
    webPreferences: { backgroundThrottling: false }, // a minimised window must still send icons to a replugged dock
  });
  // The page blocks closing while it saves or sends. A browser asks the user; Electron would silently stay open.
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, { message: 'Deckify is still saving or sending.', buttons: ['Keep open', 'Close anyway'], defaultId: 0, cancelId: 0 });
    if (choice === 1) event.preventDefault();
  });
  await win.loadURL(`http://localhost:${port}/`);
}

// Two copies would fight over the dock.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => { if (deckify) deckify.stop(); });
  app.whenReady().then(open).catch((error) => {
    dialog.showErrorBox('Deckify could not start', error.message);
    app.quit();
  });
}
