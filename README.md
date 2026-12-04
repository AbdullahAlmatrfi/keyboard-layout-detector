# Keyboard Layout Detector

> Instantly fix Arabic ↔ English keyboard layout mistakes in any text field — on any website.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-green.svg)](manifest.json)
[![Version](https://img.shields.io/badge/version-5.2-orange.svg)](CHANGELOG.md)

---

## Overview

Keyboard Layout Detector is a Chrome extension that detects when text was typed in the wrong keyboard language and corrects it with a single shortcut.

**Example — typed in the wrong layout:**

| You typed | You meant | After Ctrl+Alt |
|-----------|-----------|----------------|
| `hgHv hg;kdr` | `الحب الكثير` | ✅ Fixed |
| `لاخ هشته فاخق` | `you write your` | ✅ Fixed |
| `now i am مخرث` | `now i am love` | ✅ Partial fix — correct words untouched |

If a word cannot be reliably converted (no dictionary match), it is flagged with an orange box so you can review it and teach it, rather than silently producing wrong text.

---

## Features

- **Bidirectional** — Arabic typed in English layout, and English typed in Arabic layout
- **Smart detection** — only converts words that are genuinely wrong; correct words in a mixed sentence are left untouched
- **Dictionary-backed** — built-in Arabic and English dictionaries prevent false conversions
- **Visual scan** — animated sweep shows which words will be changed before applying anything
- **Unknown word flagging** — orange highlight + floating label for words with no valid conversion
- **My words** — teach the extension names and slang; stored on your device only, editable from the popup
- **One-tap undo** — Ctrl+Z restores the original text at any time after a correction
---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl + Alt` (press and release) | Smart convert the focused field. With part of the text selected, converts exactly the selection |
| `Ctrl + Z` | Undo the last correction, as long as nothing was typed after it |

The smart mode decides per sentence: once a sentence is recognised as typed in the wrong layout, names, slang and other words missing from the dictionary are converted with it. Very short words that are valid in both layouts can stay unchanged when they stand alone; select them and press `Ctrl + Alt`.

The keyboard tables follow the Windows Arabic (101) layout.

---

## How It Works

Pressing `Ctrl+Alt` triggers a four-phase progressive scan:

**Phase 1 — Scan animation**
A sweep plays across the input to signal the scan is running.

**Phase 2 — Analysis**
Each word is tested against both dictionaries. Words that map to a valid word in the opposite language are queued for conversion. Words whose conversion result is not in any dictionary are flagged as "stuck."

**Phase 3 — Highlights**
- 🔴 Red box — words that will be auto-converted
- 🟠 Orange box — words that could not be matched to any dictionary entry

**Phase 4 — Correction**
Convertible words are replaced in the text. A toast notification previews the conversions (up to 5 per line; tap `+N more` to expand). Stuck words receive a floating label — hover to keep it, click to teach the extension that word.

---

## Installation

### From the Chrome Web Store
*(Link will appear here once published)*

### Developer Mode (manual install)

1. Clone or download this repository
2. Open Chrome and navigate to `chrome://extensions/`
3. Enable **Developer mode** (toggle in the top-right corner)
4. Click **Load unpacked** and select the extension folder
5. The extension is now active on all websites

> Also compatible with Brave, Edge, and any Chromium-based browser.

---

## Terms and Privacy Flow

The extension now uses a **Terms-first activation flow**:

1. On first install, `src/pages/consent.html` opens automatically.
2. User must click **Accept Terms** to activate the extension.
3. After acceptance, the page redirects to `src/pages/index.html` (How-To).
4. Until accepted, popup actions and keyboard shortcuts are locked.
5. Feedback sending is allowed only after Terms are accepted.

Privacy model summary:

- Normal correction stays local on the device.
- No page input text is sent during normal typing correction.
- Data can leave the browser only when the user explicitly sends popup feedback. Taught words stay on the device.

---

## Supported Input Types

| Element | Supported |
|---|---|
| `<input type="text / search / email / tel / url">` | ✅ |
| `<textarea>` | ✅ |
| `contenteditable` elements | ✅ |
| Embedded iframes (Google Docs, Twitter, etc.) | ✅ |
| Browser address bar | ❌ Browser security restriction |

---

## Number Handling

Numbers are never treated as layout mistakes.

| Input | Ctrl+Alt result |
|---|---|
| `123` | Unchanged |
| `test123` | Letters convert, digits stay |
| `0551234567` | Unchanged |

Selected text is converted by keyboard position; digits are never changed.

---

## Project Structure

```
keyboard-layout-detector/
├── src/
│   ├── background/
│   │   └── background.js        # Install/update bootstrap and Terms gate initialization
│   ├── content/
│   │   ├── content.js           # Page-level interactions and text replacement
│   │   ├── engine.js            # Wrong-layout detection (pure logic)
│   │   ├── fa-layout.js         # Arabic <-> English keyboard mapping
│   │   └── styles.css           # Injected content-script UI styles
│   ├── popup/
│   │   ├── popup.html           # Extension popup UI
│   │   ├── popup.css            # Popup styles
│   │   └── popup.js             # Popup actions, feedback flow, Terms checks
│   └── pages/
│       ├── index.html           # How-To / product landing page
│       ├── index.css            # How-To page styles
│       ├── consent.html         # Terms of Use acceptance page (first-run gate)
│       ├── privacy.html         # Privacy policy page
│       ├── test.html            # Local testing/demo playground
│       ├── scripts/
│       │   ├── demo.js          # How-To interactive demo logic
│       │   ├── i18n.js          # How-To i18n bootstrap
│       │   ├── consent.js       # Terms acceptance logic and redirect
│       │   └── privacy.js       # Privacy page EN/AR translations
│       ├── locales/
│       │   ├── en.json
│       │   └── ar.json
│       └── vendor/
│           └── i18next.min.js   # Local i18next runtime
│
├── data/
│   ├── dict-en.json             # English dictionary
│   └── dict-ar.json             # Arabic dictionary
│
├── assets/
│   ├── icons/                   # Extension icons (16/48/128 + brand icon)
│   └── screenshots/             # README and docs screenshots
│
├── tests/                     # node --test
├── manifest.json              # Chrome MV3 manifest
├── CHANGELOG.md               # Release notes
├── LICENSE                    # MIT license
└── README.md
```

---

## Contributing

Contributions are welcome — bug reports, dictionary additions, and pull requests alike.

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/your-feature`
3. Commit your changes: `git commit -m 'Add your feature'`
4. Push the branch: `git push origin feature/your-feature`
5. Open a Pull Request

To report a missing or incorrect dictionary word, use **Send Feedback** in the popup. To add a word just for yourself, click the label above an orange box, or use **My words** in the popup.

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md) for the full version history.

---

## Author

**Abdullah Mohammad Almatrfi** — [github.com/AbdullahAlmatrfi](https://github.com/AbdullahAlmatrfi)

---

## License

This project is licensed under the [MIT License](LICENSE).

