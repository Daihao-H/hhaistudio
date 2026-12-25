"use strict";

// Section-level planner v2: coarsen the raw novelty sections into blocks of at
// least `minBars`, keep the first and last block, choose at most five blocks,
// then trim the block before the tail to hit the target exactly. Fewer, longer
// blocks are what make a cut sound like "a section was removed", not "seven
// little phrases were stitched".

function rawSections(a) {
  const bars = a.bars;
  let lastFull = bars.length - 1;
  while (lastFull > 0 && bars[lastFull].partial) lastFull--;
  const first = a.start.firstBar;
  const starts = [...new Set([first, ...a.sections.filter((s) => s > first && s <= lastFull)])].sort((x, y) => x - y);
  const out = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const end = i + 1 < starts.length ? starts[i + 1] - 1 : lastFull;
    if (end < start) continue;
    let energy = 0;
    for (let b = start; b <= end; b++) energy += a.barFeatures[b].loud + 0.2 * a.barFeatures[b].fullness;
    out.push({ start, end, bars: end - start + 1, energy: energy / (end - start + 1) });
  }
  return out;
}

function sectionsOf(a, minBars = 8) {
  const raw = rawSections(a);
  if (raw.length <= 2) return raw;
  const head = raw[0];
  const tail = raw[raw.length - 1];
  const mid = raw.slice(1, -1);
  const merged = [];
  let cur = null;
  const finish = (x) => ({ ...x, energy: x.energySum / x.bars });
  for (const s of mid) {
    if (!cur) cur = { start: s.start, end: s.end, bars: s.bars, energySum: s.energy * s.bars };
    else {
      cur.end = s.end;
      cur.bars += s.bars;
      cur.energySum += s.energy * s.bars;
    }
    if (cur.bars >= minBars) {
      merged.push(finish(cur));
      cur = null;
    }
  }
  if (cur) {
    if (merged.length) {
      const last = merged[merged.length - 1];
      last.end = cur.end;
      last.bars += cur.bars;
      last.energySum += cur.energySum;
      last.energy = last.energySum / last.bars;
    } else merged.push(finish(cur));
  }
  return [head, ...merged, tail];
}

function scoreSeq(seq, a, targetBars, w, maxEnergy) {
  let trans = 0;
  let vocal = 0;
  let seams = 0;
  for (let i = 1; i < seq.length; i++) {
    const joined = seq[i].start === seq[i - 1].end + 1;
    trans += a.distance(seq[i - 1].end, seq[i].start);
    if (!joined && a.vocalRisk) {
      vocal += a.vocalRisk(seq[i - 1].end, seq[i].start);
      seams++;
    }
  }
  const vocalRisk = seams ? vocal / seams : 0;
  const inner = seq.slice(1, -1);
  const meanEnergy = inner.length ? inner.reduce((n, s) => n + s.energy, 0) / inner.length : 0;
  const energyNorm = maxEnergy ? Math.max(0, meanEnergy / maxEnergy) : 0;
  const bars = seq.reduce((n, s) => n + s.bars, 0);
  const repeat = seq.length - new Set(seq).size;
  const phrase = bars % 4 === 0 ? 0 : 1;
  const cost =
    w.length * Math.abs(bars - targetBars) +
    w.transition * (trans / Math.max(1, seq.length - 1)) +
    w.phrase * phrase +
    w.repeat * repeat -
    w.energy * energyNorm +
    w.vocal * vocalRisk;
  return { cost, trans, repeat, energyNorm, bars, vocalRisk };
}

