// Barbs scoring engine. Pure functions, no strategy advice anywhere.
// Rules (Donald, adopted Nov 29 2026): single 1 = 100, single 5 = 50;
// three of a kind = face x 100 (three 1s = 1000); four = 2x three; five = 2x four;
// straight 1-5 or 2-6 (all five dice) = 500; all rolled dice scoring = hot dice (roll 5);
// 600 in one turn to get on the board; game ends at exactly 10,000 (over = bust).
export const TARGET = 10000;
export const ON_BOARD = 600;

function counts(faces) { const c = [0,0,0,0,0,0,0]; for (const f of faces) c[f]++; return c; }

export function kindValue(face, k) {
  if (k < 3) return 0;
  const base = face === 1 ? 1000 : face * 100;
  return base * 2 ** (k - 3);
}

export function isStraight(faces) {
  if (faces.length !== 5) return false;
  const s = [...faces].sort().join('');
  return s === '12345' || s === '23456';
}

// Best score using ALL of these dice, or null if some die can't score.
export function scoreSet(faces) {
  if (!faces.length) return null;
  if (isStraight(faces)) return 500;
  const c = counts(faces); let pts = 0;
  for (let f = 1; f <= 6; f++) {
    const k = c[f]; if (!k) continue;
    if (k >= 3) pts += kindValue(f, k);
    else if (f === 1) pts += 100 * k;
    else if (f === 5) pts += 50 * k;
    else return null;
  }
  return pts;
}

// Points from the roll if you keep every scoring die, and how many dice that uses.
export function maxScore(faces) {
  if (isStraight(faces)) return { pts: 500, used: 5 };
  const c = counts(faces); let pts = 0, used = 0;
  for (let f = 1; f <= 6; f++) {
    const k = c[f];
    if (k >= 3) { pts += kindValue(f, k); used += k; }
    else if (f === 1) { pts += 100 * k; used += k; }
    else if (f === 5) { pts += 50 * k; used += k; }
  }
  return { pts, used };
}

// The scoring dice of a roll (the dice "keep all" means).
export function scoringDice(faces) {
  if (isStraight(faces)) return [...faces];
  const c = counts(faces); const out = [];
  for (let f = 1; f <= 6; f++) if (c[f] >= 3 || f === 1 || f === 5) for (let i = 0; i < c[f]; i++) out.push(f);
  return out;
}

// Is `keep` (multiset of faces) a sub-multiset of `roll`?
export function isSubset(keep, roll) {
  const a = counts(keep), b = counts(roll);
  for (let f = 1; f <= 6; f++) if (a[f] > b[f]) return false;
  return true;
}

// Every distinct legal keep (sub-multiset whose dice all score): [{faces, pts}]
export function legalKeeps(roll) {
  const c = counts(roll); const out = []; const seen = new Set();
  const rec = (f, acc) => {
    if (f > 6) {
      if (!acc.length) return;
      const key = acc.join('');
      if (seen.has(key)) return; seen.add(key);
      const pts = (acc.length === 5 && isStraight(acc)) ? 500 : scoreSet(acc);
      if (pts !== null) out.push({ faces: [...acc], pts });
      return;
    }
    for (let k = 0; k <= c[f]; k++) rec(f + 1, acc.concat(Array(k).fill(f)));
  };
  rec(1, []);
  return out;
}

// State helpers. A game: {players:[{name,score,on}], cur, turn:{pts,dice,roll|null}, winner|null, log:[]}
export function newGame(names) {
  return { players: names.map(n => ({ name: n, score: 0, on: false })), cur: 0,
           turn: { pts: 0, dice: 5, roll: null }, winner: null, log: [] };
}

const clone = g => JSON.parse(JSON.stringify(g));

function nextPlayer(g, msg) {
  g.log.push(msg);
  g.cur = (g.cur + 1) % g.players.length;
  g.turn = { pts: 0, dice: 5, roll: null };
  return g;
}

function need(g) { return TARGET - g.players[g.cur].score; }

// Record a roll. Returns {game, event} where event is 'bust' | 'scoring'.
export function applyRoll(g0, roll) {
  const g = clone(g0); const p = g.players[g.cur];
  if (g.winner !== null) throw new Error('Game is over');
  if (roll.length !== g.turn.dice) throw new Error(`Expected ${g.turn.dice} dice, got ${roll.length}`);
  if (roll.some(f => !(f >= 1 && f <= 6))) throw new Error('Faces must be 1-6');
  const fits = legalKeeps(roll).filter(k => !p.on || g.turn.pts + k.pts <= need(g));
  if (!fits.length) {
    const why = maxScore(roll).pts === 0 ? 'no scoring dice' : 'every keep goes over 10,000';
    return { game: nextPlayer(g, `${p.name} rolled ${roll.join('-')}: bust (${why}), lost ${g.turn.pts}`), event: 'bust', why };
  }
  g.turn.roll = [...roll];
  return { game: g, event: 'scoring' };
}

// Keep dice from the current roll. keep = faces array, or 'all' for every scoring die.
// Returns {game, event:'kept'|'win', pts, hot}
export function applyKeep(g0, keep) {
  const g = clone(g0); const p = g.players[g.cur]; const roll = g.turn.roll;
  if (!roll) throw new Error('Roll the dice first');
  if (keep === 'all') keep = scoringDice(roll);
  if (!keep.length) throw new Error('Keep at least one scoring die');
  if (!isSubset(keep, roll)) throw new Error(`${keep.join('-')} is not in the roll ${roll.join('-')}`);
  const pts = (keep.length === 5 && isStraight(keep)) ? 500 : scoreSet(keep);
  if (pts === null) throw new Error(`${keep.join('-')} doesn't all score`);
  const total = g.turn.pts + pts;
  if (p.on && total > need(g)) throw new Error(`That puts you over 10,000 (need ${need(g) - g.turn.pts} more this roll)`);
  g.turn.pts = total;
  let dice = g.turn.dice - keep.length; const hot = dice === 0; if (hot) dice = 5;
  g.turn.dice = dice; g.turn.roll = null;
  if (p.on && p.score + total === TARGET) {
    p.score = TARGET; g.winner = g.cur; g.log.push(`${p.name} hits exactly 10,000 and wins`);
    return { game: g, event: 'win', pts, hot };
  }
  return { game: g, event: 'kept', pts, hot };
}

// Can the current player bank right now (after keeping)?
export function canBank(g) {
  const p = g.players[g.cur];
  if (g.turn.roll) return { ok: false, why: 'Say what you keep first' };
  if (g.turn.pts <= 0) return { ok: false, why: 'Nothing to bank yet' };
  if (!p.on && g.turn.pts < ON_BOARD) return { ok: false, why: `Need ${ON_BOARD} to get on the board (have ${g.turn.pts})` };
  return { ok: true };
}

export function applyBank(g0) {
  const c = canBank(g0); if (!c.ok) throw new Error(c.why);
  const g = clone(g0); const p = g.players[g.cur]; const t = g.turn.pts;
  p.score += t; p.on = true;
  if (p.score === TARGET) { g.winner = g.cur; g.log.push(`${p.name} banks ${t} and wins`); return { game: g, event: 'win' }; }
  return { game: nextPlayer(g, `${p.name} banks ${t}, total ${p.score}`), event: 'banked' };
}

// Points this keep would add (for read-back), or null.
export function keepPoints(roll, keep) {
  if (keep === 'all') keep = scoringDice(roll);
  if (!isSubset(keep, roll)) return null;
  return (keep.length === 5 && isStraight(keep)) ? 500 : scoreSet(keep);
}
