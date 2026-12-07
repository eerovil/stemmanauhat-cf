# Concert recordings

A choir's own concert recording of a song can play as one more sound in the player
(Säädöt › Ääni), with the score following it (eerovil/eeron-omat-taskit#344). Never on the open list.

Every recording, cut and timing file is the choir's data. Keep them outside this repository.

## 1. Cut and line up

```sh
python3 -m venv ~/.local/share/stemmanauhat/align-venv
~/.local/share/stemmanauhat/align-venv/bin/pip install -r scripts/recordings/requirements.txt
~/.local/share/stemmanauhat/align-venv/bin/python scripts/recordings/align.py \
  --concert <concert audio> --start <s> --end <s> --verses <n> \
  --song <folder with the live version's score.mid and timing.json> \
  --song-prefix songs/<choir>/<slug>/<version>/ --out <folder>
```

`--start` and `--end` are seconds into the concert: put them in the pauses around the song, not on its first and last notes (it warns when a cut starts or ends on singing). A line starting `ASK:` means the pause the cut starts or ends in is shorter than 1.5 s (from the last singing on one side to the first on the other): it may be a breath inside the song, with more of it past the cut, or the next song starts at once. Do not publish it: ask Eero which it is; `--verses` is how many times the printed
music is sung. It also needs `ffmpeg`. Its tests use made-up audio only:
`~/.local/share/stemmanauhat/align-venv/bin/python -m unittest scripts/recordings/test_align.py`. Quiet at either end is fine: the score starts where the
singing starts. Applause at either end is left out too: it is told from singing by its
flat, noise-like sound. With more than one verse, each verse is lined up on its
own between the pauses the choir takes between them; it prints where it found the singing and
each verse, or says it lined them up together when a pause was missing. Rests where the whole
choir is silent are matched to quiet in the recording, which keeps a song sung almost as speech
on track. The score is first stretched to the sung length, so a song sung much slower or
faster than its marking still lines up. It prints the key the choir sang in and every bar's length: a bar much longer or
shorter than its neighbours is a pause or a bad match. Listen to `check.wav`: the clicks on the
right channel should fall on the bar lines.

It also asks (`ASK:`) when the line-up itself looks wrong, and then the cut is not published
before Eero has listened to it:

- a bar got almost no time, or over three times its share, at the song's own speed: the score met
  nothing there that fits. An intro the score lacks is the usual cause; give `--sung-from <seconds
  into the cut>` where the singing starts. A verse's last bar is left out of this check: it may hold
  the pause before the next verse, or the cut's end clips its held note.
- 4 bars or more in a row ran over 1.5 times faster or slower than the song's own speed: a choir
  keeps its speed from bar to bar, but a score stretched over music it lacks does not (a missing
  repeat, a wrong `--verses`, a wrong cut). On the cuts Eero confirmed, the right ones had at most
  2 such bars in a row and the wrong ones 6 to 11 (eerovil/eeron-omat-taskit#344). A real tempo
  change the score does not have is asked about too. Both name the verse, the site's bar number
  and the time in the cut.

`publish-recording.sh` refuses a cut whose timing.json says `ASK:`. Once Eero has listened and says
it is right, publish it with `--asked` at the end.

What the run found (the cost, the key, where the singing is, every bar's length and the lines it
printed) is kept in the cut's timing.json under `check`, so a later look needs no new run.

`--song-prefix` is the R2 folder the score came from (`songs.prefix`); it goes into the cut's
timing.json, and publishing refuses a cut lined up with another version than the one live then.
Line it up with the version live now. Republishing the song hides its recordings until each is
lined up and published again, because its bars may have changed.

## 2. Publish

```sh
./scripts/recordings/publish-recording.sh [--local] <choir> <slug> <id> "<name>" <YYYY-MM-DD|-> <folder>
```

`<id>` names the concert (`kevatkonsertti-2026`); `<name>` is what the Ääni button says. The
files go to `recordings/<choir>/<slug>/<id>/<content hash>/`, then one row in `recordings`
points at them. Publishing the same id again replaces the row. Both are read back. The old
cut's files stay in R2; nothing here deletes.
