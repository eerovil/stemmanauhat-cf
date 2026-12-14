// Keep the full playback veto for anything that could start a note.
// For quiet octave clues under an already accepted note, look for a
// recurring playback peak at that frequency, not an adjacent choir note.
export function playbackLeak(history: { time: number; db: Float32Array }[], step: number,
  now: number, hz: number, volume: number, quiet = false, onset = false) {
  const i = Math.round(hz / step);
  if (!quiet) return history.some(({ db }) =>
    volume < Math.max(db[i-1]!, db[i]!, db[i+1]!) - 18);
  let matches = 0;
  for (let j = history.length - 1; j >= 0; j--) {
    const { time, db } = history[j]!;
    if (now - time > .25) break;
    const peak = db[i]!;
    if (peak >= db[i-1]! && peak >= db[i+1]! && volume < peak - 18 && ((onset && time === now) || ++matches >= 3)) return true;
  }
  return false;
}

// Only resolve a disagreement about the same harmonic series. The concert
// veto still decides whether to draw anything, and both pitches are measured.
export function concertPitch(filtered: number | null, mic: number | null, hint: number | null) {
  if (filtered === null || mic === null || hint === null || Math.abs(mic - hint) > .75) return filtered;
  const interval = filtered - mic;
  return Math.abs(interval - 12) <= .5 || Math.abs(interval - 12 * Math.log2(3)) <= .5
    ? mic : filtered;
}

// A quiet gap can hide the bass while its second harmonic remains continuous.
// Require two agreeing bass readings with that peak already present. A
// corrected reading never renews the evidence or fills a silent frame.
export class BassContinuity {
  private anchor?: { key: number; time: number; confirmed: boolean };
  private previous = -Infinity;

  read(db: Float32Array, bin: number, now: number, key: number | null,
    hint: number | null, agreed: boolean) {
    if (now - this.previous > .09) this.anchor = undefined;
    this.previous = now;
    const low = key !== null && hint !== null && Math.abs(key - hint) <= .75;
    const a = this.anchor;
    const expected = low ? key : hint;
    if (expected === null || (!low && (!a || now - a.time > .75 ||
        Math.abs(a.key - expected) > 1.5 || (key !== null && Math.abs(key - expected - 12) > .75)))) {
      this.anchor = undefined;
      return key;
    }
    const center = Math.round(880 * 2 ** ((expected - 69) / 12) / bin);
    let peak = false;
    for (let i = center - 1; i <= center + 1; i++) {
      if (db[i]! >= -76 && db[i]! > db[i-1]! && db[i]! >= db[i+1]!) peak = true;
    }
    if (!peak || (low && !agreed)) {
      this.anchor = undefined;
      return key;
    }
    if (low) {
      this.anchor = { key, time: now, confirmed: !!a && now - a.time <= .09 && Math.abs(a.key - key) < .75 };
      return key;
    }
    return a?.confirmed && key !== null ? key - 12 : key;
  }
}

function peakHz(db: Float32Array, i: number, bin: number) {
  const left = db[i-1]!, right = db[i+1]!;
  const delta = .5 * (left - right) / (left + right - 2 * db[i]!);
  return (i + (Number.isFinite(delta) ? delta : 0)) * bin;
}

// A backing chord can pin the estimate while the singer moves nearby.
// Only refine an existing reading with a matching pair of measured peaks.
export function followPair(key: number | null, db: Float32Array, bin: number, floor: number,
  ref: Float32Array, step: number) {
  if (key === null) return null;
  const center = 440 * 2 ** ((key - 69) / 12) / bin;
  const peak = (i: number) => db[i]! > db[i-1]! && db[i]! >= db[i+1]!;
  let top = floor;
  for (let i = 1; i < db.length && i * bin <= 1200; i++) top = Math.max(top, db[i]!);
  let result = key, best = -Infinity;
  for (let i = Math.floor(center * .84); i <= Math.ceil(center * 1.19); i++) {
    if (!peak(i) || db[i]! < Math.max(floor, top - 12)) continue;
    const root = peakHz(db, i, bin);
    const octave = Math.round(2 * root / bin);
    for (let j = octave - 1; j <= octave + 1; j++) {
      if (!peak(j) || db[j]! < Math.max(floor, top - 6)) continue;
      const hz = peakHz(db, j, bin);
      if (Math.abs(hz / (2 * root) - 1) > .03) continue;
      const r = Math.round(hz / step);
      if (!(db[j]! >= Math.max(ref[r-1]!, ref[r]!, ref[r+1]!) + 6)) continue;
      const measured = 69 + 12 * Math.log2((root + hz / 2) / 880);
      const power = db[i]! + db[j]!;
      if (power > best && Math.abs(measured - key) <= 3) {
        best = power;
        result = measured;
      }
    }
  }
  return Math.abs(result - key) > .35 ? result : key;
}

