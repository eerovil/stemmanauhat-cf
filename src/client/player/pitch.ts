/** Fractional MIDI key. Prefer the shortest strong period over its multiples. */
export function pitch(x: Float32Array, sr: number): number | null {
  const max = Math.ceil(sr / 65);
  const size = x.length - max;
  let energy = 0;
  for (let i = 0; i < size; i++) energy += x[i]! ** 2;
  if (size <= 0 || energy / size < .000025) return null;
  let last = 0, best = 0, lag = 0;
  for (let k = Math.floor(sr / 1050); k <= max; k++) {
    let cross = 0, power = 0;
    for (let i = 0; i < size; i++) {
      const y = x[i + k]!;
      cross += x[i]! * y;
      power += y * y;
    }
    const r = 2 * cross / (energy + power);
    if (last > .78 && last > r && last > best + .055) {
      best = last;
      lag = k - 1;
    }
    last = r;
  }
  return lag ? 69 + 12 * Math.log2(sr / lag / 440) : null;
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
