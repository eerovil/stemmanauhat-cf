# Concert recordings

A choir's own concert recording of a song can play as one more sound in the player
(Säädöt › Ääni), with the score following it (eerovil/eeron-omat-taskit#344). Never on the open list.

Every recording, cut and timing file is the choir's data. Keep them outside this repository.

Finding the songs in a concert and lining a cut up with its score is done in song-app
(eerovil/musescore-choir-plugins): [the steps](https://github.com/eerovil/musescore-choir-plugins/blob/main/docs/recording-to-score.md) and
[`align.py` in detail](https://github.com/eerovil/musescore-choir-plugins/blob/main/docs/guide/recording-line-up.md). Only the publishing is here.

## Publish

`<folder>` is what `align.py` wrote: `audio.mp3` and `timing.json`.

```sh
./scripts/recordings/publish-recording.sh [--local] <choir> <slug> <id> "<name>" <YYYY-MM-DD|-> <folder> [--asked]
```

`<id>` names the concert (`kevatkonsertti-2026`); `<name>` is what the Ääni button says. The
files go to `recordings/<choir>/<slug>/<id>/<content hash>/`, then one row in `recordings`
points at them. Publishing the same id again replaces the row. Both are read back. The old
cut's files stay in R2; nothing here deletes.

It refuses a cut whose timing.json says `ASK:` (the line-up itself looked wrong). Once Eero has listened and
says it is right, publish it with `--asked` at the end.

It also refuses a cut lined up with another version of the score than the one live now (`--song-prefix` of
`align.py`, the song's `songs.prefix`). Republishing a song hides its recordings until each is lined up and
published again, because its bars may have changed.
