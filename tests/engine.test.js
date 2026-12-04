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
