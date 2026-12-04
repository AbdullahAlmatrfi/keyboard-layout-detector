// Keyboard tables for the Windows "Arabic (101)" layout <-> US English.
// "fa" is historical (Farsi); the tables describe the Arabic keyboard.
// Note: the macOS Arabic layout places some keys differently and is not covered.
(function (root) {
  // key -> what the same physical key types on the Arabic layout
  const UNSHIFTED = {
    '`': 'ذ', q: 'ض', w: 'ص', e: 'ث', r: 'ق', t: 'ف', y: 'غ', u: 'ع', i: 'ه', o: 'خ', p: 'ح',
    '[': 'ج', ']': 'د', a: 'ش', s: 'س', d: 'ي', f: 'ب', g: 'ل', h: 'ا', j: 'ت', k: 'ن', l: 'م',
    ';': 'ك', "'": 'ط', z: 'ئ', x: 'ء', c: 'ؤ', v: 'ر', b: 'لا', n: 'ى', m: 'ة', ',': 'و',
    '.': 'ز', '/': 'ظ'
  };

  const SHIFTED = {
    '~': 'ّ', Q: 'َ', W: 'ً', E: 'ُ', R: 'ٌ', T: 'لإ', Y: 'إ', U: '‘',
    I: '÷', O: '×', P: '؛', '{': '<', '}': '>', A: 'ِ', S: 'ٍ', D: ']', F: '[',
    G: 'لأ', H: 'أ', J: 'ـ', K: '،', L: '/', Z: '~', X: 'ْ', C: '}', V: '{', B: 'لآ',
    N: 'آ', M: '’', '<': ',', '>': '.', '?': '؟'
  };

  const toArabicMap = Object.assign({}, UNSHIFTED, SHIFTED);

  // Arabic-side single characters that can safely be mapped back to a key.
  const toKeyMap = {};
  for (const [key, ar] of Object.entries(toArabicMap)) {
    if (ar.length === 1) toKeyMap[ar] = key;
  }
  // These also appear in ordinary text, so they are left alone by default.
  const AMBIGUOUS = [',', '.', '<', '>'];
  // These come from Shift+D/F/C/V/Z/L (a capital letter) or are real brackets.
  const BRACKETS = ['[', ']', '{', '}', '~', '/'];
  AMBIGUOUS.forEach(c => delete toKeyMap[c]);

  const LIGATURES = [['لأ', 'G', 'gH'], ['لإ', 'T', 'gY'], ['لآ', 'B', 'gN'], ['لا', 'b', 'gh']];

  // English keys -> Arabic text. `lower` ignores Shift (auto-capitalised input).
  function fromEn(text, lower) {
    let out = '';
    for (const ch of text) {
      const k = lower ? ch.toLowerCase() : ch;
      const mapped = toArabicMap[k] !== undefined ? toArabicMap[k] : toArabicMap[k.toLowerCase()];
      out += mapped !== undefined ? mapped : ch;
    }
    return out;
  }

  // Arabic text -> English keys.
  // splitLamAlef: treat "لا" as the two keys g+h instead of the single key b.
  // keepBrackets: leave [ ] { } ~ / as they are.
  function toEn(text, { splitLamAlef = false, keepBrackets = false } = {}) {
    let out = '';
    for (let i = 0; i < text.length;) {
      const lig = LIGATURES.find(l => text.startsWith(l[0], i));
      if (lig) {
        out += splitLamAlef ? lig[2] : lig[1];
        i += lig[0].length;
        continue;
      }
      const ch = text[i++];
      if (keepBrackets && BRACKETS.includes(ch)) out += ch;
      else out += toKeyMap[ch] !== undefined ? toKeyMap[ch] : ch;
    }
    return out;
  }

  const api = { fromEn, toEn };
  root.faLayout = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
