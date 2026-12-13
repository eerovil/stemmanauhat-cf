/** Pick the strongest family of harmonics, so two different notes do not
 * create a third, lower pitch at their common period. Input is Web Audio dB. */
export function pitch(db: Float32Array, binHz: number, floor = -60, echo?: (hz: number, level: number) => boolean, written?: () => number | null): number | null {
  const peaks: { hz: number; power: number }[] = [];
  let total = 0;
  for (let i = 1; i < db.length - 1 && i * binHz <= 4200; i++) {
    const level = db[i]!;
    if (level < floor - 20 || !Number.isFinite(level)) continue;
    const power = 10 ** (level / 10);
    total += power;
    const left = db[i - 1]!, right = db[i + 1]!;
    if (level <= left || level < right) continue;
    // Interpolate the top of a Blackman-windowed peak between FFT bins.
    const delta = .5 * (left - right) / (left + right - 2 * level);
    const hz = (i + (Number.isFinite(delta) ? delta : 0)) * binHz;
    if (hz >= 64 && !echo?.(hz, level)) peaks.push({ hz, power });
  }

  // A phone can attenuate the fundamental so much that only its overtones
  // survive. Test candidate roots below the strongest peaks as well.
  peaks.sort((a, b) => b.power - a.power);
  const cutoff = (peaks[0]?.power ?? 0) * .008;
  function family(hz: number) {
    if (hz < 64 || hz > 1050) return null;
    let energy = 0, weighted = 0, mask = 0, fundamental = 0, strongest = 0;
    let second = 0, third = 0;
    for (const p of peaks) {
      if (p.power < cutoff) break;
      const n = Math.round(p.hz / hz);
      if (n < 1 || n > 8 || mask & (1 << n)) continue;
      if (Math.abs(p.hz - n * hz) > Math.max(binHz * .55, p.hz * .016)) continue;
      mask |= 1 << n;
      if (n === 1) fundamental = p.power;
      if (n === 2) second = p.hz;
      if (n === 3) third = p.hz;
      strongest = Math.max(strongest, p.power);
      energy += p.power;
      weighted += p.power * p.hz / n;
    }
    const missing = fundamental < strongest * .015;
    const overtones = mask & ~(1 << 1);
    if (!energy || (missing && !(overtones & (overtones >> 1) & (overtones >> 2)))) return null;
    // Harmonics 2,3,4,6,8 can all come from two voices a fifth apart.
    const ambiguous = missing && second > 0 && third > 0 && !!(mask & (1 << 4))
      && !(mask & ((1 << 5) | (1 << 7)));
    const frequency = weighted / energy;
    return { energy, frequency, key: 69 + 12 * Math.log2(frequency / 440), ambiguous, second, third };
  }

  let best = 0, winner: ReturnType<typeof family> = null;
  for (const peak of peaks.slice(0, 8)) {
    for (let divisor = 1; divisor <= 5; divisor++) {
      const candidate = family(peak.hz / divisor);
      if (!candidate) continue;
      const score = candidate.energy * (divisor === 1 ? 1 : .94);
      if (score > best) { best = score; winner = candidate; }
    }
  }
  const threshold = Math.max(total * .12, 10 ** (floor / 10));
  const passes = (f: NonNullable<typeof winner>, score: number) =>
    f.frequency >= 64 && f.frequency <= 1050 && score >= threshold;
  if (!winner || !passes(winner, best)) return null;
  if (!winner.ambiguous) return winner.key;

  // A written note can break a tie, but cannot lend power to a weak voice.
  const audible = [family(winner.second), family(winner.third)]
    .filter((f): f is NonNullable<typeof f> => !!f && passes(f, f.energy))
    .sort((a, b) => b.energy - a.energy);
  const hint = written?.();
  if (hint != null) {
    const matches = [winner, ...audible].filter(f => Math.abs(f.key - hint) <= .5);
    if (matches.length === 1) return matches[0]!.key;
  }
  return audible[0]?.key ?? null;
}

/** Let a nearby singer set the level. During short rests, reject much quieter
 * sounds. Decay in wall time so a pause cannot lock out a quieter next phrase. */
export class VoiceLevel {
  private peak = -Infinity;
  private time = 0;
  private last: number | null = null;
  private pending: number | null = null;

  read(db: Float32Array, binHz: number, now: number, echo?: (hz: number, level: number) => boolean, written?: () => number | null) {
    if (now - this.time > .15) this.last = this.pending = null;
    this.peak -= 12 * (now - this.time);
    this.time = now;
    const key = pitch(db, binHz, Math.max(-60, this.peak - 16), echo, written);
    if (key !== null) {
      for (let i = Math.ceil(64 / binHz); i * binHz <= 1050 && i < db.length; i++) {
        this.peak = Math.max(this.peak, db[i]!);
      }
    }
    // A single burst of a higher harmonic should not draw a stray dot.
    if (key !== null && this.last !== null && Math.abs(key - this.last) > 8 &&
        (this.pending === null || Math.abs(key - this.pending) > 1)) {
      this.pending = key;
      return null;
    }
    this.pending = null;
    this.last = key;
    return key;
  }
}

export function scaleOf(fifths: number) {
  const scale = [0, 2, 4, 5, 7, 9, 11];
  const order = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
  if (fifths < 0) order.reverse();
  for (const i of order.slice(0, Math.abs(fifths))) scale[i]! += Math.sign(fifths);
  return [...scale, scale[0]! + 12];
}

/** C0 is step 0. Keep deviations from the key visible between lines and spaces. */
export function degree(key: number, scale: number[]) {
  const octave = Math.floor((key - scale[0]!) / 12);
  const n = key - octave * 12;
  const i = scale.findIndex(k => k > n) - 1;
  return (octave - 1) * 7 + i + (n - scale[i]!) / (scale[i + 1]! - scale[i]!);
}

/** Read the original bars before the display splits long ones. Clefs and keys carry forward. */
export function pitchMap(xml: string) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  return Array.from(doc.querySelectorAll("score-partwise > part"), part => {
    let top = 38, scale = scaleOf(0);
    return Array.from(part.getElementsByTagName("measure"), bar => {
      const fifths = bar.querySelector("attributes > key > fifths");
      if (fifths) scale = scaleOf(Number(fifths.textContent));
      const clef = bar.querySelector("attributes > clef");
      if (clef) {
        const sign = clef.querySelector("sign")?.textContent;
        const line = Number(clef.querySelector("line")?.textContent ?? (sign === "F" ? 4 : sign === "C" ? 3 : 2));
        const octave = Number(clef.querySelector("clef-octave-change")?.textContent ?? 0);
        top = (sign === "F" ? 24 : sign === "C" ? 28 : 32) + 2 * (5 - line) + 7 * octave;
      }
      return { top, scale };
    });
  });
}
