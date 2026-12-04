// Detection engine: decides which words were typed with the wrong keyboard layout.
// Pure logic (no DOM) so it can be tested with Node.
//
// 1. Each word gets its own evidence: dictionary hit as typed / after conversion.
// 2. Words without clear evidence (names, slang, missing words) follow the
//    sentence around them, so a wrongly typed sentence is converted as a whole.
// 3. A three-letter model built from the dictionaries is the tie breaker.
// The user's own words (kept only on this device) override the dictionaries.
(function (root) {
  const layout = typeof module !== 'undefined' ? require('./fa-layout.js') : root.faLayout;

  // The English dictionary holds ~500 junk two-letter entries ("hg", "lh", "td"),
  // so two-letter words are checked against this list instead.
  const EN_TWO = new Set(('am an as at be by do go he hi if in is it me my no of ok on or so to up us we ' +
    'ad ip tv pc qa ui ux js pm ya').split(' '));
  const EN_EXTRA = new Set(('lol thx pls btw omg idk imo github gmail whatsapp youtube google api url app ' +
    'json html css js supabase react node login logout username emoji wifi online offline').split(' '));
  // Everyday Arabic / Gulf words missing from the dictionary.
  const AR_EXTRA = new Set(('ابغى ابغا ابي أبي وش ايش إيش ليش وين الحين دحين اخلص أخلص خلاص وشلونك شلونك ' +
    'عساك حقك حقي مره مرة اشوف أشوف اشوفك أشوفك بكلمك ادري أدري اسوي أسوي زين يعطيك').split(' '));

  const AR_LETTER = /[ء-ٰٟ-ۓ]/;
  const AR_ANY = /[ء-ٰٟ-ۓ،؛؟]/;
  const LATIN = /[A-Za-z]/;
  const EDGE_EN = /^[.,!?;:'"()\[\]{}<>«»“”‘’\-–—_*…]+|[.,!?;:'"()\[\]{}<>«»“”‘’\-–—_*…]+$/g;
  const EDGE_AR = /^[.,!?;:'"()،؛؟«»“”\-–—_*…]+|[.,!?;:'"()،؛؟«»“”\-–—_*…]+$/g;

  const coreEn = w => w.replace(EDGE_EN, '');
  const coreAr = w => w.replace(EDGE_AR, '');
  const stripMarks = w => w.replace(/[ً-ٰٟـ]/g, '');
  const normAr = w => stripMarks(w).replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

  // Several Arabic letters sit on punctuation keys. A Latin word that carries one
  // of these where English would not ("'taj", ",a", "]ui") is probably not English.
  const oddEdge = w => !/^(['`].*['`]|\[.*\]|\{.*\})$/.test(w) && !/^'(til|em|cause|bout|round)\b/i.test(w) &&
    /^[,;'`\[\]{}~](?=[A-Za-z])|[A-Za-z][`\[{~]$/.test(w);

  function isProtected(token) {
    return /^(https?:\/\/|ftp:\/\/|www\.)/i.test(token) ||      // URL
      /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/.test(token) ||          // email
      /^[\w-]+(\.[\w-]+)*\.(com|net|org|sa|io|dev|gov|edu)(\/\S*)?$/i.test(token) ||
      /^([A-Za-z]:\\|\.{1,2}\/|\/[\w.-]+\/)/.test(token) ||     // file path
      /^[@#][\wء-ي]{2,}$/.test(token) ||              // mention, hashtag
      /\d/.test(token) && !LATIN.test(token) && !AR_LETTER.test(token); // numbers
  }

  function trainTrigrams(words, alphabet) {
    const counts = new Map();
    const totals = new Map();
    for (const word of words) {
      if (!alphabet.test(word)) continue;
      const w = `^^${word}$`;
      for (let i = 0; i < w.length - 2; i++) {
        const g = w.slice(i, i + 3);
        counts.set(g, (counts.get(g) || 0) + 1);
        totals.set(g.slice(0, 2), (totals.get(g.slice(0, 2)) || 0) + 1);
      }
    }
    // Average log probability per letter triple; higher means more word-like.
    return word => {
      const w = `^^${word}$`;
      let sum = 0;
      for (let i = 0; i < w.length - 2; i++) {
        const g = w.slice(i, i + 3);
        sum += Math.log(((counts.get(g) || 0) + 0.05) / ((totals.get(g.slice(0, 2)) || 0) + 2));
      }
      return sum / (w.length - 2);
    };
  }

  // Normalised form of a word that may be stored in the personal list, or null.
  function wordKey(word) {
    const raw = String(word).trim();
    const w = AR_LETTER.test(raw) ? stripMarks(coreAr(raw)) : coreEn(raw).toLowerCase().replace(/’/g, "'");
    return /^([\u0621-\u064A\u066E-\u06D3]{2,30}|[a-z]{1,29}('?[a-z]+))$/.test(w) ? w : null;
  }

  function create(enWords, arWords, personal = []) {
    let mine = new Set();
    const setPersonal = words => { mine = new Set((words || []).map(wordKey).filter(Boolean)); };
    const isMine = core => mine.has(wordKey(core));
    setPersonal(personal);
    const dictEn = new Set(enWords);
    const dictAr = new Set(arWords);
    const dictArNorm = new Set(arWords.map(normAr));
    const scoreEn = trainTrigrams(enWords, /^[a-z]+$/);
    const scoreAr = trainTrigrams(arWords.map(normAr), /^[ء-ي]+$/);

    function knownEn(word) {
      const w = word.toLowerCase().replace(/’/g, "'");
      if (!/^[a-z]+('[a-z]+)?$/.test(w)) return false;
      if (w.length === 1) return w === 'a' || w === 'i';
      if (w.length === 2) return EN_TWO.has(w);
      if (dictEn.has(w) || EN_EXTRA.has(w)) return true;
      if (w === "can't" || w === "won't") return true;
      const m = w.match(/^([a-z]+?)(n't|'s|'re|'ve|'ll|'m|'d)$/);
      return !!m && (m[1].length < 3 ? /^(i|he|we|do|is|it|me|am)$/.test(m[1]) : dictEn.has(m[1]));
    }

    const hasAr = w => dictAr.has(w) || AR_EXTRA.has(w);

    // loose: also accept common prefixes/suffixes and hamza spelling variants.
    function knownAr(word, loose = true) {
      const w = stripMarks(word);
      if (!w) return false;
      if (w.length === 1) return w === 'و';
      if (hasAr(w)) return true;
      if (!loose || w.length < 3) return false;
      if (dictArNorm.has(normAr(w))) return true;
      const prefix = w.match(/^(وال|بال|فال|كال|لل|ال|و|ف|ب|ل)(.{3,})$/);
      if (prefix && (hasAr(prefix[2]) || hasAr('ال' + prefix[2]))) return true;
      const suffix = w.match(/^(.{3,}?)(كم|هم|ها|نا|ني|ين|ون|ات|ك|ه|ي)$/);
      return !!suffix && hasAr(suffix[1]);
    }

    // Arabic-script token -> best English reading.
    function toEnglish(token) {
      const variants = [
        layout.toEn(token),
        layout.toEn(token, { splitLamAlef: true }),
        layout.toEn(token, { keepBrackets: true }),
        layout.toEn(token, { keepBrackets: true, splitLamAlef: true })
      ];
      return variants.find(v => isMine(coreEn(v))) || variants.find(v => knownEn(coreEn(v))) ||
        (/^[\[\]{}~\/]/.test(token) && AR_LETTER.test(token[1] || '') ? variants[0] : variants[2]);
    }

    // Latin-script token -> best Arabic reading.
    function toArabic(token) {
      const exact = layout.fromEn(token);
      const lower = layout.fromEn(token, true);
      if (isMine(coreAr(exact))) return exact;
      if (isMine(coreAr(lower))) return lower;
      if (knownAr(coreAr(exact), false)) return exact;
      if (knownAr(coreAr(lower), false)) return lower;
      if (knownAr(coreAr(exact))) return exact;
      // A leading Shift that only produces a vowel mark is auto-capitalisation.
      return /[ً-ْ]/.test(exact) ? lower : exact;
    }

    function describe(token, start) {
      const t = { token, start, end: start + token.length, script: 'other', kind: 'skip', converted: token, delta: 0 };
      if (isProtected(token)) return t;
      const ar = AR_ANY.test(token) || /[÷×‘’]/.test(token) && !LATIN.test(token);
      const la = LATIN.test(token);
      if (ar && la) return t;
      if (!ar && !la) {
        // "," is the Arabic word "و"; everything else without letters is left alone.
        if (token === ',') return Object.assign(t, { script: 'la', kind: 'follow', converted: 'و' });
        return t;
      }
      t.script = ar ? 'ar' : 'la';
      t.converted = ar ? toEnglish(token) : toArabic(token);
      if (t.converted === token) return t;

      const asCore = ar ? coreAr(token) : coreEn(token);
      const newCore = ar ? coreEn(t.converted) : coreAr(t.converted);
      let asKnown = ar ? knownAr(asCore) : knownEn(asCore);
      let newKnown = ar ? knownEn(newCore) : knownAr(newCore);
      const letters = [...token].length;

      const arCore = normAr(ar ? asCore : newCore);
      const enCore = (ar ? newCore : asCore).toLowerCase().replace(/[^a-z]/g, '');
      if (arCore && enCore) t.delta = (ar ? scoreEn(enCore) - scoreAr(arCore) : scoreAr(arCore) - scoreEn(enCore));
      // Punctuation keys inside a Latin "word" (hg[hlum) are Arabic letters.
      const innerKeys = !ar && /[A-Za-z][\[\];`'][A-Za-z\[\];`']/.test(token) && !knownEn(asCore);
      if (innerKeys) t.delta += 2;
      // delta > 0 favours the converted reading.
      if (ar && oddEdge(t.converted)) {
        newKnown = false;
        t.delta -= 2;
      }
      if (!ar && oddEdge(token)) {
        asKnown = false;
        t.delta += 2;
      }

      if (letters === 1 || newCore.length === 0) t.kind = 'follow';
      else if (asKnown && newKnown) t.kind = 'ambiguous';
      else if (asKnown) t.kind = 'keep';
      else if (newKnown) t.kind = 'convert';
      else t.kind = 'unknown';
      t.acronym = !ar && /^[A-Z]{2,}$/.test(asCore);
      // Single letters such as "I" or "و" are not evidence either way.
      if (asCore.length === 1 && (t.kind === 'keep' || t.kind === 'convert')) t.kind = 'ambiguous';

      const asMine = isMine(asCore);
      const newMine = isMine(newCore);
      if (asMine) {
        t.kind = newMine ? 'ambiguous' : 'keep';
      } else if (newMine) {
        // Taught by the user. If what was typed is also a real word, or is a
        // single key, the sentence around it still has the last say.
        if (asKnown || letters === 1 || asCore.length === 1) {
          t.preferNew = true;
          if (t.kind !== 'follow') t.kind = 'ambiguous';
        } else {
          t.kind = 'convert';
        }
      }
      return t;
    }

    // Decide the words of one run (same script, same line).
    function decideRun(run) {
      const strong = run.filter(t => t.kind === 'convert' || t.kind === 'keep');
      const nConvert = strong.filter(t => t.kind === 'convert').length;
      const nKeep = strong.length - nConvert;
      const unknown = run.filter(t => t.kind === 'unknown');
      const meanDelta = unknown.length ? unknown.reduce((s, t) => s + t.delta, 0) / unknown.length : 0;

      run.forEach((t, i) => {
        if (t.kind === 'convert') { t.flip = true; return; }
        if (t.kind === 'keep') { t.flip = false; return; }

        const isStrong = x => x.kind === 'convert' || x.kind === 'keep';
        let left, right;
        for (let j = i - 1; j >= 0 && !left; j--) if (isStrong(run[j])) left = run[j].kind;
        for (let j = i + 1; j < run.length && !right; j++) if (isStrong(run[j])) right = run[j].kind;

        let context = null; // 'convert' | 'keep' | null
        if (left && right) context = left === right ? left : null;
        else context = left || right || null;
        if (!context && nConvert !== nKeep) context = nConvert > nKeep ? 'convert' : 'keep';

        if (context === 'convert') {
          t.flip = !t.acronym && (t.kind !== 'unknown' || t.delta > -1.2);
        } else if (context === 'keep') {
          t.flip = t.kind === 'unknown' && !t.acronym && t.delta > 2.2;
        } else {
          t.flip = !!t.preferNew || t.kind === 'unknown' && !t.acronym && meanDelta > 0.8 && t.delta > 0;
        }
      });
    }

    // text -> { changes: [{start,end,original,converted}], unsure: [...] }
    // force: convert every word, no detection (used for a user selection).
    function analyze(text, { force = false } = {}) {
      const tokens = [];
      const re = /\S+/g;
      let line = 0;
      let last = 0;
      let m;
      while ((m = re.exec(text))) {
        if (text.slice(last, m.index).includes('\n')) line++;
        last = re.lastIndex;
        const t = describe(m[0], m.index);
        t.line = line;
        tokens.push(t);
      }

      if (force) {
        tokens.forEach(t => { t.flip = t.script !== 'other' && t.converted !== t.token; });
      } else {
        let run = [];
        const flush = () => { if (run.length) decideRun(run); run = []; };
        for (const t of tokens) {
          if (t.script === 'other') continue;
          if (run.length && (run[0].script !== t.script || run[0].line !== t.line)) flush();
          run.push(t);
        }
        flush();
      }

      const pick = t => ({
        start: t.start, end: t.end, original: t.token, converted: t.converted, isArabic: t.script === 'ar'
      });
      return {
        changes: tokens.filter(t => t.flip).map(pick),
        unsure: force ? [] : tokens.filter(t => !t.flip && t.kind === 'unknown' && t.delta > 0.8).map(pick)
      };
    }

    const isKnown = word => /[\u0621-\u064A]/.test(word) ? knownAr(coreAr(word)) : knownEn(coreEn(word));

    return { analyze, setPersonal, isKnown };
  }

  function apply(text, changes) {
    for (let i = changes.length - 1; i >= 0; i--) {
      const c = changes[i];
      text = text.slice(0, c.start) + c.converted + text.slice(c.end);
    }
    return text;
  }

  const api = { create, apply, wordKey };
  root.KLDEngine = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
