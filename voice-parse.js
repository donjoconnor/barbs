// Turn a spoken phrase into a command. Pure; tested in tests/test_voice.mjs.
const FACE = { one: 1, won: 1, wan: 1, '1': 1, two: 2, too: 2, '2': 2, three: 3, tree: 3, '3': 3,
  four: 4, for: 4, fore: 4, '4': 4, five: 5, fife: 5, '5': 5, six: 6, sex: 6, sics: 6, '6': 6 };
const PLURAL = { ones: 1, once: 1, wands: 1, twos: 2, twos_: 2, toos: 2, tos: 2, threes: 3, fours: 4, fores: 4,
  fives: 5, sixes: 6, sixs: 6, '1s': 1, '2s': 2, '3s': 3, '4s': 4, '5s': 5, '6s': 6 };
const COUNT = { one: 1, a: 1, an: 1, single: 1, two: 2, both: 2, pair: 2, three: 3, four: 4, five: 5, '2': 2, '3': 3, '4': 4, '5': 5 };

function norm(s) {
  return ' ' + s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
}
const has = (t, re) => re.test(t);

// Parse a spec of dice ("one and a five", "two ones", "the ones", "the triple") against a roll.
export function parseKeepSpec(words, roll) {
  const t = norm(words);
  if (has(t, / (all|everything|them all|every one|all of them|all scoring|all dice) /)) return 'all';
  const out = [];
  const take = (face, n) => { for (let i = 0; i < n; i++) out.push(face); };
  const avail = f => (roll || []).filter(x => x === f).length;
  if (has(t, / (triple|three of a kind|four of a kind|five of a kind|the kind|trips) /) && roll) {
    for (let f = 1; f <= 6; f++) { const k = avail(f); if (k >= 3) take(f, k); }
  }
  const w = t.trim().split(' ');
  for (let i = 0; i < w.length; i++) {
    const a = w[i], b = w[i + 1];
    if (a in PLURAL) { // "the ones" (all of them) unless a count came just before (handled below)
      const prev = w[i - 1];
      if (!(prev in COUNT && i > 0 && w[i - 2] !== 'the')) take(PLURAL[a], Math.max(1, avail(PLURAL[a]) || 1));
      continue;
    }
    if (a in COUNT && b in PLURAL) { take(PLURAL[b], COUNT[a]); i++; continue; }
    if ((a === 'a' || a === 'an' || a === 'single') && b in FACE) { take(FACE[b], 1); i++; continue; }
    if (a in FACE && !(a === 'for' || a === 'too' || a === 'won')) take(FACE[a], 1);
    else if (a in FACE && (a === 'for' || a === 'too' || a === 'won') && i > 0 && (w[i-1] === 'a' || w[i-1] === 'and' || w[i-1] === 'keep')) take(FACE[a], 1);
  }
  return out.length ? out.sort() : null;
}

// Pull a bare list of faces ("one one five three six").
export function parseFaces(words) {
  const w = norm(words).trim().split(' '); const out = [];
  for (const a of w) {
    if (/^[1-6]+$/.test(a) && a.length > 1) { for (const c of a) out.push(+c); continue; }
    if (a in FACE) out.push(FACE[a]);
  }
  return out;
}

// ctx: {state, roll, dice}. Returns {cmd, ...} or null.
export function parseCommand(phrase, ctx = {}) {
  const t = norm(phrase);
  if (has(t, / (undo|go back|take that back|take it back|back up) /)) return { cmd: 'undo' };
  if (has(t, / (whats the score|what is the score|score please|the score|scores|repeat|say again|say that again) /)) return { cmd: 'repeat' };
  if (has(t, / (new game|start over|restart game) /)) return { cmd: 'newgame' };
  // Corrections: "that's a five not a six", "five not six", "change the six to a five", "the six is a five"
  let m = t.match(/ (?:thats |its |it is |that is )?(?:an? )?(\w+) (?:not|instead of) (?:an? )?(\w+) /);
  if (m && m[1] in FACE && m[2] in FACE) return { cmd: 'fix', from: FACE[m[2]], to: FACE[m[1]] };
  m = t.match(/ (?:change|make) (?:the |that |a )?(\w+) (?:to|into|a) (?:an? )?(\w+) /);
  if (m && m[1] in FACE && m[2] in FACE) return { cmd: 'fix', from: FACE[m[1]], to: FACE[m[2]] };
  m = t.match(/ (?:the |that )(\w+) is (?:an? |really an? )?(\w+) /);
  if (m && m[1] in FACE && m[2] in FACE) return { cmd: 'fix', from: FACE[m[1]], to: FACE[m[2]] };
  if (has(t, /^ (yes|yeah|yep|yup|correct|right|confirm|confirmed|ok|okay|sure|do it|thats right|good|yes sir|affirmative) /) ||
      has(t, / (yes|yeah|yep|correct|confirm) $/)) return { cmd: 'yes' };
  if (has(t, /^ (no|nope|nah|wrong|cancel|negative|not right|thats wrong) /)) return { cmd: 'no' };
  // Full roll by voice: "roll one one five three six", "dice are ...", or a bare list of the right length
  m = t.match(/ (?:roll(?:ed)?|dice|the dice are|dice are|i rolled|read) (.*)$/);
  if (m) { const f = parseFaces(m[1]); if (f.length && (!ctx.dice || f.length === ctx.dice)) return { cmd: 'setroll', faces: f }; }
  if (has(t, / bank /)) {
    const after = t.split(' bank ')[1] || '';
    const spec = after.trim() ? parseKeepSpec(after.replace(/^(it|that|them|those)\b/, ''), ctx.roll) : null;
    return { cmd: 'bank', keep: spec };
  }
  if (has(t, / (keep|keeping|take|hold|save) /)) {
    const after = t.split(/ (?:keep|keeping|take|hold|save) /)[1] || '';
    const spec = parseKeepSpec(after, ctx.roll);
    return spec ? { cmd: 'keep', keep: spec } : { cmd: 'keep', keep: null };
  }
  if (ctx.dice) { const f = parseFaces(t); if (f.length === ctx.dice) return { cmd: 'setroll', faces: f }; }
  return null;
}
