"""A made-up concert recording of the two-part song (eeron-omat-taskit#344), for the tests.

audio.mp3 is 22 s of one sine tone; timing.json has a 1 s lead-in and the song's four bars sung
twice (two verses), 2.5 s a bar. Run from the repo root.
"""
import json
import subprocess

OUT = "tests/fixtures/concert"
points = []
t = 1.0
for verse in range(2):
    for measure in range(4):
        for beat in range(5):
            points.append([round(t + beat * 0.625, 3), measure, float(beat)])
        t += 2.5
with open(f"{OUT}/timing.json", "w") as f:
    json.dump({"version": 1, "measures": 4, "duration": 22.0, "points": points}, f)
subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:duration=22",
                "-ac", "1", "-ar", "22050", "-b:a", "32k", f"{OUT}/audio.mp3"], check=True)
