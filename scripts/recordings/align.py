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

The score starts where the singing starts, not at the cut's start: a quiet lead-in would
otherwise be matched to the first notes and set them moving early. With more than one verse,
each verse is lined up on its own between the breaths the choir takes between them, so the
score waits through the pause (eeron-omat-taskit#344: Kevätsointuja ran on into the next verse).
When no such pause shows near where a verse should end, the verses are lined up together.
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
# How loud (dB under the cut's loudest moment) counts as singing; the breaths between verses
# measured -32 to -47 dB on Kevätkonsertti 2025, the singing above -25.
QUIET_DB = -30
APPLAUSE_FLATNESS = 0.06
APPLAUSE_MIN = 1.5  # seconds
QUIET_MIN = 0.4   # seconds of quiet that make a pause between verses
# Seconds of pause expected between two songs. On three concerts' 45 cuts the pause after a
# song's end measured 2.0 s or more, except where the next song started at once (0.1 s); a cut
# that stopped after the first of three rounds of a song had 0.6 s (Es ist ein Ros, Eero #344).
PAUSE_MIN = 1.5
LOOK = 8.0  # seconds read past each end of the cut to find that pause
SILENCE_WEIGHT = 0.7  # 0.7 and 1.5 gave the same path on Ankarata
MAX_FRAMES = 6000  # one DTW of more than this many frames a side is pooled down: its matrices
                   # grow with the square, and an 8-minute song needed about 4 GB at full rate


def smooth(chroma: np.ndarray, width: int = 9) -> np.ndarray:
    """A little smoothing over time, so the cosine cost is not jumpy."""
    out = np.apply_along_axis(lambda r: np.convolve(r, np.ones(width) / width, "same"), 1, chroma)
    return librosa.util.normalize(out, norm=2, axis=0)


def pool(chroma: np.ndarray, k: int) -> np.ndarray:
    """Every k frames averaged into one."""
    if k == 1:
        return chroma
    n = chroma.shape[1] // k * k
    return chroma[:, :n].reshape(chroma.shape[0], -1, k).mean(axis=2)


def quiet_runs(y: np.ndarray, ref_from: tuple[int, int] | None = None) -> tuple[np.ndarray, np.ndarray, float]:
    """Where the cut is quiet and where it is applause, in 0.1 s frames, and the frame length.

    Applause is noise: its spectrum is flat. Over a second, its flatness measured 0.075-0.13 on
    three concerts, where singing stayed under 0.04 nineteen times in twenty. Applause as loud as
    the singing otherwise passed for singing, and the score started with it (Eero, #344)."""
    step = SR // 10
    rms = librosa.feature.rms(y=y, frame_length=2 * step, hop_length=step)[0]
    flat = librosa.feature.spectral_flatness(y=y, n_fft=4096, hop_length=step)[0][:len(rms)]
    smooth_flat = np.convolve(flat, np.ones(10) / 10, "same")
    # The second's average spills half a second into the singing next to it (silence is flat too),
    # so a frame that is itself clearly tonal is never applause.
    applause = runs_of(smooth_flat > APPLAUSE_FLATNESS, APPLAUSE_MIN * 10) & (flat > APPLAUSE_FLATNESS / 2)
    # Measured against the loudest singing (in the frames ref_from, when given).
    lo, hi = ref_from or (0, len(rms))
    r, clap = rms[lo:hi], applause[lo:hi]
    ref = r[~clap].max() if (~clap).any() else (r.max() if len(r) else rms.max())
    db = 20 * np.log10(rms / (ref + 1e-12) + 1e-12)
    return db < QUIET_DB, applause, step / SR


def pauses_around(concert: str, start: float, end: float) -> tuple[float | None, float | None]:
    """The pause around the cut's start and around its end, in seconds: from the last singing
    before the cut's first singing to it, and from the cut's last singing to the next. None where no
    singing comes within LOOK seconds outside the cut. Singing is half a second of sound, measured
    against the cut's own loudest singing, so a cough or a much louder song next to it changes
    nothing."""
    s0 = max(0.0, start - LOOK)
    raw = subprocess.run(["ffmpeg", "-loglevel", "error", "-ss", str(s0), "-t", str(end + LOOK - s0), "-i", concert,
                          "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    dt = 0.1  # quiet_runs' frame
    a, b = int(round((start - s0) / dt)), int(round((end - s0) / dt))
    quiet, applause, dt = quiet_runs(np.frombuffer(raw, np.float32), ref_from=(a, b))
    sing = np.flatnonzero(runs_of(~(quiet | applause), 5))
    inside, before, after = sing[(sing >= a) & (sing < b)], sing[sing < a], sing[sing >= b]
    if not len(inside):
        return None, None
    return ((inside[0] - before[-1]) * dt if len(before) else None,
            (after[0] - inside[-1]) * dt if len(after) else None)


def runs_of(mask: np.ndarray, n: float) -> np.ndarray:
    """mask kept only where it holds for n frames or more in a row."""
    out, i = np.zeros_like(mask), 0
    while i < len(mask):
        j = i
        while j < len(mask) and mask[j] == mask[i]:
            j += 1
        if mask[i] and j - i >= n:
            out[i:j] = True
        i = j
    return out


def sung_span(quiet: np.ndarray, dt: float) -> tuple[float, float]:
    """The first and last moment of singing."""
    loud = np.flatnonzero(runs_of(~quiet, 5))  # half a second of sound, not one blip
    if len(loud) == 0:
        return 0.0, len(quiet) * dt
    return loud[0] * dt, (loud[-1] + 1) * dt


def verse_spans(quiet: np.ndarray, dt: float, start: float, end: float, verses: int) -> list[tuple[float, float]]:
    """Each verse's start and end: split at the quiet run nearest where each verse should end, if
    every one has one within a fifth of a verse; else one span for all of them."""
    if verses == 1:
        return [(start, end)]
    runs, i = [], 0
    while i < len(quiet):
        if quiet[i]:
            j = i
            while j < len(quiet) and quiet[j]:
                j += 1
            if (j - i) * dt >= QUIET_MIN and i * dt > start and j * dt < end:
                runs.append((i * dt, j * dt))
            i = j
        else:
            i += 1
    length = (end - start) / verses
    cuts = []
    for k in range(1, verses):
        want = start + k * length
        near = [r for r in runs if abs((r[0] + r[1]) / 2 - want) < length / 5]
        if not near:
            print(f"no pause near verse {k + 1}'s start ({want:.1f} s): the verses are lined up together")
            return [(start, end)] * 1
        cuts.append(min(near, key=lambda r: abs((r[0] + r[1]) / 2 - want)))
    edges = [start] + [c for r in cuts for c in r] + [end]
    return [(edges[2 * k], edges[2 * k + 1]) for k in range(verses)]


def stretch(m: np.ndarray, n: int) -> np.ndarray:
    """m resampled to n frames along time."""
    src = np.linspace(0, m.shape[1] - 1, n)
    return np.stack([np.interp(src, np.arange(m.shape[1]), row) for row in m])


def with_silence(chroma: np.ndarray, silent: np.ndarray) -> np.ndarray:
    """The chroma with a 13th row for silence: where the whole choir rests in the score, the
    recording must be quiet too. In a song sung almost as speech the chroma alone drifted 14 s
    off in Ankarata sotaa viinaa vastaan (eeron-omat-taskit#344); with the rests 1-3 s."""
    n = min(chroma.shape[1], len(silent))
    c = librosa.util.normalize(chroma[:, :n] + 1e-6, norm=2, axis=0)
    return np.vstack([c * (1 - silent[:n]), SILENCE_WEIGHT * silent[:n]])


def line_up(A: np.ndarray, M: np.ndarray, shift: int | None):
    """The cheapest path between the score's chroma M and the recording's A, as a map from score
    frames to recording frames; with shift None every transposition is tried."""
    steps = np.array([[1, 1], [1, 2], [2, 1]])
    best = None
    for sh in range(12) if shift is None else [shift]:
        X = M.copy()
        X[:12] = np.roll(M[:12], sh, axis=0)  # the pitch classes only, not the silence row
        D, wp = librosa.sequence.dtw(X=X, Y=A, metric="cosine", step_sizes_sigma=steps,
                                     weights_add=np.zeros(3), weights_mul=np.ones(3))
        cost = D[-1, -1]  # the same closed-end path that is used
        if best is None or cost < best[0]:
            best = (cost, sh, wp[::-1])
    return best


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
    if a.verses < 1:
        ap.error("--verses must be 1 or more")
    os.makedirs(a.out, exist_ok=True)
    length = a.end - a.start
    mp3 = os.path.join(a.out, "audio.mp3")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-ss", str(a.start), "-t", str(length), "-i", a.concert,
                    "-ac", "2", "-b:a", "160k", mp3], check=True)
    y, _ = librosa.load(mp3, sr=SR)
    duration = len(y) / SR

    quiet, applause, dt = quiet_runs(y)
    sung_from, sung_to = sung_span(quiet | applause, dt)
    spans = verse_spans(quiet, dt, sung_from, sung_to, a.verses)
    print(f"singing {sung_from:.1f}-{sung_to:.1f} s; " + ", ".join(f"{s:.1f}-{e:.1f}" for s, e in spans))
    # A cut that starts or ends while the choir sings has lost its first or last notes (Finlandia's
    # "Oi", Eero #344): the quiet and applause around a song are left out anyway, so cut wider.
    # Any sound in its first or last 0.3 s counts, even a short pickup; a cut with no singing at all
    # says that instead.
    calm, edge = quiet | applause, int(round(0.3 / dt))
    if calm.all():
        print("no singing found in the cut")
    else:
        if not calm[:edge].all():
            print("the cut starts while the choir sings: start it earlier, in the pause before the song")
        ends_calm = calm[-edge:].all()
        if not ends_calm:
            print("the cut ends while the choir sings: end it later, in the pause after the song")
        # Singing right outside a cut that starts and ends in a pause: the pause may be a breath
        # inside the song, with a verse or refrain more past it, and the score then goes wrong at
        # the end (Es ist ein Ros, Eero #344). Or the next song starts at once. Only a person who
        # knows the song can tell which.
        before, after = pauses_around(a.concert, a.start, a.end)
        if calm[:edge].all() and before is not None and before < PAUSE_MIN:
            print(f"ASK: only a {before:.1f} s pause between singing before the cut and its first singing: the "
                  "song may start earlier, or the one before ends right there. Ask Eero before publishing.")
        if ends_calm and after is not None and after < PAUSE_MIN:
            print(f"ASK: only a {after:.1f} s pause between the cut's last singing and singing after the cut: the "
                  "song may go on (a verse or refrain more), or the next one starts at once. Ask Eero before publishing.")

    # + 1e-6 (in with_silence): a silent frame would otherwise give a NaN cost and hide the best key
    rms = librosa.feature.rms(y=y, hop_length=HOP)[0]
    # Measured against the loudest singing, as in quiet_runs: loud applause would make quiet singing look like a rest.
    clapping = applause[np.minimum((np.arange(len(rms)) * HOP / SR / dt).astype(int), len(applause) - 1)]
    ref = rms[~clapping].max() if (~clapping).any() else rms.max()
    db = 20 * np.log10(rms / (ref + 1e-12) + 1e-12)
    quiet_a = np.clip((-20 - db) / 15, 0, 1)  # 0 at -20 dB under the loudest moment, 1 at -35
    A_all = with_silence(librosa.feature.chroma_cqt(y=y, sr=SR, hop_length=HOP), quiet_a)
    pm = pretty_midi.PrettyMIDI(os.path.join(a.song, "score.mid"))
    timing = json.load(open(os.path.join(a.song, "timing.json")))
    dur = timing["duration"]
    frames = int(round(dur * FPS))
    M1 = pm.get_chroma(fs=FPS)[:, :frames]
    M1 = np.pad(M1, ((0, 0), (0, max(0, frames - M1.shape[1]))))
    roll = pm.get_piano_roll(fs=FPS)[:, :frames]
    rests = np.pad((roll.sum(axis=0) == 0).astype(float), (0, max(0, frames - roll.shape[1])), constant_values=1)
    M1 = with_silence(M1, rests)
    # The score's own rests before its first and after its last note: the singing starts and ends
    # on notes, so those rests are left out of the line-up and put before and after it.
    sounding = np.flatnonzero(rests == 0)
    head, tail = (int(sounding[0]), frames - 1 - int(sounding[-1])) if len(sounding) else (0, 0)

    # Each span holds one verse, or all of them; the first span picks the key for the rest.
    per = a.verses // len(spans)
    maps, shift, cost_sum, cost_frames = [], None, 0.0, 0
    for n, (s0, e0) in enumerate(spans):
        A = A_all[:, int(s0 * FPS):int(e0 * FPS)]
        # Every span starts and ends on sung notes, so each leaves out the score's rests at its ends.
        lead, end = head, per * frames - tail
        M = np.tile(M1, per)[:, lead:end]
        # The score stretched to the sung length first: the path's steps allow only half or double
        # speed around that, and a choir may sing a song much slower or faster than its marking
        # (Jouluyö, juhlayö took 2.6 times the score's time, Eero 2026-12-06).
        f = A.shape[1] / M.shape[1]
        M = stretch(M, A.shape[1])
        k = max(1, -(-A.shape[1] // MAX_FRAMES))
        A, M = smooth(pool(A, k), max(3, 9 // k)), smooth(pool(M, k), max(3, 9 // k))
        cost, shift, wp = line_up(A, M, shift)
        cost_sum, cost_frames = cost_sum + cost, cost_frames + M.shape[1]
        # The score's time to the recording's, one value per score time, never back.
        score_t, rec_t = (lead + wp[:, 0] * k / f) / FPS, s0 + wp[:, 1] * k / FPS
        u, idx = np.unique(score_t, return_inverse=True)
        r = np.maximum.accumulate(np.bincount(idx, rec_t) / np.bincount(idx))
        r[0] = s0  # the first note where the singing starts
        # The rests left out go into the quiet before and after, at the span's own speed, but never
        # past the span before or after it (or the cut's ends): a short pause squeezes them.
        floor = spans[n - 1][1] if n else 0.0
        ceil = spans[n + 1][0] if n + 1 < len(spans) else duration
        maps.append([u, r, lead / FPS, end / FPS, f, floor, ceil])
    # Between two spans, one verse's closing rests and the next one's opening rests share the
    # pause: split it in proportion to what each wants, so the score never runs back in time
    # (Suomalainen rukous, an 11 s opening rest and a 1.5 s pause, eeron-omat-taskit#344).
    for n in range(len(maps) - 1):
        e0, s1 = spans[n][1], spans[n + 1][0]
        want_tail, want_head = tail / FPS * maps[n][4], head / FPS * maps[n + 1][4]
        if want_tail + want_head > 0:
            maps[n][6] = maps[n + 1][5] = e0 + (s1 - e0) * want_tail / (want_tail + want_head)

    def at(verse: int, s: float) -> float:
        """Score time s in verse (counted from 0) in recording seconds. The verse is given, not
        worked out from the time: the end of one verse and the start of the next share a time."""
        i = min(verse // per, len(maps) - 1)
        u, r, lo, hi, f, floor, ceil = maps[i]
        t = s + (verse - i * per) * dur
        if t < lo:
            return max(floor, r[0] - (lo - t) * f)
        if t > hi:
            return min(ceil, max(r[-1], r[0]) + (t - hi) * f)
        return float(np.interp(t, u, r))

    transpose = shift if shift <= 6 else shift - 12
    print(f"cost per frame {cost_sum / cost_frames:.3f}; sung {transpose:+d} semitones from the printed key")

    points = [[round(max(0.0, at(k, s) - a.lead), 3), m, b] for k in range(a.verses) for s, m, b in timing["points"]]
    out = {"version": 1, "measures": timing["measures"], "duration": round(duration, 3), "points": points,
           "song_prefix": a.song_prefix}
    json.dump(out, open(os.path.join(a.out, "timing.json"), "w"))
    bars = [p[0] for p in points if p[2] == 0.0]
    lengths = list(np.diff(bars)) + [at(a.verses - 1, dur) - a.lead - bars[-1]]  # the last bar runs to the song's end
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
