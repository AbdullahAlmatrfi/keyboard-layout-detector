class ModernLayoutDetector {
  constructor() {
    this.consentVersion = '2026-03-15-v1';
    this.termsAccepted = false;
    this._termsToastAt = 0;
    this.undoButton = null;
    this.currentElement = null;
    this.currentWordData = null;
    this.undoHistory = [];
    this.isCorrectingNow = false;
    this.pauseExtension = false;
    this.toastEl = null;        // single persistent toast element
    this._toastHideTimer = null;
    this._toastClickHandler = null;
    this._scrollDismissHandler = null;
    this._scrollDismissTargets = null;

    this.engine = null;         // built from the dictionaries on first use
    this._enginePromise = null;
    this._shortcutArmed = false;

    this.init();
  }

  async init() {
    try {
      // Load pause setting from chrome.storage
      if (window.chrome && chrome.storage && chrome.storage.sync) {
        chrome.storage.sync.get(['pauseExtension'], (data) => {
          this.pauseExtension = !!data.pauseExtension;
        });

        this.refreshTermsStatus();

        // Listen for storage changes
        chrome.storage.onChanged.addListener((changes, area) => {
          if (area === 'sync' && changes.pauseExtension) {
            this.pauseExtension = changes.pauseExtension.newValue;
          }
          if (area === 'local' && (changes.kldConsentStatus || changes.kldConsentVersion)) {
            this.refreshTermsStatus();
          }
        });
      }

      // Listen for messages from popup (guarded for restricted pages)
      if (chrome.runtime && chrome.runtime.onMessage) {
        chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
          // Every frame gets this message but only the first reply counts, so the
          // frame holding the focused field answers; the top frame answers late
          // as a fallback.
          const owns = request.action === 'convert'
            ? this.isInputElement(document.activeElement)
            : this.undoHistory.length > 0;
          if (!owns) {
            if (window !== window.top) return false;
            // If focus is inside a child frame, give that frame time to finish.
            const inChildFrame = /^I?FRAME$/.test(document.activeElement && document.activeElement.tagName);
            setTimeout(() => sendResponse({ success: false, hasUndo: false, message: 'No input field is focused' }),
              inChildFrame ? 5000 : 250);
            return true;
          }

          if (!this.termsAccepted) {
            sendResponse({ success: false, message: 'Accept Terms of Use to activate extension.' });
            return false;
          }
          if (this.pauseExtension) {
            sendResponse({ success: false, message: 'Extension is paused' });
            return false;
          }

          if (request.action === 'convert') {
            this.convert(document.activeElement).then(sendResponse);
            return true;
          }
          if (request.action === 'undo') {
            this.undoLastCorrection().then(success => sendResponse({ success }));
            return true;
          }
          if (request.action === 'checkUndo') {
            sendResponse({ hasUndo: true });
          }
          return false;
        });
      }

      this.createUndoButton();
      // Use capture phase (true) so our shortcuts fire BEFORE sites like Gmail can block them
      document.addEventListener('keydown', this.handleKeydown.bind(this), true);
      document.addEventListener('keyup', this.handleKeyup.bind(this), true);
      const disarm = () => { this._shortcutArmed = false; };
      document.addEventListener('mousedown', disarm, true);
      window.addEventListener('blur', disarm);
      console.log('🚀 Modern Layout Detector loaded!');
    } catch (e) {
      console.warn('⚠️ Layout Detector: init failed (likely a restricted page):', e.message);
    }
  }

  refreshTermsStatus() {
    try {
      if (!chrome.storage || !chrome.storage.local) {
        this.termsAccepted = false;
        return;
      }
      chrome.storage.local.get(['kldConsentStatus', 'kldConsentVersion'], (data) => {
        this.termsAccepted = !!(data && data.kldConsentStatus === 'accepted' && data.kldConsentVersion === this.consentVersion);
      });
    } catch (_) {
      this.termsAccepted = false;
    }
  }

  // ─── UI COMPONENTS ─────────────────────────────────────────────────

  createUndoButton() {
    this.undoButton = document.createElement('div');
    this.undoButton.className = 'undo-button';
    const undoIcon = document.createElement('span');
    undoIcon.className = 'undo-icon';
    undoIcon.textContent = '↶';
    const undoText = document.createElement('span');
    undoText.className = 'undo-text';
    undoText.textContent = 'Undo';
    this.undoButton.appendChild(undoIcon);
    this.undoButton.appendChild(undoText);
    this.undoButton.style.display = 'none';

    this.undoButton.addEventListener('click', () => {
      this.undoLastCorrection();
    });

    (document.body || document.documentElement).appendChild(this.undoButton);
  }

  showNotification(message, type = 'info', onClick = null) {
    // Create the single toast element once
    if (!this.toastEl) {
      this.toastEl = document.createElement('div');
      this.toastEl.className = 'auto-correct-notification';
      this.toastEl.style.opacity = '0';
      (document.body || document.documentElement).appendChild(this.toastEl);
    }

    // Cancel any pending hide timer so previous message doesn't cut this one short
    if (this._toastHideTimer) {
      clearTimeout(this._toastHideTimer);
      this._toastHideTimer = null;
    }

    // Remove any previous click handler
    if (this._toastClickHandler) {
      this.toastEl.removeEventListener('click', this._toastClickHandler);
      this._toastClickHandler = null;
      this.toastEl.style.cursor = '';
      this.toastEl.style.pointerEvents = '';
    }

    // Update content and type
    this.toastEl.textContent = message;
    this.toastEl.className = `auto-correct-notification ${type}`;

    // Attach click handler if provided
    if (onClick) {
      this._toastClickHandler = onClick;
      this.toastEl.addEventListener('click', this._toastClickHandler);
      this.toastEl.style.cursor = 'pointer';
      this.toastEl.style.pointerEvents = 'auto';
    } else {
      this.toastEl.style.pointerEvents = 'none';
    }

    // Position toast relative to the focused input:
    //   - enough space above  → appear above the input
    //   - input near top edge → appear below the input
    //   - no input detected   → viewport bottom-center fallback
    const el = document.activeElement;
    let inputRect = null;
    if (el && this.isInputElement(el)) {
      try { inputRect = el.getBoundingClientRect(); } catch (e) { /* cross-origin iframe */ }
    }

    // Always reset both top and bottom first to prevent simultaneous top+bottom stretch
    this.toastEl.style.top = '';
    this.toastEl.style.bottom = '';
    this.toastEl.style.height = 'auto';

    if (inputRect) {
      const centerX = Math.round(inputRect.left + inputRect.width / 2);
      this.toastEl.style.left = centerX + 'px';

      if (inputRect.top > 54) {
        // Enough space above — show above the input
        this.toastEl.style.top = Math.round(inputRect.top - 50) + 'px';
      } else {
        // Input is near the top (search bars) — show below it
        this.toastEl.style.top = Math.round(inputRect.bottom + 8) + 'px';
      }
    } else {
      // Fallback: viewport bottom-center
      this.toastEl.style.left = Math.round(window.innerWidth / 2) + 'px';
      this.toastEl.style.top = 'auto';
      this.toastEl.style.bottom = '24px';
    }

    // Animate in: start shifted down 8px, fade to final position
    this.toastEl.style.transition = 'none';
    this.toastEl.style.opacity = '0';
    this.toastEl.style.transform = 'translateX(-50%) translateY(8px)';

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        this.toastEl.style.transition = 'opacity 0.25s ease, transform 0.3s cubic-bezier(0.175, 0.885, 0.32, 1.275)';
        this.toastEl.style.opacity = '1';
        this.toastEl.style.transform = 'translateX(-50%) translateY(0)';
      });
    });

    // Auto-hide after 2.5s
    this._toastHideTimer = setTimeout(() => {
      if (this.toastEl) {
        this.toastEl.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
        this.toastEl.style.opacity = '0';
        this.toastEl.style.transform = 'translateX(-50%) translateY(8px)';
      }
    }, 2500);
  }

  // Show a clickable warning toast for words the scanner couldn't convert
  showClickableReportToast(stuckWords, element, stuckHighlights = []) {
    const label = stuckWords.length === 1
      ? `⚠️ "${stuckWords[0]}" wasn't converted — tap to report`
      : `⚠️ ${stuckWords.length} words weren't converted — tap to report`;

    this.showNotification(label, 'warning', () => {
      // Hide toast immediately on click
      if (this.toastEl) this.toastEl.style.opacity = '0';
      // Fade out orange highlights
      stuckHighlights.forEach(h => {
        h.style.transition = 'opacity 0.3s ease';
        h.style.opacity = '0';
        setTimeout(() => { if (h.parentNode) h.parentNode.removeChild(h); }, 320);
      });
      this.showReportPanel(stuckWords[0], element);
    });

    // Use breathing animation for this special toast
    if (this.toastEl) {
      this.toastEl.classList.add('toast-breathing');
    }

    // Override auto-hide to give more time to read & click
    if (this._toastHideTimer) clearTimeout(this._toastHideTimer);
    this._toastHideTimer = setTimeout(() => {
      if (this.toastEl) {
        this.toastEl.classList.remove('toast-breathing');
        this.toastEl.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
        this.toastEl.style.opacity = '0';
        this.toastEl.style.transform = 'translateX(-50%) translateY(8px)';
      }
    }, 7000);
  }

  // Create orange highlight boxes for stuck words (not in dictionary)
  createStuckWordHighlights(element, stuckWords) {
    if (!stuckWords.length) return null;
    const PAD = 2; // tight — mirror div already gives pixel-perfect size
    // Collect positions for all stuck words
    const originals = stuckWords.map(s => s.original);
    const positions = [];
    for (const match of this.readText(element).text.matchAll(/\S+/g)) {
      if (!originals.includes(match[0])) continue;
      const pos = this.getPreciseWordPosition(element, match.index, match.index + match[0].length);
      if (pos.width > 0) positions.push(pos);
    }
    if (!positions.length) return null;

    // One precise box per word — no merged blob
    const allBoxes = positions.map(pos => {
      const h = document.createElement('div');
      h.className = 'stuck-word-highlight';
      h.style.left = (pos.x - PAD) + 'px';
      h.style.top = (pos.y - PAD) + 'px';
      h.style.width = (pos.width + PAD * 2) + 'px';
      h.style.height = (pos.height + PAD * 2) + 'px';
      (document.body || document.documentElement).appendChild(h);
      requestAnimationFrame(() => {
        h.style.transition = 'all 0.35s ease-out';
        h.style.opacity = '1';
        h.style.transform = 'scale(1)';
      });
      return h;
    });
    // Attach the full group to the first box so callers can address all at once
    allBoxes[0]._allBoxes = allBoxes;
    return allBoxes[0];
  }

  // Create clickable "not in dictionary" label floating above stuck word(s)
  createNotInDictLabel(words, highlightEl, element, orangeBox = null) {
    // Operate on a single box or the whole per-word group
    const fadeBoxGroup = (box, transition, opacity, removeDelay) => {
      const boxes = (box && box._allBoxes) ? box._allBoxes : (box ? [box] : []);
      boxes.forEach(b => {
        if (!b || !b.parentNode) return;
        b.style.transition = transition;
        b.style.opacity = opacity;
        if (removeDelay != null) setTimeout(() => { if (b.parentNode) b.parentNode.removeChild(b); }, removeDelay);
      });
    };
    const showBoxGroup = (box) => {
      const boxes = (box && box._allBoxes) ? box._allBoxes : (box ? [box] : []);
      boxes.forEach(b => { b.style.transition = 'none'; b.style.opacity = '1'; });
    };

    const label = document.createElement('div');
    label.className = 'kld-not-in-dict-label';
    const displayWords = words.map(w => (typeof w === 'object' ? w.original : w));
    const line1 = document.createElement('div');
    line1.textContent = displayWords.length === 1 ? '⚠ not in dictionary' : `⚠ ${displayWords.length} words not in dictionary`;
    const line2 = document.createElement('div');
    line2.className = 'kld-not-in-dict-sub';
    line2.textContent = 'click to add 👆';
    label.appendChild(line1);
    label.appendChild(line2);

    const hLeft = parseFloat(highlightEl.style.left) || 0;
    const hTop = parseFloat(highlightEl.style.top) || 0;
    const hHeight = parseFloat(highlightEl.style.height) || 24;
    const LABEL_HEIGHT = 44;
    const MARGIN = 6;

    // Flip below if not enough space above (same logic as the toast)
    const spaceAbove = hTop;
    const goBelow = spaceAbove < LABEL_HEIGHT + MARGIN + 54; // 54 = browser toolbar clearance

    label.style.left = hLeft + 'px';
    label.style.top = goBelow
      ? (hTop + hHeight + MARGIN) + 'px'
      : (hTop - LABEL_HEIGHT - MARGIN) + 'px';
    label.style.opacity = '0';
    label.style.transform = 'translateY(4px) scale(0.9)';
    (document.body || document.documentElement).appendChild(label);

    label.addEventListener('click', (e) => {
      e.stopPropagation();
      clearTimeout(fadeTimer);
      if (label.parentNode) label.parentNode.removeChild(label);
      // Fade orange box(es) out on click too
      fadeBoxGroup(orangeBox, 'opacity 0.25s ease', '0', 270);
      this.showReportPanel(words, element);
    });

    // Animate in
    requestAnimationFrame(() => requestAnimationFrame(() => {
      label.style.transition = 'opacity 0.15s ease, transform 0.15s ease';
      label.style.opacity = '1';
      label.style.transform = 'translateY(0) scale(1)';
    }));

    // Auto-fade logic — paused while mouse is over the label (orange box stays in sync)
    let fadeTimer = null;

    const fadeOut = () => {
      label.style.transition = 'opacity 0.3s ease';
      label.style.opacity = '0';
      setTimeout(() => { if (label.parentNode) label.parentNode.removeChild(label); }, 320);
      // Fade orange box(es) at the same time
      fadeBoxGroup(orangeBox, 'opacity 0.3s ease', '0', 320);
    };

    const startFade = (delay) => {
      clearTimeout(fadeTimer);
      fadeTimer = setTimeout(fadeOut, delay);
    };

    label.addEventListener('mouseenter', () => {
      clearTimeout(fadeTimer);
      // Keep orange box(es) visible while hovering label
      if (orangeBox) showBoxGroup(orangeBox);
    });

    label.addEventListener('mouseleave', () => {
      startFade(1200); // fade both 1.2s after mouse leaves
    });

    // Initial 3s timer
    startFade(3000);

    return label;
  }

  // Floating on-page report panel
  showReportPanel(wrongWordRaw, anchorElement) {
    // Normalise: always work with {original, converted} objects internally
    const rawArr = Array.isArray(wrongWordRaw) ? wrongWordRaw : [wrongWordRaw];
    const words = rawArr.map(w => typeof w === 'string' ? { original: w, converted: '' } : w);
    // Dismiss any active toast
    if (this.toastEl) {
      this.toastEl.classList.remove('toast-breathing');
      this.toastEl.style.transition = 'opacity 0.15s ease';
      this.toastEl.style.opacity = '0';
      this.toastEl.style.pointerEvents = 'none';
    }
    if (this._toastHideTimer) { clearTimeout(this._toastHideTimer); this._toastHideTimer = null; }

    const existing = document.getElementById('kld-report-panel');
    if (existing) existing.remove();

    const panel = document.createElement('div');
    panel.id = 'kld-report-panel';
    panel.className = 'kld-report-panel';

    // Header
    const header = document.createElement('div');
    header.className = 'kld-report-header';
    const title = document.createElement('div');
    title.className = 'kld-report-title';
    title.textContent = '📝 Report missing word';
    const closeBtn = document.createElement('button');
    closeBtn.className = 'kld-report-close';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => panel.remove());
    header.appendChild(title);
    header.appendChild(closeBtn);

    // Wrong word — text field for one word, dropdown for multiple
    const wrongLabel = document.createElement('div');
    wrongLabel.className = 'kld-report-label';
    wrongLabel.textContent = 'Wrong word typed:';

    // Per-word correction map: original → correction (pre-filled with computed conversion)
    const corrections = Object.fromEntries(words.map(w => [w.original, w.converted || '']));

    let wrongWordEl;
    if (words.length === 1) {
      wrongWordEl = document.createElement('input');
      wrongWordEl.className = 'kld-report-input';
      wrongWordEl.type = 'text';
      wrongWordEl.value = words[0].original;
      wrongWordEl.readOnly = true;
    } else {
      wrongWordEl = document.createElement('select');
      wrongWordEl.className = 'kld-report-input kld-report-select';
      words.forEach(w => {
        const opt = document.createElement('option');
        opt.value = w.original;
        opt.textContent = w.original;
        wrongWordEl.appendChild(opt);
      });
    }

    // Correct word input — pre-filled with the computed conversion
    const correctLabel = document.createElement('div');
    correctLabel.className = 'kld-report-label';
    correctLabel.textContent = words.length === 1 ? 'Should be:' : `Should be: (word 1 of ${words.length})`;
    const correctInput = document.createElement('input');
    correctInput.className = 'kld-report-input';
    correctInput.type = 'text';
    correctInput.placeholder = 'Confirm or edit the correct word…';
    correctInput.value = words[0].converted || '';

    // Small hint under the pre-filled suggestion
    const hint = document.createElement('div');
    hint.className = 'kld-report-hint';
    hint.textContent = 'Is this correct? Edit if needed.';
    // When dropdown changes: save current correction, load stored one for new selection
    if (words.length > 1) {
      let lastSelected = words[0].original;
      wrongWordEl.addEventListener('change', () => {
        corrections[lastSelected] = correctInput.value;
        lastSelected = wrongWordEl.value;
        correctInput.value = corrections[lastSelected] || '';
        const idx = wrongWordEl.selectedIndex + 1;
        correctLabel.textContent = `Should be: (word ${idx} of ${words.length})`;
        correctInput.style.border = '';
        correctInput.focus();
      });
    }

    // Submit button — sends ALL filled corrections at once
    const submitBtn = document.createElement('button');
    submitBtn.className = 'kld-report-submit';
    submitBtn.textContent = '📤 Submit';
    submitBtn.addEventListener('click', async () => {
      corrections[wrongWordEl.value] = correctInput.value;

      const pairs = words.map(w => ({ wrong: w.original, correct: corrections[w.original].trim() })).filter(p => p.correct);
      if (!pairs.length) {
        correctInput.style.border = '1.5px solid #ef4444';
        correctInput.focus();
        return;
      }
      submitBtn.textContent = '⏳ Sending…';
      submitBtn.disabled = true;
      for (const { wrong, correct } of pairs) {
        await this.submitReport(wrong, correct, null);
      }
      // Apply conversions directly in the text field (whole words only)
      if (anchorElement && document.contains(anchorElement)) {
        const fixes = new Map(pairs.map(p => [p.wrong, p.correct]));
        const changes = [...this.readText(anchorElement).text.matchAll(/\S+/g)]
          .filter(m => fixes.has(m[0]) && fixes.get(m[0]) !== m[0])
          .map(m => ({ start: m.index, end: m.index + m[0].length, original: m[0], converted: fixes.get(m[0]) }));
        if (changes.length) await this.replaceInElement(anchorElement, changes);
      }
      panel.remove();
      this.showNotification(
        pairs.length === 1 ? '✅ Reported & converted! Thank you 🙏' : `✅ ${pairs.length} words reported & converted! Thank you 🙏`,
        'success'
      );
    });
    correctInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitBtn.click();
    });

    panel.appendChild(header);
    panel.appendChild(wrongLabel);
    panel.appendChild(wrongWordEl);
    panel.appendChild(correctLabel);
    panel.appendChild(correctInput);
    panel.appendChild(hint);
    panel.appendChild(submitBtn);
    (document.body || document.documentElement).appendChild(panel);

    // Always position top-right, right under the browser toolbar / extension icon
    panel.style.top = '52px';
    panel.style.right = '12px';
    panel.style.left = '';

    // Animate in
    panel.style.opacity = '0';
    panel.style.transform = 'translateY(8px)';
    requestAnimationFrame(() => {
      panel.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      panel.style.opacity = '1';
      panel.style.transform = 'translateY(0)';
    });

    correctInput.focus();
  }

  async submitReport(wrongWord, correctWord, panel) {
    const canSend = await this.canSendExternalReports();
    if (!canSend) {
      if (panel) panel.remove();
      this.showNotification('🔒 Local-only mode: accept Terms of Use to send reports.', 'warning', () => {
        window.open(chrome.runtime.getURL('src/pages/consent.html'), '_blank');
      });
      return;
    }

    const FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSdkButKdnqvsIuW0e02t2vb32AAipIpwBI2OFIl6VNe9C7fvw/formResponse';
    const value = `${wrongWord} → ${correctWord}`;
    try {
      const body = new URLSearchParams();
      body.append('entry.1321325259', value);
      await fetch(FORM_URL, {
        method: 'POST',
        mode: 'no-cors',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString()
      });
      if (panel) { panel.remove(); this.showNotification('✅ Reported! Thank you 🙏', 'success'); }
    } catch (e) {
      // Fallback: open pre-filled form tab
      const url = `https://docs.google.com/forms/d/e/1FAIpQLSdkButKdnqvsIuW0e02t2vb32AAipIpwBI2OFIl6VNe9C7fvw/viewform?usp=pp_url&entry.1321325259=${encodeURIComponent(value)}`;
      window.open(url, '_blank');
      if (panel) panel.remove();
      this.showNotification('✅ Opening report form…', 'info');
    }
  }

  canSendExternalReports() {
    return new Promise((resolve) => {
      try {
        if (!chrome.storage || !chrome.storage.local) {
          resolve(false);
          return;
        }

        chrome.storage.local.get(['kldConsentStatus', 'kldConsentVersion'], (data) => {
          const accepted = data && data.kldConsentStatus === 'accepted' && data.kldConsentVersion === this.consentVersion;
          resolve(!!accepted);
        });
      } catch (_) {
        resolve(false);
      }
    });
  }

  // ─── DICTIONARY & VALIDATION ───────────────────────────────────────

  // Loaded on first use so that pages and frames which never need it pay nothing.
  ensureEngine() {
    if (!this._enginePromise) {
      const load = file => fetch(chrome.runtime.getURL(file)).then(r => r.json());
      this._enginePromise = Promise.all([load('data/dict-en.json'), load('data/dict-ar.json')])
        .then(([en, ar]) => { this.engine = window.KLDEngine.create(en, ar); return this.engine; })
        .catch(e => {
          this._enginePromise = null;
          console.warn('⚠️ Dictionary load failed:', e.message);
          return null;
        });
    }
    return this._enginePromise;
  }

  // ─── KEYBOARD SHORTCUTS ────────────────────────────────────────────

  rememberShortcut(name) {
    try {
      if (chrome.storage && chrome.storage.local) {
        chrome.storage.local.set({
          kldLastShortcut: name,
          kldLastShortcutAt: new Date().toISOString()
        });
      }
    } catch (_) {
      // ignore storage issues on restricted pages
    }
  }
  // Ctrl+Alt fires on release, and only if no other key was pressed meanwhile,
  // so AltGr and Ctrl+Alt+<key> combinations are left to the page.
  handleKeydown(event) {
    const isModifier = event.key === 'Control' || event.key === 'Alt';
    if (isModifier && event.ctrlKey && event.altKey && !event.shiftKey && !event.metaKey &&
        !event.getModifierState('AltGraph')) {
      if (!this.pauseExtension && this.isInputElement(document.activeElement)) {
        this._shortcutArmed = true;
        event.preventDefault();
      }
      return;
    }
    if (!isModifier) this._shortcutArmed = false;

    // Ctrl+Z is taken over only while the field still holds exactly what we wrote;
    // after any further typing the browser's own undo applies.
    if ((event.ctrlKey || event.metaKey) && event.code === 'KeyZ' && !event.shiftKey && !event.altKey) {
      if (this.termsAccepted && !this.pauseExtension && this.canUndo(document.activeElement)) {
        this.rememberShortcut('Ctrl+Z');
        event.preventDefault();
        this.undoLastCorrection();
      }
    }
  }

  handleKeyup(event) {
    if (!this._shortcutArmed || (event.key !== 'Control' && event.key !== 'Alt')) return;
    this._shortcutArmed = false;
    event.preventDefault();

    if (!this.termsAccepted) {
      this.showNotification('🔒 Accept Terms of Use to activate keyboard shortcuts.', 'warning', () => {
        window.open(chrome.runtime.getURL('src/pages/consent.html'), '_blank');
      });
      return;
    }
    this.rememberShortcut('Ctrl+Alt');
    this.convert(document.activeElement);
  }

  // ─── SCANNING & CORRECTION FLOWS ──────────────────────────────────

  // The single action. With part of the text selected, the selection is converted
  // as-is; otherwise the whole field is analysed.
  async convert(element) {
    if (!this.isInputElement(element)) return { success: false, message: 'No input field is focused' };
    if (this.isCorrectingNow) return { success: false, message: 'Correction already in progress' };
    this.isCorrectingNow = true;

    try {
      const engine = await this.ensureEngine();
      if (!engine) {
        this.showNotification('❌ Could not load the dictionaries. Please try again.', 'warning');
        return { success: false, message: 'Dictionaries not loaded' };
      }

      const text = this.readText(element).text;
      const selection = this.getSelectionOffsets(element);
      const force = !!selection &&
        text.slice(selection.start, selection.end).trim() !== text.trim();

      const analyze = current => {
        if (!force) return engine.analyze(current);
        const part = engine.analyze(current.slice(selection.start, selection.end), { force: true });
        part.changes = part.changes.map(c => ({ ...c, start: c.start + selection.start, end: c.end + selection.start }));
        return part;
      };

      const preview = analyze(text);
      if (!preview.changes.length && !preview.unsure.length) {
        this.showNotification('✅ No wrong words found! Text looks perfect.', 'success');
        return { success: true, count: 0 };
      }

      await this.playScan(element);
      if (preview.changes.length) await this.epicHighlightWrongWords(element, preview.changes);

      // The user may have typed during the animation: analyse what is there now.
      const current = this.readText(element).text;
      if (force && current !== text) {
        this.removeHighlights(preview.changes);
        this.showNotification('⚠️ Text changed — please select it again.', 'warning');
        return { success: false, message: 'Text changed during correction' };
      }
      const result = current === text ? preview : analyze(current);
      if (result !== preview) this.removeHighlights(preview.changes);

      let count = 0;
      if (result.changes.length) {
        count = await this.applyCorrections(element, current, result.changes);
      }

      // Words left alone because nothing recognised them.
      const unsure = result.unsure.filter((w, i, all) => all.findIndex(o => o.original === w.original) === i);
      const stuckHighlight = unsure.length ? this.createStuckWordHighlights(element, unsure) : null;
      if (stuckHighlight) {
        setTimeout(() => {
          if (this.toastEl) {
            this.toastEl.style.opacity = '0';
            this.toastEl.style.pointerEvents = 'none';
          }
          this.createNotInDictLabel(unsure, stuckHighlight, element, stuckHighlight);
        }, 450);
      }
      this._attachScrollDismiss(result.changes, stuckHighlight);
      return { success: count > 0 || !result.changes.length, count };
    } catch (e) {
      console.warn('⚠️ Convert failed:', e.message);
      this.showNotification('❌ Something went wrong. Please try again.', 'warning');
      return { success: false, message: 'An error occurred' };
    } finally {
      this.isCorrectingNow = false;
    }
  }

  async playScan(element) {
    const progressBar = this.createEpicScanProgressBar();
    const scanLine = this.createEpicScanLine(element);
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    const width = rect.width - (parseInt(style.paddingLeft) || 0) - (parseInt(style.paddingRight) || 0);

    progressBar.style.transition = 'width 0.3s ease-in-out';
    progressBar.style.width = '100%';
    scanLine.style.transition = 'transform 0.3s ease-in-out, opacity 0.3s ease-in-out';
    scanLine.style.opacity = '1';
    scanLine.style.transform = `translateX(${width}px)`;

    await this.delay(320);
    progressBar.remove();
    scanLine.remove();
  }

  removeHighlights(words) {
    words.forEach(w => { if (w.highlightElement) w.highlightElement.remove(); });
  }

  createEpicScanProgressBar() {
    const progressBar = document.createElement('div');
    progressBar.className = 'scan-progress';
    progressBar.style.width = '0%';
    (document.body || document.documentElement).appendChild(progressBar);
    return progressBar;
  }

  createEpicScanLine(element) {
    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    const paddingLeft = parseInt(style.paddingLeft) || 0;
    const paddingTop = parseInt(style.paddingTop) || 0;
    const paddingBottom = parseInt(style.paddingBottom) || 0;

    const scanLine = document.createElement('div');
    scanLine.className = 'scan-line';
    scanLine.style.position = 'fixed';
    scanLine.style.top = (rect.top + paddingTop) + 'px';
    scanLine.style.height = (rect.height - paddingTop - paddingBottom) + 'px';
    scanLine.style.left = (rect.left + paddingLeft) + 'px';
    scanLine.style.width = '2px';
    scanLine.style.opacity = '0';

    (document.body || document.documentElement).appendChild(scanLine);
    return scanLine;
  }

  // EPIC highlighting with perfect positioning
  async epicHighlightWrongWords(element, wrongWords) {
    if (wrongWords.length === 0) return;

    if (wrongWords.length === 1) {
      // Single word: highlight the word, show converted text in toast
      const wordData = wrongWords[0];
      const wordPosition = this.getPreciseWordPosition(element, wordData.start, wordData.end);

      const highlight = document.createElement('div');
      highlight.className = `wrong-word-highlight ${wordData.isArabic ? 'arabic' : 'english'}`;
      highlight.style.left = wordPosition.x + 'px';
      highlight.style.top = wordPosition.y + 'px';
      highlight.style.width = wordPosition.width + 'px';
      highlight.style.height = wordPosition.height + 'px';
      highlight.style.borderRadius = '4px';
      highlight.style.opacity = '0';
      highlight.style.transform = 'scale(0.5)';

      (document.body || document.documentElement).appendChild(highlight);

      wordData.highlightElement = highlight;
      wordData.previewElement = null; // preview is shown via toast

      this.showNotification(`→ ${wordData.converted}`, 'info');
      this.animateSingleHighlight(highlight);

    } else {
      // Multiple words: one unified highlight box + toast listing all conversions
      const unifiedBox = this.createUnifiedHighlightBox(wrongWords, element);
      (document.body || document.documentElement).appendChild(unifiedBox);

      wrongWords.forEach(wordData => {
        wordData.highlightElement = unifiedBox;
        wordData.previewElement = null; // preview is shown via toast
      });

      const converted = wrongWords.map(w => w.converted);
      const MAX = 5;
      const rest = converted.length - MAX;
      // Build full multi-line text: 5 words per line, using → per word
      const fullLines = [];
      for (let i = 0; i < converted.length; i += MAX) {
        fullLines.push(converted.slice(i, i + MAX).map(w => `→ ${w}`).join('  ·  '));
      }
      const fullText = fullLines.join('\n');
      if (rest <= 0) {
        this.showNotification(fullText, 'info');
      } else {
        const previewText = converted.slice(0, MAX).map(w => `→ ${w}`).join('  ·  ')
          + `  ·  \u202A+${rest} more\u202C`;
        this.showNotification(previewText, 'info', () => {
          // Expand in-place: update text only, no reposition, no re-animation
          clearTimeout(this._toastHideTimer);
          this._toastHideTimer = null;
          if (this._toastClickHandler) {
            this.toastEl.removeEventListener('click', this._toastClickHandler);
            this._toastClickHandler = null;
            this.toastEl.style.cursor = '';
          }
          this.toastEl.textContent = fullText;
          this.toastEl.style.pointerEvents = 'none';
          // Auto-hide after 3s
          this._toastHideTimer = setTimeout(() => {
            if (this.toastEl) {
              this.toastEl.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
              this.toastEl.style.opacity = '0';
              this.toastEl.style.transform = 'translateX(-50%) translateY(8px)';
            }
          }, 3000);
        });
      }
      this.animateUnifiedHighlight(unifiedBox);
    }

    await this.delay(240);

    // Wait for highlight animations to settle
    await this.delay(wrongWords.length * 60 + 240);
  }

  // Dismiss all scan highlights + toast + sticky labels on first scroll after a scan
  _attachScrollDismiss(wrongWords, stuckHighlight) {
    // Tear down any previous listeners completely
    this._detachScrollDismiss();

    const dismiss = () => {
      this._detachScrollDismiss();

      const fadeEl = (el) => {
        if (!el || !el.parentNode) return;
        el.style.transition = 'opacity 0.2s ease';
        el.style.opacity = '0';
        setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 220);
      };

      // Fade wrong-word highlight boxes
      const seen = new Set();
      (wrongWords || []).forEach(w => {
        if (w.highlightElement && !seen.has(w.highlightElement)) {
          seen.add(w.highlightElement);
          fadeEl(w.highlightElement);
        }
      });

      // Fade stuck-word orange boxes
      if (stuckHighlight) {
        const boxes = stuckHighlight._allBoxes || [stuckHighlight];
        boxes.forEach(b => fadeEl(b));
      }

      // Fade any floating "not in dict" labels
      document.querySelectorAll('.kld-not-in-dict-label').forEach(l => fadeEl(l));

      // Fade the toast
      if (this.toastEl) {
        if (this._toastHideTimer) { clearTimeout(this._toastHideTimer); this._toastHideTimer = null; }
        if (this._toastClickHandler) {
          this.toastEl.removeEventListener('click', this._toastClickHandler);
          this._toastClickHandler = null;
        }
        this.toastEl.style.transition = 'opacity 0.2s ease';
        this.toastEl.style.opacity = '0';
        this.toastEl.style.pointerEvents = 'none';
      }
    };

    this._scrollDismissHandler = dismiss;

    // Cover every possible scroll source:
    // 1. window — viewport scroll (most common)
    // 2. document — some SPAs scroll document directly
    // 3. wheel — fires even when the page can't scroll (e.g. overflow:hidden body)
    // 4. scrollable ancestor of the focused element
    const opts = { capture: true, passive: true };
    window.addEventListener('scroll', dismiss, opts);
    document.addEventListener('scroll', dismiss, opts);
    window.addEventListener('wheel', dismiss, opts);

    // Walk up from the active element to find any scroll container and listen there too
    this._scrollDismissTargets = [window, document];
    let node = document.activeElement && document.activeElement.parentElement;
    while (node && node !== document.body) {
      const overflow = getComputedStyle(node).overflow + getComputedStyle(node).overflowY;
      if (/auto|scroll/.test(overflow)) {
        node.addEventListener('scroll', dismiss, opts);
        this._scrollDismissTargets.push(node);
        break;
      }
      node = node.parentElement;
    }
  }

  _detachScrollDismiss() {
    if (!this._scrollDismissHandler) return;
    const opts = { capture: true, passive: true };
    const h = this._scrollDismissHandler;
    window.removeEventListener('scroll', h, opts);
    document.removeEventListener('scroll', h, opts);
    window.removeEventListener('wheel', h, opts);
    (this._scrollDismissTargets || []).forEach(t => {
      try { t.removeEventListener('scroll', h, opts); } catch (e) { /**/ }
    });
    this._scrollDismissHandler = null;
    this._scrollDismissTargets = null;
  }

  // Precise word positioning using DOM mirror technique
  // Creates an invisible replica of the element, wraps the target word in a span,
  // and reads the browser's own bounding rect — handles RTL, scroll, kerning, ligatures.
  getPreciseWordPosition(element, start, end) {
    if (!this.isFormField(element)) {
      const range = this.makeRange(this.readText(element), start, end);
      const box = range ? range.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
      return { x: box.left, y: box.top, width: box.width, height: box.height };
    }

    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    const text = element.value;

    const mirror = document.createElement('div');
    const cloneProps = [
      'boxSizing', 'width', 'height',
      'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
      'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
      'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch',
      'fontSize', 'lineHeight', 'fontFamily',
      'textAlign', 'textTransform', 'textIndent', 'textDecoration',
      'letterSpacing', 'wordSpacing',
      'direction', 'unicodeBidi',
      'whiteSpace', 'wordBreak', 'overflowWrap', 'tabSize',
    ];

    mirror.style.position = 'fixed';
    mirror.style.top = rect.top + 'px';
    mirror.style.left = rect.left + 'px';
    mirror.style.visibility = 'hidden';
    mirror.style.pointerEvents = 'none';
    mirror.style.overflow = 'hidden';
    cloneProps.forEach(p => { try { mirror.style[p] = style[p]; } catch (e) { /**/ } });

    const before = document.createTextNode(text.slice(0, start));
    const span = document.createElement('span');
    span.textContent = text.slice(start, end);
    const after = document.createTextNode(text.slice(end));
    mirror.appendChild(before);
    mirror.appendChild(span);
    mirror.appendChild(after);

    (document.body || document.documentElement).appendChild(mirror);
    // Sync scroll so the visible slice of text matches the live element
    mirror.scrollTop = element.scrollTop || 0;
    mirror.scrollLeft = element.scrollLeft || 0;

    const s = span.getBoundingClientRect();
    document.body.removeChild(mirror);

    const lineH = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4;
    return {
      x: s.left,
      y: s.top,
      width: s.width || 0,
      height: s.height || lineH,
    };
  }

  // ─── TEXT REPLACEMENT & UNDO ───────────────────────────────────────
  async applyCorrections(element, before, changes) {
    changes.forEach(c => {
      if (c.highlightElement) c.highlightElement.style.backgroundColor = '#2ed573';
    });

    const applied = await this.replaceInElement(element, changes);
    setTimeout(() => this.removeHighlights(changes), 300);

    const expected = window.KLDEngine.apply(before, changes);
    const after = this.readText(element).text;
    if (!applied || after !== expected) {
      this.showNotification('⚠️ This editor blocked part of the fix. Check the text (Ctrl+Z).', 'warning');
      return 0;
    }

    // Positions of the new words, so undo can put the originals back.
    let shift = 0;
    const inverse = changes.map(c => {
      const start = c.start + shift;
      shift += c.converted.length - c.original.length;
      const original = before.slice(c.start, c.end);
      return { start, end: start + c.converted.length, original: c.converted, converted: original };
    });
    this.undoHistory.push({ element, after, inverse });
    if (this.undoHistory.length > 20) this.undoHistory.shift();

    const count = changes.length;
    this.showNotification(`🎉 Corrected ${count} word${count > 1 ? 's' : ''}!`, 'success');
    this.showEpicUndoButton();
    return count;
  }

  showEpicUndoButton() {
    this.undoButton.style.display = 'block';

    // Epic undo button entrance with pure CSS
    this.undoButton.style.opacity = '0';
    this.undoButton.style.transform = 'scale(0.5) rotate(0deg)';
    this.undoButton.style.transition = 'all 0.8s cubic-bezier(0.68, -0.55, 0.265, 1.55)';

    setTimeout(() => {
      this.undoButton.style.opacity = '1';
      this.undoButton.style.transform = 'scale(1) rotate(360deg)';
    }, 100);

    // Auto-hide with epic animation
    setTimeout(() => {
      this.undoButton.style.transition = 'all 0.6s cubic-bezier(0.55, 0.055, 0.675, 0.19)';
      this.undoButton.style.opacity = '0';
      this.undoButton.style.transform = 'scale(0.5) rotate(-180deg)';
      setTimeout(() => {
        this.undoButton.style.display = 'none';
        this.undoButton.style.transform = 'scale(1) rotate(0deg)';
      }, 600);
    }, 10000);
  }

  delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
  canUndo(element) {
    const last = this.undoHistory[this.undoHistory.length - 1];
    return !!last && last.element === element && this.readText(element).text === last.after;
  }

  async undoLastCorrection() {
    const last = this.undoHistory[this.undoHistory.length - 1];
    if (!last || this.isCorrectingNow) return false;

    if (!document.contains(last.element) || !this.canUndo(last.element)) {
      this.showNotification('⚠️ Text changed since the fix — nothing was overwritten.', 'warning');
      return false;
    }

    this.isCorrectingNow = true;
    try {
      this.undoHistory.pop();
      const ok = await this.replaceInElement(last.element, last.inverse);
      if (ok) this.showNotification('↶ Correction undone', 'info');
      if (!this.undoHistory.length) this.undoButton.style.display = 'none';
      return ok;
    } finally {
      this.isCorrectingNow = false;
    }
  }

  // ─── HIGHLIGHT BOX CREATION ────────────────────────────────────────

  // Create ONE UNIFIED highlight box covering ALL wrong words
  createUnifiedHighlightBox(wrongWords, element) {
    const positions = wrongWords.map(word =>
      this.getPreciseWordPosition(element, word.start, word.end)
    );

    // Calculate unified box dimensions covering ALL words
    const minX = Math.min(...positions.map(p => p.x));
    const maxX = Math.max(...positions.map(p => p.x + p.width));
    const minY = Math.min(...positions.map(p => p.y));
    const maxY = Math.max(...positions.map(p => p.y + p.height));

    const unifiedBox = document.createElement('div');
    unifiedBox.className = 'wrong-word-highlight unified-highlight';
    unifiedBox.style.left = (minX - 8) + 'px'; // Extra padding
    unifiedBox.style.top = (minY - 4) + 'px';
    unifiedBox.style.width = (maxX - minX + 16) + 'px';
    unifiedBox.style.height = (maxY - minY + 8) + 'px';
    unifiedBox.style.borderRadius = '8px';
    unifiedBox.style.opacity = '0';
    unifiedBox.style.transform = 'scale(0.5)';
    unifiedBox.style.background = 'linear-gradient(135deg, rgba(255, 107, 107, 0.2) 0%, rgba(238, 90, 82, 0.2) 100%)';
    unifiedBox.style.border = '2px solid rgba(255, 107, 107, 0.5)';
    unifiedBox.style.boxShadow = '0 4px 20px rgba(255, 107, 107, 0.2)';
    unifiedBox.style.backdropFilter = 'none';
    unifiedBox.style.webkitBackdropFilter = 'none';

    return unifiedBox;
  }

  // ─── ANIMATION HELPERS ────────────────────────────────────────────

  // Animate single word highlight
  animateSingleHighlight(highlight) {
    highlight.style.transition = 'all 0.6s cubic-bezier(0.68, -0.55, 0.265, 1.55)';
    highlight.style.opacity = '1';
    highlight.style.transform = 'scale(1)';
    highlight.classList.add('detected');
  }

  // 🎆 Animate unified highlight with EPIC effects
  animateUnifiedHighlight(unifiedBox) {
    unifiedBox.style.transition = 'all 0.24s cubic-bezier(0.68, -0.55, 0.265, 1.55)';
    unifiedBox.style.opacity = '1';
    unifiedBox.style.transform = 'scale(1)';
    unifiedBox.classList.add('detected');
  }

  // ─── UTILITIES ─────────────────────────────────────────────────────
  isInputElement(element) {
    if (!element || !element.tagName) return false;
    const tag = element.tagName.toLowerCase();
    if (tag === 'textarea') return !element.readOnly && !element.disabled;
    if (tag === 'input') {
      return ['text', 'search', 'email', 'tel', 'url'].includes(element.type) &&
        !element.readOnly && !element.disabled;
    }
    return element.isContentEditable === true;
  }

  isFormField(element) {
    return element.tagName === 'INPUT' || element.tagName === 'TEXTAREA';
  }

  // Plain text of a field. For rich editors, line breaks and blocks become "\n"
  // and `parts` remembers which text node holds which characters.
  readText(element) {
    if (this.isFormField(element)) return { text: element.value, parts: [] };

    let text = '';
    const parts = [];
    const newline = () => { if (text && !text.endsWith('\n')) text += '\n'; };
    const walk = node => {
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push({ node, start: text.length, end: text.length + node.data.length });
        text += node.data;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.tagName === 'BR') { text += '\n'; return; }
      if (node !== element && node.contentEditable === 'false') { text += ' '; return; }
      const block = node !== element && /^(block|list-item|table|flex|grid)/.test(getComputedStyle(node).display);
      if (block) newline();
      node.childNodes.forEach(walk);
      if (block) newline();
    };
    walk(element);
    return { text, parts };
  }

  makeRange(model, start, end) {
    const first = model.parts.find(p => start >= p.start && start < p.end);
    const last = model.parts.find(p => end > p.start && end <= p.end);
    if (!first || !last) return null;
    const range = document.createRange();
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);
    return range;
  }

  getSelectionOffsets(element) {
    if (this.isFormField(element)) {
      const { selectionStart: start, selectionEnd: end } = element; // null for type=email
      return start !== null && end > start ? { start, end } : null;
    }
    const selection = window.getSelection();
    if (!selection.rangeCount || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    let start = null;
    let end = null;
    for (const part of this.readText(element).parts) {
      if (!range.intersectsNode(part.node)) continue;
      const from = part.node === range.startContainer ? range.startOffset : 0;
      const to = part.node === range.endContainer ? range.endOffset : part.node.data.length;
      if (to <= from) continue;
      if (start === null) start = part.start + from;
      end = part.start + to;
    }
    return start === null ? null : { start, end };
  }

  // Replaces only the changed words. Uses insertText so that React-style fields
  // notice the edit, rich formatting survives and native undo keeps working.
  async replaceInElement(element, changes) {
    element.focus();

    if (this.isFormField(element)) {
      const value = element.value;
      const from = changes[0].start;
      const to = changes[changes.length - 1].end;
      const expected = window.KLDEngine.apply(value, changes);
      const middle = expected.slice(from, expected.length - (value.length - to));
      const caret = element.selectionEnd;

      if (element.selectionStart !== null) {
        element.setSelectionRange(from, to);
        document.execCommand('insertText', false, middle);
      }
      if (element.value !== expected) {
        // type=email has no selection API; go through the native setter.
        const proto = element.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, expected);
        element.dispatchEvent(new Event('input', { bubbles: true }));
      }
      if (caret !== null) {
        const next = caret >= to ? caret + expected.length - value.length : Math.min(caret, expected.length);
        element.setSelectionRange(next, next);
      }
      return element.value === expected;
    }

    // Last word first, so earlier positions stay valid.
    for (let i = changes.length - 1; i >= 0; i--) {
      const change = changes[i];
      const range = this.makeRange(this.readText(element), change.start, change.end);
      if (!range) return false;
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      await this.delay(0); // lets editors that mirror the selection catch up
      if (!document.execCommand('insertText', false, change.converted)) {
        range.deleteContents();
        range.insertNode(document.createTextNode(change.converted));
        element.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    window.getSelection().collapseToEnd();
    return true;
  }
}

// Start the EPIC extension
new ModernLayoutDetector();