/** Pick the strongest family of harmonics, so two different notes do not
 * create a third, lower pitch at their common period. Input is Web Audio dB. */
export function pitch(db: Float32Array, binHz: number, floor = -60, echo?: (hz: number, level: number, quiet?: boolean, onset?: boolean) => boolean, written?: () => number | null, recent?: number): number | null {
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
    const hz = peakHz(db, i, binHz);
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
  if (!winner.ambiguous) {
    // A loud second harmonic can bury the root below the family cutoff.
    // Look for independent, quieter odd harmonics of the lower octave.
    const root = winner.frequency / 2;
    if (root >= 64 && written) {
      const lower = winner.key - 12;
      const thresholdDb = Math.max(-95, 10 * Math.log10(winner.energy) - 40);
      let support = 0;
      for (const n of [1, 3, 5, 7]) {
        const center = root * n / binHz;
        const radius = Math.max(.8, center * .014);
        for (let i = Math.max(2, Math.ceil(center - radius)); i <= Math.min(db.length - 3, center + radius); i++) {
          const level = db[i]!;
          if (!Number.isFinite(level) || level < thresholdDb ||
              level <= db[i-1]! || level < db[i+1]! ||
              level < Math.max(db[i-2]!, db[i+2]!) + 6 || echo?.(i * binHz, level, true)) continue;
          support++;
          break;
        }
      }
      const distance = Math.abs((recent ?? -Infinity) - lower);
      if ((support >= 2 || (support === 1 && distance < 3.5)) &&
          Math.abs(lower - (written() ?? -Infinity)) <= .75) {
        return lower;
      }
    }
    return winner.key;
  }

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
  candidate: number | null = null;
  floor = -60;
  baseline = -60;
  quietFloor = -86;
  private noise?: number;
  private recent?: number;
  private heard = -Infinity;
  private peak = -Infinity;
  private time = 0;
  private last: number | null = null;
  private pending: number | null = null;

  read(db: Float32Array, binHz: number, now: number, echo?: (hz: number, level: number, quiet?: boolean, onset?: boolean) => boolean, written?: () => number | null) {
    if (now - this.time > .15) {
      this.last = this.pending = null;
      this.recent = undefined;
    }
    this.peak -= 12 * (now - this.time);
    this.time = now;
    // Estimate the background between vocal peaks. Follow a rising noise
    // floor immediately and smooth its release across several readings.
    const band = db.slice(Math.ceil(64 / binHz), Math.ceil(1050 / binHz)).sort();
    const background = band[Math.floor(band.length / 4)] ?? -Infinity;
    if (Number.isFinite(background)) {
      this.noise = Math.max(background, .5 * (this.noise ?? background) + .5 * background);
      this.baseline = Math.min(-60, this.noise + 52);
      this.quietFloor = this.noise + 12;
    }
    this.floor = Math.max(this.baseline, this.peak - 16);
    const key = this.candidate = pitch(db, binHz, this.floor, echo, written,
      now - this.heard < .25 ? this.recent : undefined);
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
    if (key !== null) { this.recent = key; this.heard = now; }
    this.last = key;
    return key;
  }
}

// Only continue an established note through a short dip below the absolute
// floor. Quiet frames cannot start a note or prolong their own time window.
export class FadingNote {
  private last?: { key: number; time: number; count: number };
  private previous = -Infinity;

  read(key: number | null, now: number, level: VoiceLevel, db: Float32Array, bin: number,
    echo: Parameters<typeof pitch>[3], written: () => number | null) {
    if (now - this.previous > .09) this.last = undefined;
    this.previous = now;
    const last = this.last;
    if (key !== null) {
      const same = last && now - last.time < .09 && Math.abs(last.key - key) < 1;
      this.last = { key, time: now, count: same ? last.count + 1 : 1 };
      return key;
    }
    if (last && last.count >= 3 && now - last.time < .25 &&
        level.floor === level.baseline && level.candidate === null) {
      const floor = Math.max(level.quietFloor, level.floor - 9);
      const quiet = pitch(db, bin, floor, echo, written, last.key);
      if (quiet !== null && Math.abs(quiet - last.key) < 1) {
        const direct = echo ? pitch(db, bin, floor, undefined, written, last.key) : quiet;
        if (direct !== null && Math.abs(direct - quiet) < .5) return quiet;
      }
    }
    this.last = undefined;
    return null;
  }
}

