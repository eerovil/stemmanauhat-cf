/** Pick the strongest family of harmonics, so two different notes do not
 * create a third, lower pitch at their common period. Input is Web Audio dB. */
export function pitch(db: Float32Array, binHz: number, floor = -60): number | null {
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
    if (hz >= 64) peaks.push({ hz, power });
  }

  let best = 0, frequency = 0;
  for (const root of peaks) {
    if (root.hz > 1050) break;
    let score = root.power;
    for (const peak of peaks) {
      const n = Math.round(peak.hz / root.hz);
      if (n < 2 || n > 6) continue;
      if (Math.abs(peak.hz - n * root.hz) > Math.max(binHz * .6, peak.hz * .015)) continue;
      // A faint subharmonic should not steal a louder note an octave above.
      score += Math.min(peak.power, root.power * 5) * .8;
    }
    if (score > best) { best = score; frequency = root.hz; }
  }
  // Reject diffuse noise and quiet rooms. A single tone spreads across several bins.
  if (!frequency || best < total * .12 || best < 10 ** (floor / 10)) return null;
  return 69 + 12 * Math.log2(frequency / 440);
}

/** Let a nearby singer set the level. During short rests, reject much quieter
 * sounds. Decay in wall time so a pause cannot lock out a quieter next phrase. */
export class VoiceLevel {
  private peak = -Infinity;
  private time = 0;

  read(db: Float32Array, binHz: number, now: number) {
    this.peak -= 12 * (now - this.time);
    this.time = now;
    const key = pitch(db, binHz, Math.max(-60, this.peak - 16));
    if (key !== null) {
      for (let i = Math.ceil(64 / binHz); i * binHz <= 1050 && i < db.length; i++) {
        this.peak = Math.max(this.peak, db[i]!);
      }
    }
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
