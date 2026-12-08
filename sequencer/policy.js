/* Gas guard. Pure decisions, no I/O, so they can be tested on their own.

   Two kinds of on-chain work:
   1. Randomness: each day needs its VRF value before it starts, so tomorrow's is always bought, whatever
      the gas price. What the guard can do is buy further ahead while gas is cheap (up to `maxLookahead`
      days), so expensive spells are more likely to be covered already.
   2. Commits: sealed day hashes can wait. When gas is high they queue up and go out together in one
      `commitDays` batch. Waiting is bounded, so the on-chain record never falls far behind.

   Keeping the lookahead short matters: randomness known N days early lets whoever runs the sequencer
   see N days of the future. Every request is public on-chain, so anyone can check how far ahead it was. */

const DEFAULTS = {
  cheapGwei: 0.1,        // at or below this, work goes out right away and randomness is bought ahead
  maxGwei: 1.0,          // above this, commits wait (randomness only if the buffer runs low)
  hardCapGwei: 25,       // above this, commits wait until hardMaxPendingDays (randomness for tomorrow never waits)
  minLookahead: 1,       // always hold randomness for at least the next day
  maxLookahead: 3,       // never hold more than this many future days
  maxPendingDays: 3,     // commit once this many sealed days are waiting, even at high gas
  hardMaxPendingDays: 7, // past this, commit regardless of gas
  maxBatch: 10           // days per commitDays transaction
};

/**
 * @param {object} s
 * @param {number} s.gasGwei       current base fee
 * @param {number} s.currentDay    the day the world is simulating now
 * @param {number} s.lastRandomDay highest day whose randomness has been requested (-1 if none)
 * @param {number[]} s.pending     sealed days not yet committed (ascending)
 * @param {number} [s.lastDay]    optional last day to buy randomness for (the official world has none)
 * @returns {{ requestRandomness: number[], commit: number[], reasons: string[] }}
 */
function decide(s, cfg = {}) {
  const c = Object.assign({}, DEFAULTS, cfg);
  const out = { requestRandomness: [], commit: [], reasons: [] };
  const g = s.gasGwei, last = s.lastDay == null ? Infinity : s.lastDay;

  // ---- randomness
  const ahead = s.lastRandomDay - s.currentDay; // days of future randomness already held
  let want;
  if (g <= c.cheapGwei) { want = c.maxLookahead; out.reasons.push(`gas ${g} gwei is cheap: buy randomness up to ${c.maxLookahead} days ahead`); }
  else if (ahead < c.minLookahead) { want = c.minLookahead; out.reasons.push(`randomness for tomorrow is missing: buy it even at ${g} gwei (days can't start without it)`); }
  else { want = ahead; }
  for (let d = s.lastRandomDay + 1; d <= Math.min(last, s.currentDay + want); d++) out.requestRandomness.push(d);
  // the current day itself must always be covered; if it isn't, the world can't run
  if (s.lastRandomDay < s.currentDay && !out.requestRandomness.includes(s.currentDay)) {
    out.requestRandomness.unshift(...range(s.lastRandomDay + 1, s.currentDay));
    out.reasons.push('the current day has no randomness: requesting regardless of gas');
  }

  // ---- commits
  const n = s.pending.length;
  if (n) {
    let go = false;
    if (g <= c.maxGwei) { go = true; out.reasons.push(`gas ${g} gwei is within budget: commit ${n} day(s)`); }
    else if (n >= c.hardMaxPendingDays) { go = true; out.reasons.push(`${n} days waiting: commit regardless of gas`); }
    else if (n >= c.maxPendingDays && g <= c.hardCapGwei) { go = true; out.reasons.push(`${n} days waiting: commit at ${g} gwei`); }
    else out.reasons.push(`gas ${g} gwei: hold ${n} sealed day(s)`);
    if (go) out.commit = s.pending.slice(0, c.maxBatch);
  }
  return out;
}

const range = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; };

module.exports = { decide, DEFAULTS };
