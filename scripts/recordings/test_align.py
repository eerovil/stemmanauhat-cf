"""Tests for align.py on made-up audio: no choir data.

Run with the align venv (README section 1), from the repository root:
  ~/.local/share/stemmanauhat/align-venv/bin/python -m unittest scripts/recordings/test_align.py
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest

import numpy as np
import pretty_midi
import soundfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import align  # noqa: E402

SR = 22050
CHORDS = [[60, 64, 67], [65, 69, 72], [67, 71, 74], [57, 60, 64]]  # C, F, G, Am: each bar its own sound
BAR = 2.0  # seconds per bar in the score


def score(folder: str, rest: float = 0.0) -> dict:
    """A 4-bar score, one chord a bar; with rest, each bar's first rest seconds are silent."""
    pm = pretty_midi.PrettyMIDI()
    inst = pretty_midi.Instrument(0)
    for i, chord in enumerate(CHORDS):
        for p in chord:
            inst.notes.append(pretty_midi.Note(80, p, i * BAR + (rest if i == 0 else 0), (i + 1) * BAR - 0.05))
    pm.instruments.append(inst)
    pm.write(os.path.join(folder, "score.mid"))
    timing = {"version": 1, "measures": 4, "duration": 4 * BAR,
              "points": [[i * BAR + b * BAR / 2, i, float(b)] for i in range(4) for b in range(2)]}
    json.dump(timing, open(os.path.join(folder, "timing.json"), "w"))
    return timing


def tone(chord: list[int], seconds: float, loud: float = 0.2) -> np.ndarray:
    t = np.arange(int(seconds * SR)) / SR
    y = sum(np.sin(2 * np.pi * 440 * 2 ** ((p - 69) / 12) * t) for p in chord) / len(chord)
    env = np.minimum(1, np.minimum(t, seconds - t) / 0.03)  # no clicks at the edges
    return loud * y * env


def silence(seconds: float) -> np.ndarray:
    return np.zeros(int(seconds * SR))


def applause(seconds: float) -> np.ndarray:
    return np.random.default_rng(1).normal(0, 0.15, int(seconds * SR))


def sung(bar: float) -> np.ndarray:
    """One verse with every bar bar seconds long."""
    return np.concatenate([tone(c, bar) for c in CHORDS])


def run(parts: list[np.ndarray], verses: int, rest: float = 0.0) -> tuple[str, list]:
    """align.py's printout and the bar starts it wrote, for audio made of parts."""
    with tempfile.TemporaryDirectory() as d:
        song = os.path.join(d, "song")
        os.mkdir(song)
        score(song, rest)
        wav = os.path.join(d, "concert.wav")
        y = np.concatenate(parts)
        soundfile.write(wav, y, SR)
        out = subprocess.run(
            [sys.executable, os.path.join(HERE, "align.py"), "--concert", wav, "--start", "0",
             "--end", str(len(y) / SR), "--verses", str(verses), "--song", song,
             "--song-prefix", "songs/test/song/1/", "--out", os.path.join(d, "out")],
            capture_output=True, text=True, check=True).stdout
        points = json.load(open(os.path.join(d, "out", "timing.json")))["points"]
        return out, [p[0] + 0.2 for p in points if p[2] == 0.0]  # without the 0.2 s lead


class EndToEnd(unittest.TestCase):
    def assertNear(self, got: list, want: list, within: float = 0.5) -> None:
        self.assertEqual(len(got), len(want))
        for g, w in zip(got, want):
            self.assertLess(abs(g - w), within, f"bars at {got}, wanted {want}")

    def test_quiet_lead_in(self):
        """The first bar starts where the singing does, not at the cut's start."""
        out, bars = run([silence(3), sung(2.0), silence(1)], 1)
        self.assertNear(bars, [3, 5, 7, 9])

    def test_applause_lead_in(self):
        """Applause as loud as the singing is not taken for it (Eero, #344)."""
        out, bars = run([applause(4), silence(1), sung(2.0), applause(3)], 1)
        self.assertNear(bars, [5, 7, 9, 11])

    def test_pause_between_verses(self):
        """The score waits through the breath between verses."""
        out, bars = run([silence(1), sung(2.0), silence(2), sung(2.0), silence(1)], 2)
        self.assertNear(bars, [1, 3, 5, 7, 11, 13, 15, 17])

    def test_sung_much_slower_than_the_score(self):
        """2.5 times the score's length, past the path's double-speed limit."""
        out, bars = run([silence(1), sung(5.0), silence(1)], 1)
        self.assertNear(bars, [1, 6, 11, 16], within=1.0)

    def test_score_opening_on_a_rest(self):
        """A score whose first beat is a rest still puts bar 2 where it is sung."""
        out, bars = run([silence(2), tone(CHORDS[0], 1.0), sung(2.0)[int(2.0 * SR):], silence(1)], 1, rest=1.0)
        self.assertNear(bars[1:], [3, 5, 7])

    def test_no_pause_between_verses(self):
        """Verses sung straight on are lined up together, and it says so."""
        out, bars = run([silence(1), sung(2.0), sung(2.0), silence(1)], 2)
        self.assertIn("no pause near verse 2", out)
        self.assertNear(bars, [1, 3, 5, 7, 9, 11, 13, 15])

    def test_verses_must_be_one_or_more(self):
        r = subprocess.run([sys.executable, os.path.join(HERE, "align.py"), "--concert", "x", "--start", "0",
                            "--end", "1", "--verses", "0", "--song", "x", "--song-prefix", "x", "--out",
                            tempfile.mkdtemp()], capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("--verses must be 1 or more", r.stderr)


class Parts(unittest.TestCase):
    def test_runs_of(self):
        m = np.array([1, 1, 0, 1, 1, 1, 0], bool)
        self.assertEqual(align.runs_of(m, 3).tolist(), [0, 0, 0, 1, 1, 1, 0])

    def test_pool_keeps_the_silence_row(self):
        self.assertEqual(align.pool(np.ones((13, 10)), 3).shape, (13, 3))

    def test_stretch(self):
        m = np.vstack([np.arange(5.0)] * 13)
        s = align.stretch(m, 9)
        self.assertEqual(s.shape, (13, 9))
        self.assertEqual(s[0, -1], 4.0)


if __name__ == "__main__":
    unittest.main()
