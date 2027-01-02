# Deckify

**A private, local icon studio for the Kmart Anko 15-key Shortcut Dock (USB `0100:1008`).**

_Deckify is an independent, unofficial companion project and is not affiliated with or endorsed by Kmart or Anko._

Deckify lets you customise the images displayed on the dock's 15 keys. It is **not** a shortcut/action programming tool: image customisation does not change what the physical keys do. It runs as a desktop app or in your browser, while a local process talks to the dock using USB HID. No account or cloud connection is required.

## Getting started

Requires **Node.js 20 or newer**. Use the latest stable LTS release. Tested with a real dock on **Windows** and on **Macs** with Apple silicon and Intel. Linux and the Windows desktop app are untested.

1. Connect the Anko Shortcut Dock to the computer. If macOS asks whether to allow the accessory, choose **Allow**.
2. **Close the official Shortcut Dock software**, including its background/tray process. Only one program can open the HID interface at a time.
3. Download/unzip this project and open the `deckify` folder.
4. Launch:

```bash
npm install --omit=dev
npm start
```

   If npm says it blocked an install script for `node-hid`, you can ignore it on Windows and macOS.

5. The UI opens at **http://localhost:4310**. Leave the terminal window open while using Deckify.

### Desktop app

The desktop app is the same editor in its own window, and needs no Node.js or terminal once built. To build it for the computer you are on:

```bash
npm install
npm run dist
```

The app appears in `dist/`: a `.dmg` on a Mac, an installer on Windows. `npm run desktop` opens it without building.

- The app is not signed with a paid certificate, so a downloaded copy gets a warning the first time. On a Mac, allow it in **System Settings > Privacy & Security**. On Windows, choose **More info**, then **Run anyway**.
- It keeps its own layout, separate from the browser version. Use **Export** and **Import** to move one across.
- Run only one version at a time, because they would compete for the dock.

Want to try it **without a dock or any npm install**? Run `npm run demo`, which sends icons to a pretend dock.

![Deckify showing a dock layout beside the key editor](docs/screenshot.png)

## Using Deckify

Keys are numbered 1 to 15 from the top left, matching how you look at the dock. Select a key on screen, or press it on the dock.

- **Add an image** (PNG, JPG or WebP) by choosing, dropping or pasting it. Fill the key or fit the whole image, and flip it if needed.
- **Or choose an icon** or app logo from the built-in set. It turns black or white to suit the background colour you pick.
- **Add a label** of up to 12 characters. With an image or icon it sits along the bottom; without one it fills the key.
- **Rearrange keys** by dragging one onto another to swap them.
- **Undo and redo** every change, including imports and dock settings.
- **Import and export** layouts as `.json` files, with images included.

When the dock connects, Deckify clears its built-in picture and sends your saved layout. After that, edits save on this computer automatically, but the dock changes only when you send them. An **amber dot** marks each key that is not on the dock yet. **Send changes** sends just those keys. **Send all 15** sends everything, including blank keys; use it whenever the dock and the preview disagree.

| Shortcut | Action |
| --- | --- |
| Arrow keys | Move between keys |
| Shift + arrow keys | Swap with the neighbouring key |
| Enter or double-click | Choose an image |
| Delete | Clear the key |
| Ctrl/Cmd + C, V | Copy and paste a key |
| Ctrl/Cmd + Z, Ctrl/Cmd + Shift + Z | Undo, redo |

## Troubleshooting

| Symptom | What to try |
| --- | --- |
| **Dock not found** | Check the USB cable and close the official software. Deckify reconnects by itself within a few seconds. |
| **Port 4310 is in use** | Close the other Deckify window, or set `PORT=4311` before launching. |
| **Icons look sideways** | Change **Icon rotation**, then send. The default is 90°. |
| **Dock and preview disagree** | Choose **Send all 15**. |
| **Your saved layout could not be read** | Deckify starts empty and keeps the damaged file beside the original as `dock_layout.damaged-….json`. |
| **The USB driver could not be loaded** | Run `npm install` with a current Node.js LTS version. `npm run demo` works without it. |

## Development

`npm test` runs the tests, which use a simulated USB device. `npm run check` checks syntax. The only runtime dependency is `node-hid`. Electron and electron-builder are used only to build the desktop app, and `desktop.js` is the only file specific to it.

## Privacy and publishing

- Local web server binds to **127.0.0.1 only**, not your Wi-Fi/public interface.
- Each app run generates an in-memory API token for local requests.
- No analytics, accounts, remote image uploads or cloud sync.
- Images are embedded in `dock_layout.json`, which is **personal user data** and is excluded from published source packages via `.gitignore`.
- Exported `.json` layouts may contain personal images. Treat those backups as private unless you deliberately share them.
- This is a **locally hosted companion app, not a static website**. Hosting only `public/` on a web host will not provide USB access.

Source code is under the MIT license. The built-in icons come from [Lucide](https://lucide.dev); their licence is in `public/icons.js`. App logos come from [Simple Icons](https://simpleicons.org) and are trademarks of their owners, who do not endorse Deckify.
