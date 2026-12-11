"""Writes tests/fixtures/verses/: a made-up song of three verses for the words under the score
(eerovil/stemmanauhat-cf#206), and tests/fixtures/verses-concert/timing.json, a recording of it.

Tenori (voice 1) and Basso (voice 2) share a staff. 2/4 at 120 bpm, so a bar is one second.
Played 1 2 3, 1 2 3, 1 2 4 5 6:
  bars 1-2  repeated, three lines of words for Tenori; bar 2's are one word over its two notes,
            with a dash between, each line's at its own place
  bar 3     first and second ending, two lines
  bar 4     third ending: one line, numbered 3
  bar 5     the chorus, both parts sing: Tenori's one line is numbered 1 and Basso's 2
  bar 6     played once but with two lines of words: both must show
Each syllable names its bar and line ("b1v2"), Basso's its bar ("basso5").
The recording has a 1 s lead-in and sings it all twice, 0.9 s a bar; it plays the concert
fixture's audio (22 s). The sung parts are tones.
Run from the repo root: python3 tests/fixtures/make-verses.py
"""
import json
import struct
import subprocess

OUT = "tests/fixtures/verses"
BEATS = 2
MIDI_DIV = 480
ORDER = [1, 2, 3, 1, 2, 3, 1, 2, 4, 5, 6]
PARTS = [{"name": "Tenori", "staff": 0, "voices": [1]}, {"name": "Basso", "staff": 0, "voices": [2]}]
PITCH = {"Tenori": ("A", 3, 57), "Basso": ("D", 3, 50)}
TENOR_LINES = {1: [1, 2, 3], 2: [1, 2, 3], 3: [1, 2], 4: [3], 5: [1], 6: [1, 2]}


def note(name, lyrics, syllabic="single"):
    step, octave, _ = PITCH[name]
    voice, stem = (1, "up") if name == "Tenori" else (2, "down")
    words = "".join(f'<lyric number="{n}"><syllabic>{syllabic}</syllabic><text>{t}</text></lyric>' for n, t in lyrics)
    return (f"<note><pitch><step>{step}</step><octave>{octave}</octave></pitch><duration>1</duration>"
            f"<voice>{voice}</voice><type>quarter</type><stem>{stem}</stem>{words}</note>")


def barline(side, style="", ending="", repeat=""):
    return f'<barline location="{side}">{style}{ending}{repeat}</barline>'


LEFT = {
    1: barline("left", "<bar-style>heavy-light</bar-style>", repeat='<repeat direction="forward"/>'),
    3: barline("left", ending='<ending number="1, 2" type="start"/>'),
    4: barline("left", ending='<ending number="3" type="start"/>'),
}
RIGHT = {
    3: barline("right", "<bar-style>light-heavy</bar-style>", '<ending number="1, 2" type="stop"/>',
               '<repeat direction="backward" times="3"/>'),
    4: barline("right", ending='<ending number="3" type="stop"/>'),
}

bars = []
for bar in range(1, 7):
    attributes = ('<attributes><divisions>1</divisions><key><fifths>0</fifths></key>'
                  f'<time><beats>{BEATS}</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line>'
                  '<clef-octave-change>-1</clef-octave-change></clef></attributes>'
                  '<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit>'
                  '<per-minute>120</per-minute></metronome></direction-type><sound tempo="120"/></direction>'
                  ) if bar == 1 else ""
    # Bar 2: one word over both notes, its second syllable as long as the line's number, so each
    # line's dash is at its own place.
    upper = "".join(note("Tenori", [(n, f"b{bar}v{n}" if beat == 0 else "w" * n) for n in TENOR_LINES[bar]],
                         ("begin", "end")[beat] if bar == 2 else "single") for beat in range(BEATS))
    lower = "".join(note("Basso", [(2, f"basso{bar}")] if bar == 5 else []) for _ in range(BEATS))
    bars.append(f'<measure number="{bar}">' + LEFT.get(bar, "") + attributes + upper
                + f"<backup><duration>{BEATS}</duration></backup>" + lower + RIGHT.get(bar, "") + "</measure>")
open(f"{OUT}/score.musicxml", "w").write(
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" '
    '"http://www.musicxml.org/dtds/partwise.dtd">\n'
    '<score-partwise version="3.1"><work><work-title>Säkeistöt</work-title></work><part-list>'
    '<score-part id="P1"><part-name>Tenori/Basso</part-name></score-part></part-list><part id="P1">'
    + "".join(bars) + "</part></score-partwise>\n")


def timing(path, order, start, beat_seconds, duration):
    points = [[round(start + (i * BEATS + beat) * beat_seconds, 3), bar - 1, float(beat)]
              for i, bar in enumerate(order) for beat in range(BEATS + 1)]
    json.dump({"version": 1, "measures": 6, "duration": duration, "points": points}, open(path, "w"))


DURATION = float(len(ORDER))
timing(f"{OUT}/timing.json", ORDER, 0.0, 0.5, DURATION)
timing("tests/fixtures/verses-concert/timing.json", ORDER * 2, 1.0, 0.45, 22.0)


def vlq(n):
    out = [n & 0x7F]
    n >>= 7
    while n:
        out.insert(0, (n & 0x7F) | 0x80)
        n >>= 7
    return bytes(out)


def track(events):
    data = b"".join(vlq(d) + e for d, e in events) + b"\x00\xff\x2f\x00"
    return b"MTrk" + struct.pack(">I", len(data)) + data


tracks = [track([(0, b"\xff\x51\x03" + (500000).to_bytes(3, "big")), (0, b"\xff\x58\x04\x02\x02\x18\x08")])]
for channel, part in enumerate(PARTS):
    name = part["name"]
    pitch = PITCH[name][2]
    events = [(0, b"\xff\x03" + vlq(len(name)) + name.encode()),
              (0, bytes([0xC0 | channel, 0])), (0, bytes([0xB0 | channel, 7, 100]))]
    for _ in range(len(ORDER) * BEATS):
        events += [(0, bytes([0x90 | channel, pitch, 80])), (MIDI_DIV, bytes([0x80 | channel, pitch, 0]))]
    tracks.append(track(events))
open(f"{OUT}/score.mid", "wb").write(b"MThd" + struct.pack(">IHHH", 6, 1, len(tracks), MIDI_DIV) + b"".join(tracks))

json.dump({"slug": "sakeistot", "title": "Säkeistöt", "choir": "naiskuoro", "version": "20261009T120000Z",
           "score": "score.musicxml", "timing": "timing.json", "parts": PARTS, "duration": DURATION,
           "midi": "score.mid"}, open(f"{OUT}/manifest.json", "w"), indent=1, ensure_ascii=False)
for i, (name, hertz) in enumerate([("Tenori", 220), ("Basso", 147)], 1):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", f"sine=frequency={hertz}:duration={DURATION}",
                    "-ac", "1", "-ar", "22050", "-b:a", "32k", f"{OUT}/parts/{i}-{name}.mp3"], check=True)