function planSections(a, targetSec, weights = {}, used = new Set()) {
  const w = { length: 10, transition: 6, phrase: 2, repeat: 1, energy: 1, vocal: 3, ban: 5, minBars: 8, maxSegments: 5, ...weights };
  const targetBars = targetSec / a.tempo.bar;
  const secs = sectionsOf(a, Math.max(w.minBars, Math.round(targetBars / 5)));
  if (secs.length < 2) return null;
  const head = secs[0];
  const tail = secs[secs.length - 1];
  const mid = secs.slice(1, -1);
  const maxEnergy = Math.max(...secs.map((s) => s.energy));
  const maxSectionBars = Math.max(...secs.map((s) => s.bars));
  const seen = new Set();
  const all = [];

  const add = (seq, maxSegments = w.maxSegments) => {
    if (seq.length > maxSegments) return;
    let bars = seq.reduce((n, s) => n + s.bars, 0);
    const over = bars - targetBars;
    if (over < -1.5 || over > maxSectionBars) return;
    let trimmed = seq.map((s) => ({ ...s }));
    if (over > 0.6) {
      const idx = trimmed.length - 2;
      if (idx <= 0) return;
      const sec = trimmed[idx];
      const newBars = sec.bars - Math.round(over);
      if (newBars < Math.max(2, Math.floor(w.minBars / 2))) return;
      sec.end = sec.start + newBars - 1;
      sec.bars = newBars;
    }
    bars = trimmed.reduce((n, s) => n + s.bars, 0);
    if (Math.abs(bars - targetBars) > 1.5) return;
    const sig = trimmed.map((s) => `${s.start}-${s.end}`).join(",");
    if (seen.has(sig)) return;
    seen.add(sig);
    const sc = scoreSeq(trimmed, a, targetBars, w, maxEnergy);
    all.push({ seq: trimmed, sig, ...sc });
  };

  const n = mid.length;
  if (n <= 16) {
    for (let mask = 0; mask < 1 << n; mask++) {
      const selected = [];
      for (let i = 0; i < n; i++) if (mask & (1 << i)) selected.push(mid[i]);
      if (selected.length + 2 > w.maxSegments) continue;
      const base = [head, ...selected, tail];
      add(base);
      if (n <= 12) {
        for (const s of new Set(selected)) {
          for (let extra = 1; extra <= 1; extra++) {
            const seq = [];
            let inserted = false;
            for (const x of base) {
              seq.push(x);
              if (x === s && !inserted) {
                for (let k = 0; k < extra; k++) seq.push(s);
                inserted = true;
              }
            }
            add(seq);
          }
        }
      }
    }
  }
  if (!all.length) {
    // Fallback for tracks with many short novelty sections: start from every
    // middle block, drop the smallest until the length and segment budget fit,
    // then let add() trim the block before the tail.
    const barsOf = (seq) => seq.reduce((n, s) => n + s.bars, 0);
    let seq = [head, ...mid, tail];
    const maxSeg = w.maxSegments + 1; // allow one extra block only in this fallback
    while (seq.length > 2 && (seq.length > maxSeg || barsOf(seq) > targetBars + maxSectionBars)) {
      let idx = 1;
      for (let i = 1; i < seq.length - 1; i++) if (seq[i].bars < seq[idx].bars) idx = i;
      seq.splice(idx, 1);
    }
    if (barsOf(seq) < targetBars - 1.5) {
      for (const s of mid) {
        if (seq.includes(s)) continue;
        if (seq.length >= maxSeg) break;
        seq.splice(seq.length - 1, 0, s);
        if (barsOf(seq) >= targetBars - 1.5) break;
      }
    }
    add(seq, maxSeg);
  }
  if (!all.length) return null;

  all.sort((x, y) => x.cost - y.cost);
  let best = all[0];
  for (const c of all) {
    if (!used.has(c.sig)) {
      best = c;
      break;
    }
  }
  if (used.has(best.sig)) best.cost += w.ban;

  const segments = best.seq.map((s) => ({
    srcStart: a.bars[s.start].start,
    srcEnd: a.bars[s.end].end,
    firstBar: s.start,
    lastBar: s.end,
    outStart: 0,
  }));
  const seams = [];
  for (let i = 1; i < segments.length; i++) {
    const A = segments[i - 1];
    const B = segments[i];
    seams.push({
      out: B.outStart,
      from: A.srcEnd,
      to: B.srcStart,
      kind: "section",
      bars: Math.abs(B.firstBar - (A.lastBar + 1)),
      likeness: Math.max(0, 1 - a.distance(A.lastBar, B.firstBar) / 1.5),
    });
  }
  const actualSec = segments.reduce((t, s) => t + (s.srcEnd - s.srcStart), 0);
  return {
    mode: "bars",
    unit: a.tempo.bar,
    unitBars: 1,
    segments,
    seams,
    tail: { kind: "fade" },
    pin: 0,
    hit: null,
    cost: best.cost,
    warnings: [],
    sections: best.seq,
    bars: best.bars,
    actualSec,
    targetSec,
    targetBars,
  };
}

module.exports = { sectionsOf, planSections };
