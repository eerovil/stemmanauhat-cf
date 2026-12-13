import { degree, pitchMap } from "./pitch";
import type { Score } from "./score";
import { positionAt, type Timing, type Pass } from "./timing";

interface Sample { time: number; key: number | null }

/** One take per pass. Keep pitches, not screen coordinates, across changes of layout. */
export class PitchTrace {
  private readonly map;
  private samples: Sample[] = [];
  private run = 0;
  private starts: number[] = [];
  private drawing = false;
  private lastFrame = 0;
  private previous?: { x: number; y: number; top: number; time: number };
  private path = "";
  private segment?: SVGPathElement;

  constructor(xml: string, private layer: SVGGElement, private head: SVGCircleElement) {
    this.map = pitchMap(xml);
  }

  reset(passes: Pass[]) {
    this.starts = passes.filter((p, i) => !i || p.measure <= passes[i - 1]!.measure).map(p => p.start);
    this.samples = [];
    this.pause();
    this.clearDrawing();
  }

  pause() {
    this.drawing = false;
    this.head.setAttribute("visibility", "hidden");
  }

  private clearDrawing() {
    this.layer.replaceChildren();
    this.segment = this.previous = undefined;
    this.path = "";
    this.head.setAttribute("visibility", "hidden");
  }

  private runAt(t: number) {
    let i = this.starts.length - 1;
    while (i >= 0 && this.starts[i]! > t) i--;
    return i;
  }

  redraw(score: Score, timing: Timing, staff: number) {
    this.clearDrawing();
    for (const sample of this.samples) {
      if (this.runAt(sample.time) === this.run) this.plot(sample, score, timing, staff);
    }
    if (!this.drawing) this.pause();
  }

  follow(score: Score, timing: Timing, staff: number, time: number, rate: number,
    frame: number, read: ((aligned: number, fresh: boolean) => number | null) | null) {
    const run = this.runAt(time);
    if (run !== this.run) {
      this.pause();
      this.run = run;
      this.redraw(score, timing, staff);
    }
    if (!read) {
      if (this.drawing) this.pause();
      return;
    }
    if (frame - this.lastFrame < 32) return;
    this.lastFrame = frame;
    // The singer heard the score 300 ms before the analyser reports the pitch.
    const aligned = time - .3 * rate;
    if (aligned < 0 || this.runAt(aligned) !== run) return;
    const fresh = !this.drawing || (this.samples.at(-1)?.time ?? 0) > aligned + .05;
    if (fresh) {
      while (this.samples.length && this.samples.at(-1)!.time >= aligned) this.samples.pop();
      this.samples.push({ time: aligned, key: null });
      this.redraw(score, timing, staff);
      this.drawing = true;
    }
    const sample = { time: aligned, key: read(aligned, fresh) };
    this.samples.push(sample);
    this.plot(sample, score, timing, staff);
  }

  private plot({ time, key }: Sample, score: Score, timing: Timing, staff: number) {
    const { measure, beat } = positionAt(timing, time);
    const clef = this.map[staff]?.[measure];
    const location = score.singingStaff(measure, beat, staff);
    const x = score.xAt(measure, beat);
    if (key === null || !clef || !location || x === null) {
      this.previous = undefined;
      this.head.setAttribute("visibility", "hidden");
      return;
    }
    const { top, gap } = location;
    const y = top + (clef.top - degree(key, clef.scale)) * gap / 2;
    const prev = this.previous;
    const join = prev && x >= prev.x && Math.abs(top - prev.top) < 1
      && time - prev.time < .14 && Math.abs(y - prev.y) < gap * 3;
    // Bound the SVG work per frame even on long recordings.
    if (!this.segment || this.path.length > 2000) {
      this.segment = document.createElementNS("http://www.w3.org/2000/svg", "path");
      this.layer.appendChild(this.segment);
      this.path = join ? "M" + prev.x + " " + prev.y : "";
    }
    this.path += (join ? "L" : "M") + x.toFixed(2) + " " + y.toFixed(2);
    this.segment.setAttribute("d", this.path);
    this.previous = { x, y, top, time };
    this.head.setAttribute("cx", String(x));
    this.head.setAttribute("cy", String(y));
    this.head.setAttribute("visibility", "visible");
  }
}
