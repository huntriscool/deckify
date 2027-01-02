# Deckify

**A private, local icon studio for the Kmart Anko 15-key Shortcut Dock (USB `0100:1008`).**

_Deckify is an independent, unofficial companion project and is not affiliated with or endorsed by Kmart or Anko._

Deckify lets you customise the images displayed on the dock's 15 keys. It is **not** a shortcut/action programming tool: image customisation does not change what the physical keys do. No account or cloud connection is required.

## Get Deckify

**[Download the latest version](https://github.com/huntriscool/deckify/releases/latest)** and pick the file for your computer:

| Computer | File ends in |
| --- | --- |
| Windows (64-bit) | `win-x64.exe` |
| Mac with Apple silicon (M1 or newer) | `mac-arm64.dmg` |
| Mac with an Intel processor | `mac-x64.dmg` |

1. **Install it.** On Windows, run the file. On a Mac, open it and drag Deckify to Applications.
2. **Close the official Shortcut Dock software**, including its background/tray process. Only one program can use the dock at a time.
3. **Plug in the dock and open Deckify.** If macOS asks whether to allow the accessory, choose **Allow**.

The app is not signed with a paid certificate, so you get a warning the first time. On Windows, choose **More info**, then **Run anyway**. On a Mac, try to open it once, then go to **System Settings > Privacy & Security** and choose **Open Anyway**.

All three versions are tested with a real dock.

![Deckify showing a dock layout beside the key editor](docs/screenshot.png)

## Using Deckify

Keys are numbered 1 to 15 from the top left, matching how you look at the dock. Select a key on screen, or press it on the dock.

- **Add an image** (PNG, JPG or WebP) by choosing, dropping or pasting it. Fill the key or fit the whole image, and flip it if needed.
- **Or choose an icon** or app logo from the built-in set. It turns black or white to suit the background colour you pick.
- **Add a label** of up to 12 characters. With an image or icon it sits along the bottom; without one it fills the key.
- **Rearrange keys** by dragging one onto another to swap them.
- **Undo and redo** every change, including imports and dock settings.
- **Import and export** layouts as `.json` files, with images included. To bring over a layout from the old browser version, import the `dock_layout.json` in its folder.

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
| **Icons look sideways** | Change **Icon rotation**, then send. The default is 90°. |
| **Dock and preview disagree** | Choose **Send all 15**. |
| **Your saved layout could not be read** | Deckify starts empty and keeps the damaged file beside the original as `dock_layout.damaged-….json`. |
| **The USB driver could not be loaded** | Download and install Deckify again. |

## Development

You only need this to change Deckify itself. It requires Node.js 20 or newer.

- `npm install`, then `npm start`, opens the app from source. `npm run demo` uses a pretend dock.
- `npm test` runs the tests, which use a simulated USB device. `npm run check` checks syntax.
- `npm run dist` builds the app for the computer you are on, into `dist/`.

## Privacy and publishing

- The window talks to the dock through a server inside the app, which listens on **127.0.0.1 only** and needs a token made fresh each run.
- No analytics, accounts, remote image uploads or cloud sync.
- Images are embedded in `dock_layout.json`, which is **personal user data** and is excluded from published source packages via `.gitignore`.
- Exported `.json` layouts may contain personal images. Treat those backups as private unless you deliberately share them.

Source code is under the MIT license. The built-in icons come from [Lucide](https://lucide.dev); their licence is in `public/icons.js`. App logos come from [Simple Icons](https://simpleicons.org) and are trademarks of their owners, who do not endorse Deckify.
