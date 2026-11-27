// diff-speed-01: a fast drop-in for makefun-diff 1.0.0.
//
// run({ old, new }) returns exactly the patch makefun-diff 1.0.0 returns:
// a header line "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I",
// then one hunk per group of change runs at most 6 kept lines apart, each
// hunk showing up to 3 kept lines around every change run, deletions before
// insertions inside a run, and a "%" line after any line that ends its text
// with no newline. Identical texts give the header line alone.
//
// How it gets there (the rule, in short): lines are cut after every "\n"
// (a "\r" is part of its line); a last line with no "\n" is a line too.
// The common prefix of lines is kept, then the common suffix of what is
// left. Between them Myers's greedy search runs: for d = 0, 1, 2, ... and
// each diagonal k = x - y from -d to d in steps of 2, the furthest point a
// path of d edits reaches on k is one old line past the (d-1)-point on k-1
// (a deletion) or one new line past the (d-1)-point on k+1 (an insertion),
// whichever lies further into the old text, the deletion when both reach
// the same point; a move past the end of either text is no candidate, no
// edge diagonal is pruned, and from that point the path follows every line
// equal in both texts as far as it goes. The first path to reach the ends
// of both texts is the script.
//
// Speed comes from three choices, all of which keep the script identical:
// every distinct line is interned once to a small integer id, so the whole
// search compares integers; the search stores the furthest-x of every
// (d, k) in one flat Int32Array pool, allocated once and reused across
// calls, so backtracking can replay the exact greedy choices; and the patch
// is built from the runs with plain string pushes and one join.
//
// A line's id packs its part (the line without its "\n") and whether it
// had one: id = base * 2 + hasNewline. Two lines are equal exactly when
// their ids are equal, and the patch writes a line as its part plus "\n"
// (plus a "%" line when it had none).

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** One row's base offset in the pool: row d holds d + 1 furthest-x values plus a guard cell. */
function rowBase(d) {
  return 1 + (d * (d + 3)) / 2;
}

/** The pool of furthest-x rows, kept between calls so it is allocated once. */
let poolCache = null;

