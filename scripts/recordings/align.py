"""Cut one song out of a concert recording and line the song's score up with it
(eerovil/eeron-omat-taskit#344). Writes what publish-recording.sh uploads:

  audio.mp3    the cut, 160 kbit/s stereo
  timing.json  the song's timing.json (version 1) with every point moved to recording seconds,
               one pass of the printed music per verse
  check.wav    the cut with a click at every bar line on the right channel: listen to it before
               publishing; the clicks should fall on the bar lines

  python align.py --concert concert.m4a --start 2036 --end 2121 --verses 2 \
      --song <dir with the live score.mid and timing.json> --song-prefix songs/<choir>/<slug>/<version>/ --out <dir>

Run it in a venv with requirements.txt and ffmpeg on PATH. The concert and every file written are
the choir's data: keep them outside this repository (it is public).

How: the cut's and the score's chroma (how much of each of the 12 pitch classes sounds, frame by
frame) are compared by dynamic time warping, trying all 12 transpositions; the cheapest path maps
score time to recording time. It prints the bar lengths so a wild bar (a pause, applause) shows.
"""
import argparse
import json
import os
import subprocess
import warnings

import librosa
import numpy as np
import pretty_midi
import soundfile

warnings.filterwarnings("ignore")
SR, HOP = 22050, 512
FPS = SR / HOP


def smooth(chroma: np.ndarray) -> np.ndarray:
    """A little smoothing over time, so the cosine cost is not jumpy."""
    out = np.apply_along_axis(lambda r: np.convolve(r, np.ones(9) / 9, "same"), 1, chroma)
    return librosa.util.normalize(out, norm=2, axis=0)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--concert", required=True, help="the whole concert's audio (any file ffmpeg reads)")
    ap.add_argument("--start", type=float, required=True, help="where the song starts, seconds into the concert")
    ap.add_argument("--end", type=float, required=True, help="where it ends")
    ap.add_argument("--verses", type=int, default=1, help="how many times the printed music is sung")
    ap.add_argument("--song", required=True, help="folder with the live version's score.mid and timing.json")
    ap.add_argument("--song-prefix", required=True,
                    help="the R2 folder --song came from (songs/<choir>/<slug>/<version>/): publishing checks it is still live")
    ap.add_argument("--out", required=True)
    ap.add_argument("--lead", type=float, default=0.2,
                    help="seconds to move every bar earlier: the match lands a little after the sound "
                         "(the smoothing and the sung onsets), and the score came 0.2 s late (Eero, 2026-12-06)")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    length = a.end - a.start
    mp3 = os.path.join(a.out, "audio.mp3")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", str(a.start), "-t", str(length), "-i", a.concert,
                    "-ac", "2", "-b:a", "160k", mp3], check=True)
    y, _ = librosa.load(mp3, sr=SR)
    duration = len(y) / SR

    # + 1e-6 as for the score: a silent frame would otherwise give a NaN cost and hide the best key
    A = smooth(librosa.util.normalize(librosa.feature.chroma_cqt(y=y, sr=SR, hop_length=HOP) + 1e-6, norm=2, axis=0))
    pm = pretty_midi.PrettyMIDI(os.path.join(a.song, "score.mid"))
    timing = json.load(open(os.path.join(a.song, "timing.json")))
    dur = timing["duration"]
    frames = int(round(dur * FPS))
    M1 = pm.get_chroma(fs=FPS)[:, :frames]
    M1 = np.pad(M1, ((0, 0), (0, max(0, frames - M1.shape[1]))))
    M = smooth(librosa.util.normalize(np.tile(M1, a.verses) + 1e-6, norm=2, axis=0))

    steps = np.array([[1, 1], [1, 2], [2, 1]])
    best = None
    for shift in range(12):
        D, wp = librosa.sequence.dtw(X=np.roll(M, shift, axis=0), Y=A, metric="cosine", step_sizes_sigma=steps,
                                     weights_add=np.zeros(3), weights_mul=np.ones(3))
        cost = D[-1, -1]  # the same closed-end path that is written below
        if best is None or cost < best[0]:
            best = (cost, shift, wp[::-1])
    cost, shift, wp = best
    # The score's time (all verses after one another) to the recording's, one value per score time, never back.
    score_t, rec_t = wp[:, 0] / FPS, wp[:, 1] / FPS
    u, idx = np.unique(score_t, return_inverse=True)
    r = np.maximum.accumulate(np.bincount(idx, rec_t) / np.bincount(idx))
    at = lambda t: float(np.interp(t, u, r))
    transpose = shift if shift <= 6 else shift - 12
    print(f"cost per frame {cost / M.shape[1]:.3f}; sung {transpose:+d} semitones from the printed key")

    points = [[round(max(0.0, at(s + k * dur) - a.lead), 3), m, b] for k in range(a.verses) for s, m, b in timing["points"]]
    out = {"version": 1, "measures": timing["measures"], "duration": round(duration, 3), "points": points,
           "song_prefix": a.song_prefix}
    json.dump(out, open(os.path.join(a.out, "timing.json"), "w"))
    bars = [p[0] for p in points if p[2] == 0.0]
    lengths = list(np.diff(bars)) + [at(a.verses * dur) - a.lead - bars[-1]]  # the last bar runs to the song's end
    print("bar lengths (s):", " ".join(f"{x:.2f}" for x in lengths))

    click = np.zeros_like(y)
    n = int(0.03 * SR)
    tick = np.sin(2 * np.pi * 2000 * np.arange(n) / SR) * np.hanning(n) * 0.5
    for t in bars:
        i = int(t * SR)
        click[i:i + n] += tick[: max(0, len(click) - i)]
    soundfile.write(os.path.join(a.out, "check.wav"), np.stack([y, y * 0.6 + click], 1), SR)
    print(f"wrote {a.out}: audio.mp3 ({duration:.1f} s), timing.json, check.wav")


if __name__ == "__main__":
    main()
