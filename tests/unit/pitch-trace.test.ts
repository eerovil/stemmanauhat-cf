import { expect, it, vi } from "vitest";
import { PitchTrace } from "../../src/client/player/trace";
import { parseTiming, passesOf } from "../../src/client/player/timing";
import type { Score } from "../../src/client/player/score";

vi.mock("../../src/client/player/pitch", () => ({ pitchMap: () => [] }));

it("delivers the aligned time and a single reset after a seek, loop or skipped run boundary", () => {
  const trace = new PitchTrace("", { replaceChildren() {} } as unknown as SVGGElement,
    { setAttribute() {} } as unknown as SVGCircleElement);
  const score = { singingStaff: () => null, xAt: () => null } as unknown as Score;
  const timing = parseTiming({ version: 1, duration: 4, measures: 1,
    points: [[0, 0, 0], [2, 0, 4], [2, 0, 0], [4, 0, 4]] });
  trace.reset(passesOf(timing));
  const read = vi.fn((_aligned: number, _fresh: boolean) => null);
  const step = (time: number, frame: number) => trace.follow(score, timing, 0, time, 1, frame, read);
  step(1, 40);
  expect(read).toHaveBeenLastCalledWith(.65, true);
  trace.redraw(score, timing, 0);
  trace.follow(score, timing, 0, 1.04, .5, 80, read);
  expect(read.mock.lastCall![0]).toBeCloseTo(.865);
  trace.pause();
  step(1.6, 90);
  step(1.64, 120);
  step(.5, 160);
  step(2.01, 200);
  step(2.36, 240);
  step(2.40, 280);
  expect(read.mock.calls.map(c => c[1])).toEqual([true, false, true, true, true, false]);
});

it("waits out brief jumps over an octave and restores a sustained leap at its original beats", () => {
  const trace = new PitchTrace("", { replaceChildren() {} } as unknown as SVGGElement,
    { setAttribute() {} } as unknown as SVGCircleElement);
  const xAt = vi.fn((_measure: number, _beat: number) => null);
  const score = { singingStaff: () => null, xAt } as unknown as Score;
  const timing = parseTiming({ version: 1, duration: 4, measures: 1, points: [[0, 0, 0], [4, 0, 4]] });
  trace.reset(passesOf(timing));
  let frame = 0;
  function play(keys: (number | null)[]) {
    for (const key of keys) {
      frame += 34;
      trace.follow(score, timing, 0, .35 + frame / 1000, 1, frame, () => key);
    }
  }
  play([48]);
  xAt.mockClear();
  play([67, 67, 67, 67, null, 46, null, 67, 67, 46]);
  expect(xAt).toHaveBeenCalledTimes(4);
  xAt.mockClear();
  play([67, 67, 67, 67, 67]);
  expect(xAt).not.toHaveBeenCalled();
  play([67]);
  expect(xAt.mock.calls.map(args => Math.round(args[1] * 1000)))
    .toEqual([408, 442, 476, 510, 544, 578]);
});
