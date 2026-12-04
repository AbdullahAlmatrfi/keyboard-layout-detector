// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const E = require('../src/content/engine.js');

const engine = E.create(require('../data/dict-en.json'), require('../data/dict-ar.json'));
const fix = (text, options) => E.apply(text, engine.analyze(text, options).changes);

const cases = [
  // [typed, expected]
  ['hgsbl ugd;l ,vplm hggi', 'السلام عليكم ورحمة الله'],
  ['Hkh Hvd] Hk H`if Ygn hgfdj', 'أنا أريد أن أذهب إلى البيت'],
  ['a;vh g;K lh rwvj', 'شكرا لك، ما قصرت'],
  ['hk ahx hggi f;vm kjrhfg td hg[hlum', 'ان شاء الله بكرة نتقابل في الجامعة'],
  ['اثممخ اخص شقث غخع فخيشغ', 'hello how are you today'],
  ['؛مثشسث سثىي ةث فاث بهمث', 'Please send me the file'],
  ['÷ صشىف فخ لخ اخةث', 'I want to go home'],
  ['لإاشىن غخعو سثث غخع فخةخققخصز', 'Thank you, see you tomorrow.'],
  ['hello how are you\nhgsbl ugd;l', 'hello how are you\nالسلام عليكم']
];

const untouched = [
  'plan B and option C',
  'const x = 5',
  'شكرا لك، ما قصرت.',
  'Thank you, see you tomorrow.',
  'عندي meeting الساعة 3',
  'I use GitHub, Vercel and Kubernetes daily',
  'رابط المشروع https://github.com/x/y وايميلي a@b.com'
];

test('converts text typed in the wrong layout', () => {
  for (const [typed, expected] of cases) assert.strictEqual(fix(typed), expected, typed);
});

test('leaves correct text alone', () => {
  for (const text of untouched) assert.strictEqual(fix(text), text);
});

test('force mode converts everything given to it', () => {
  assert.strictEqual(fix('b', { force: true }), 'لا');
  assert.strictEqual(fix('hello', { force: true }), 'اثممخ');
});

test('personal words override the dictionaries', () => {
  const own = E.create(require('../data/dict-en.json'), require('../data/dict-ar.json'));
  const run = text => E.apply(text, own.analyze(text).changes);

  assert.strictEqual(run('b'), 'b');
  own.setPersonal(['لا']);
  assert.strictEqual(run('b'), 'لا');
  assert.strictEqual(run('plan b and option c'), 'plan b and option c');

  own.setPersonal(['اشي']);
  assert.strictEqual(run('he had a car'), 'he had a car');

  const gibberish = 'hgsbl';
  own.setPersonal([gibberish]);
  assert.strictEqual(run(gibberish), gibberish);
  own.setPersonal([]);
  assert.strictEqual(run(gibberish), 'السلام');
});

test('only plain words can be stored', () => {
  assert.strictEqual(E.wordKey('Kubectl,'), 'kubectl');
  assert.strictEqual(E.wordKey('يَمديك؟'), 'يمديك');
  for (const bad of ['a@b.com', 'pass123', 'two words', 'x', '', 'hg[hlum']) {
    assert.strictEqual(E.wordKey(bad), null, bad);
  }
});

test('Arabic letters on punctuation keys are not mistaken for English', () => {
  const { create, apply } = require('../src/content/engine.js');
  const engine = create(require('../data/dict-en.json'), require('../data/dict-ar.json'));
  const fix = text => apply(text, engine.analyze(text).changes);
  assert.strictEqual(fix('طفشت مرة'), 'طفشت مرة');           // was damaged into 'taj
  assert.strictEqual(fix("'taj lvm"), 'طفشت مرة');
  assert.strictEqual(fix(']ui'), 'دعه');
  for (const kept of ["'til tomorrow", "'hello world' she said", '[note] see below', "the students' work"]) {
    assert.strictEqual(fix(kept), kept);
  }
});