// Look for a steady narrow peak below the normal floor. Playback can be
// strong in a neighbouring bin, but a recurring peak at this bin wins the veto.
export class QuietVoice {
  private previous: number | null = null;
  private time = -Infinity;
  private count = 0;

  read(key: number | null, now: number, level: VoiceLevel, db: Float32Array, bin: number,
    echo: Parameters<typeof pitch>[3], hint: number | null) {
    if (!echo || level.floor > level.baseline || level.candidate !== null || key !== null) {
      this.previous = key;
      this.time = now;
      this.count = key === null ? 0 : 1;
      return key;
    }
    const quiet = pitch(db, bin, level.quietFloor, undefined, () => hint);
    this.count = now - this.time < .09 && this.previous !== null && quiet !== null &&
      Math.abs(quiet - this.previous) < 1 ? this.count + 1 : 1;
    this.previous = quiet;
    this.time = now;
    if (quiet === null || this.count < 2) return null;
    let peak = 0;
    for (let i = 1; i < db.length && i * bin <= 4200; i++) {
      if (db[i]! > db[peak]!) peak = i;
    }
    const sharp = (i: number) => i >= 2 && i + 2 < db.length &&
      db[i]! > db[i-1]! && db[i]! >= db[i+1]! &&
      db[i]! >= Math.max(db[i-2]!, db[i+2]!) + 6 && !echo(i * bin, db[i]!, true, true);
    if (this.count === 2 && (hint === null || Math.abs(quiet - hint) > 1.5 || db[peak]! < level.quietFloor + 12)) return null;
    if (db[peak]! >= level.baseline || !sharp(peak)) return null;
    if (!echo(peak * bin, db[peak]!)) return quiet;
    // Uncertain source. Require score agreement, never substitute the score.
    if (hint === null) return null;
    if (Math.abs(quiet - hint) < 1.5) return quiet;
    if (Math.abs(quiet - hint - 12) < .9) {
      const root = 440 * 2 ** ((quiet - 12 - 69) / 12);
      for (const n of [1, 3, 5, 7]) {
        const center = Math.round(root * n / bin);
        for (let j = center - 1; j <= center + 1; j++) {
          if (db[j]! > level.quietFloor - 12 && sharp(j)) return quiet - 12;
        }
      }
    }
    return null;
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

// Look for a measured tone across consecutive frames when the full-band
// check is inconclusive. A loud nearby concert note can mask a weaker
// fundamental, so also compare the individual partials to the current mix.
export class SoftPartials {
  private last?: { time: number; key: number };
  read(key: number | null, now: number, data: Float32Array, bin: number,
    history: { time: number; db: Float32Array }[], step: number, floor: number, hint: number | null) {
    const prev = this.last;
    this.last = undefined;
    const ref = history.at(-1)?.db;
    if (!ref || !step || hint === null || key !== null) {
      if (key !== null) this.last = { time: now, key };
      return key;
    }
    const peaks = [];
    let top = -Infinity;
    for (let i = 2; i * bin <= 3200 && i < data.length - 2; i++) {
      const db = data[i]!;
      if (!Number.isFinite(db) || db < floor - 6 || db <= data[i-1]! || db < data[i+1]!) continue;
      top = Math.max(top, db);
      if (db < Math.max(data[i-2]!, data[i+2]!) + 3) continue;
      const left = data[i-1]!, right = data[i+1]!;
      const shift = .5 * (left - right) / (left + right - 2 * db);
      const hz = (i + (Number.isFinite(shift) ? shift : 0)) * bin;
      const j = Math.round(hz / step);
      const independent = db > ref[j]! - 16 || ref[j]! + 3 < Math.max(ref[j-1]!, ref[j+1]!);
      peaks.push({ hz, db, independent, j });
    }
    // A delayed copy of the concert can differ from the current chord.
    // Reject a cluster of strong peaks that matches a louder playback frame.
    const strong = peaks.filter(p => p.db >= top - 15);
    if (!strong.length) return null;
    for (const frame of history) {
      if (now - frame.time > .3) continue;
      let matching = 0;
      for (const p of strong) {
        const d = frame.db;
        if (d[p.j]! >= p.db + 12 && d[p.j]! >= Math.max(d[p.j-1]!, d[p.j+1]!) - 1) matching++;
      }
      if (matching >= strong.length * .8) return null;
    }
    let best = -Infinity, measured: number | null = null;
    for (const p of peaks) {
      if (p.db < top - 8 || p.db < floor - 2) continue;
      for (let n = 1; n <= 3; n++) {
        const root = p.hz / n;
        const note = 69 + 12 * Math.log2(root / 440);
        if (Math.abs(note - hint) > 1.6) continue;
        const other = peaks.find(q => {
          const m = Math.round(q.hz / root);
          return m >= 1 && m <= 5 && m !== n && (n === 1 || m % n !== 0) &&
            Math.abs(q.hz - root * m) < Math.max(bin * .7, q.hz * .025) && q.db >= p.db - 21 && q.independent;
        });
        if (!other && (!p.independent || n !== 1 || p.db < top - 3)) continue;
        const score = p.db + (other ? 5 : 0);
        if (score > best) { best = score; measured = note; }
      }
    }
    if (measured === null) return null;
    this.last = { time: now, key: measured };
    return prev && now - prev.time < .09 && Math.abs(measured - prev.key) < 1 ? measured : null;
  }
}

// Compare recent spectral shapes after removing broad speaker coloration.
// The speaker can be louder than a singer, so use relative gain in this room.
export class ConcertBleed {
  private blocked = false;
  private matches = 0;
  private excessFrames = 0;
  private frames: { mic: number[]; ref: number[]; now: number }[] = [];
  read(mic: Float32Array, bin: number, ref: Float32Array, step: number, now: number) {
    const sample = (a: Float32Array, spacing: number) =>
      Array.from({ length: 110 }, (_, i) => Math.max(-128, a[Math.round(i * bin / spacing)] ?? -128));
    if (now - (this.frames[0]?.now ?? now) > .12) { this.frames = []; this.blocked = false; this.matches = this.excessFrames = 0; }
    this.frames.unshift({ mic: sample(mic, bin), ref: sample(ref, step), now });
    this.frames.length = Math.min(10, this.frames.length);
    if (this.frames.length < 4) return null;
    const envelope = (key: "mic" | "ref", offset: number) => {
      const result = this.frames[offset]![key].slice();
      for (let j = offset + 1; j < offset + 4; j++) {
        const previous = this.frames[j]![key];
        for (let i = 0; i < result.length; i++) result[i] = Math.max(result[i]!, previous[i]!);
      }
      return result;
    };
    const shape = (a: number[]) => a.slice(6, 90).map((value, i) => {
      let sum = 0;
      for (let j = i + 1; j <= i + 11; j++) sum += a[j]!;
      return value - sum / 11;
    });
    const input = envelope("mic", 0), pattern = shape(input);
    let match = 0, lag = 0;
    for (let delay = 0; delay + 4 <= this.frames.length; delay++) {
      const backing = shape(envelope("ref", delay));
      let cross = 0, xx = 0, yy = 0;
      for (let i = 0; i < pattern.length; i++) {
        const x = pattern[i]!, y = backing[i]!;
        cross += x * y;
        xx += x * x;
        yy += y * y;
      }
      const similarity = cross / Math.sqrt(xx * yy || 1);
      if (similarity > match) { match = similarity; lag = delay; }
    }
    const backing = envelope("ref", lag);
    // A single tone keeps exactly the same shape when a singer joins it.
    // Leave it to playbackLeak unless another peak outside the main lobe
    // gives us independent evidence for the room gain.
    const loudest = Math.max(...backing.slice(6, 90));
    const center = backing.indexOf(loudest, 6);
    const independent = backing.some((v, i) => i >= 6 && i < 90 && Math.abs(i - center) > 3 &&
      v > loudest - 30 && v > backing[i - 1]! && v >= backing[i + 1]!);
    if (!independent) {
      this.blocked = false;
      this.matches = this.excessFrames = 0;
      return null;
    }
    const gain = input.map((v, i) => v - backing[i]!);
    const typical = gain.slice(6, 50).sort((a, b) => a - b)[22]!;
    const top = Math.max(...input.slice(6));
    // Use the same band as the room gain estimate, including higher bass harmonics.
    const extra = Math.max(...gain.slice(6, 50).map((v, i) =>
      v - typical + Math.min(0, input[i + 6]! - top + 6)));
    // Require stronger evidence to switch than to stay in the same state.
    // A quieter singer can add sustained energy without a single loud attack.
    this.excessFrames = extra >= 8 ? this.excessFrames + 1 : 0;
    this.matches = match >= .78 && extra < 6 ? this.matches + 1 : 0;
    this.blocked = this.blocked ? match >= .62 && extra < 12 && this.excessFrames < 3 : this.matches >= 3;
    return { match, lag, extra, reject: this.blocked };
  }
}

// A louder chord can win the harmonic vote even as a distinct, previously
// measured low fundamental continues. Follow that peak only while it lasts.
export class SustainedBass {
  private anchor?: { key: number; now: number };
  private pair?: { key: number; now: number };

  // Bridge brief disagreements only. A continuing octave can also belong
  // to a new, lower note, so recovered samples cannot extend this window.
  private bridge(key: number | null, now: number, db: Float32Array, bin: number, floor: number,
    ref: Float32Array, step: number) {
    const prev = this.pair;
    this.pair = undefined;
    const a = this.anchor;
    if (!a || now - a.now > .16 || (key !== null && Math.abs(key - a.key) < 6)) {
      if (key !== null) this.anchor = key <= 55 ? { key, now } : undefined;
      return key;
    }
    // A lower estimate may be real bass with a strong octave. Require the
    // continuing peak to dominate the mic before overriding a downward leap.
    let minimum = floor;
    if (key !== null && key < a.key) {
      for (let i = 1; i < db.length && i * bin <= 1200; i++) minimum = Math.max(minimum, db[i]! - 3);
    }
    const center = Math.round(440 * 2 ** ((a.key - 69) / 12) / bin);
    for (let i = center - 1; i <= center + 1; i++) {
      const value = db[i]!;
      if (!(value >= minimum && value > db[i-1]! && value >= db[i+1]!)) continue;
      const hz = peakHz(db, i, bin);
      const measured = 69 + 12 * Math.log2(hz / 440);
      if (Math.abs(measured - a.key) > 1.5) continue;
      const j = Math.round(hz / step);
      if (!(value >= Math.max(ref[j-1]!, ref[j]!, ref[j+1]!) + 10)) continue;
      const octave = Math.round(2 * hz / bin);
      for (let k = octave - 1; k <= octave + 1; k++) {
        if (db[k]! >= value - 14 && db[k]! > db[k-1]! && db[k]! >= db[k+1]! &&
            Math.abs(peakHz(db, k, bin) / (2 * hz) - 1) < .035) {
          this.pair = { key: measured, now };
          if (prev && now - prev.now < .09 && Math.abs(prev.key - measured) < 1) return measured;
        }
      }
    }
    return key;
  }

  private last?: { key: number; now: number; start: number };
  read(key: number | null, now: number, db: Float32Array, bin: number, floor: number,
    ref: Float32Array, step: number) {
    key = this.bridge(key, now, db, bin, floor, ref, step);
    const prev = this.last;
    this.last = undefined;
    const continuing = prev && now - prev.now < .09;
    const target = continuing ? prev.key : key;
    if (target === null || target > 49) return key;
    const center = Math.round(440 * 2 ** ((target - 69) / 12) / bin);
    for (let i = center - 1; i <= center + 1; i++) {
      const left = db[i-1]!, value = db[i]!, right = db[i+1]!;
      if (!Number.isFinite(value) || value < floor || value <= left || value < right) continue;
      const hz = (i + .5 * (left - right) / (left + right - 2 * value)) * bin;
      const measured = 69 + 12 * Math.log2(hz / 440);
      if (!Number.isFinite(measured) || Math.abs(measured - target) > 1) continue;
      const j = Math.round(hz / step);
      if (value < Math.max(ref[j-1]!, ref[j]!, ref[j+1]!) + 3) continue;
      const start = continuing ? prev.start : now;
      this.last = { key: measured, now, start };
      if (now - start >= .1 && (key === null || key > measured + 8)) return measured;
      break;
    }
    return key;
  }
}