export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff-speed: the input is { old, new }, two strings');
  }

  // Intern every distinct line part (one Map shared by both texts). A text
  // becomes an array of ids: base * 2 + 1 when the line ended in "\n",
  // base * 2 when it is the text's last line without one.
  const ids = new Map();
  const parts = [];
  const tokenize = (text) => {
    const split = text.split('\n');
    const last = split.length - 1;
    const out = new Int32Array(last + (split[last] !== '' ? 1 : 0));
    for (let i = 0; i < last; i++) {
      const s = split[i];
      let id = ids.get(s);
      if (id === undefined) {
        id = parts.length;
        ids.set(s, id);
        parts.push(s);
      }
      out[i] = id * 2 + 1;
    }
    if (split[last] !== '') {
      const s = split[last];
      let id = ids.get(s);
      if (id === undefined) {
        id = parts.length;
        ids.set(s, id);
        parts.push(s);
      }
      out[last] = id * 2;
    }
    return out;
  };
  const a0 = tokenize(input.old);
  const b0 = tokenize(input.new);
  const n0 = a0.length;
  const m0 = b0.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n0 && prefix < m0 && a0[prefix] === b0[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n0 - prefix && suffix < m0 - prefix && a0[n0 - 1 - suffix] === b0[m0 - 1 - suffix]) suffix++;
  const a = a0.subarray(prefix, n0 - suffix);
  const b = b0.subarray(prefix, m0 - suffix);
  const n = a.length;
  const m = b.length;

  // ---- Myers's greedy search on the middle, storing every row's furthest-x.
  // pool[rowBase(d) + j] is the furthest old-lines-consumed x on diagonal
  // k = 2j - d after d edits (and its snake); -1 where no path reaches.
  // pool[rowBase(d) - 1] is a guard cell holding -1, so the deletion source
  // of j = 0 and the insertion source of j = d both read -1 (no candidate).
  let pool = poolCache;
  if (pool === null) {
    pool = new Int32Array(rowBase(1024) + 1025);
    pool[0] = -1;
  }
  const ensure = (d) => {
    const need = rowBase(d) + d + 1;
    if (need <= pool.length) return;
    let next = pool.length;
    while (next < need) next *= 2;
    const grown = new Int32Array(next);
    grown.set(pool);
    pool = grown;
  };

  let x = 0;
  while (x < n && x < m && a[x] === b[x]) x++;
  pool[rowBase(0)] = x;
  let D = 0;
  let kEnd = 0;
  if (x < n || x < m) {
    search: for (let d = 1; d <= n + m; d++) {
      ensure(d);
      const basePrev = rowBase(d - 1);
      const baseCur = rowBase(d);
      pool[baseCur - 1] = -1;
      // The deletion source of j is the insertion source of j - 1, so carry it.
      let vd = pool[basePrev - 1];
      let k = -d;
      let mk = m - d; // m + k, the snake's x limit from the new text's end
      for (let j = 0; j <= d; j++, k += 2, mk += 2) {
        const vi = pool[basePrev + j];
        // Deletion's x is one past the (d-1)-point on k-1, valid while that
        // point is short of the old text's end; insertion's x is the
        // (d-1)-point on k+1, valid while a new line is left to take
        // (vi - k <= m, i.e. vi <= m + k).
        const xd = vd >= 0 && vd < n ? vd + 1 : -2;
        const xi = vi >= 0 && vi <= mk ? vi : -2;
        let xx = xd >= xi ? xd : xi;
        if (xx < 0) {
          pool[baseCur + j] = -1;
          vd = vi;
          continue;
        }
        // The snake: yy = xx - k, so xx < n and yy < m is xx < min(n, m + k).
        const lim = n < mk ? n : mk;
        let yy = xx - k;
        while (xx < lim && a[xx] === b[yy]) {
          xx++;
          yy++;
        }
        pool[baseCur + j] = xx;
        if (xx >= n && yy >= m) {
          D = d;
          kEnd = k;
          break search;
        }
        vd = vi;
      }
    }
  }
  poolCache = pool;

  // ---- Backtrack from (n, m) at d = D, replaying the same choices.
  // Runs are collected last-to-first, then reversed and merged.
  const rev = [];
  x = n;
  let y = m;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const basePrev = rowBase(d - 1);
    const j = (k + d) >> 1;
    const vd = pool[basePrev + j - 1];
    const vi = pool[basePrev + j];
    const xd = vd >= 0 && vd < n ? vd + 1 : -2;
    const xi = vi >= 0 && vi - k <= m ? vi : -2;
    let xStep;
    let kind;
    if (xd >= xi) {
      xStep = xd;
      kind = DELETE;
    } else {
      xStep = xi;
      kind = INSERT;
    }
    if (xStep < 0) throw new Error('diff-speed: the search ended without reaching both ends');
    const keep = x - xStep;
    if (keep > 0) rev.push([KEEP, keep]);
    rev.push([kind, 1]);
    if (kind === DELETE) {
      x = vd;
      y = vd - (k - 1);
    } else {
      x = vi;
      y = vi - (k + 1);
    }
  }
  if (x > 0) rev.push([KEEP, x]);
  rev.reverse();
  const runs = [];
  for (const [kind, count] of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  if (prefix > 0) {
    if (runs.length > 0 && runs[0][0] === KEEP) runs[0][1] += prefix;
    else runs.unshift([KEEP, prefix]);
  }
  if (suffix > 0) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === KEEP) last[1] += suffix;
    else runs.push([KEEP, suffix]);
  }

  // ---- The patch: group the runs into change runs, then into hunks.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  // A line's text as the patch writes it: its part, a newline, and a "%"
  // line when the line had no newline of its own.
  const written = (op, id) => {
    const s = parts[id >> 1];
    return id & 1 ? `${op}${s}\n` : `${op}${s}\n%\n`;
  };
  const out = [`makefun-diff/1 old=${n0} new=${m0} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = first.o - 3 < 0 ? 0 : first.o - 3;
    const newStart = first.p - (first.o - oldStart);
    const after = n0 - (last.o + last.dels) < 3 ? n0 - (last.o + last.dels) : 3;
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a0[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a0[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b0[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a0[at]));
  }
  return out.join('');
}
