# Concert recordings

A choir's own concert recording of a song can play as one more sound in the player
(Säädöt › Ääni), with the score following it (eerovil/eeron-omat-taskit#344). A concert is the
choir's own, so its recordings are on that choir's list only. The open list gets one only when it is published
there on purpose (see "The open list").

Every recording, cut and timing file is the choir's data. Keep them outside this repository.

Finding the songs in a concert and lining a cut up with its score is done in song-app
(eerovil/musescore-choir-plugins): [the steps](https://github.com/eerovil/musescore-choir-plugins/blob/main/docs/recording-to-score.md) and
[`align.py` in detail](https://github.com/eerovil/musescore-choir-plugins/blob/main/docs/guide/recording-line-up.md). Only the publishing is here.

## Publish

`<folder>` is what `align.py` wrote: `audio.mp3` and `timing.json`.

```sh
./scripts/recordings/publish-recording.sh [--local] <choir> <slug> <id> "<name>" <YYYY-MM-DD|-> <folder> [--asked] [--open-list]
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

## The open list

Everyone can hear what is on the open list, signed in or not. Publish a recording there only when Eero has
asked for that one recording, one at a time:

```sh
./scripts/recordings/publish-recording.sh public <slug> <id> "<choir>, <concert>" <YYYY-MM-DD> <folder> --open-list
```

- Choir `public` is refused without `--open-list`, and `--open-list` is refused with any other choir.
- It makes a row and files of the open list's own (`recordings/public/…`). The choir's own recordings of the
  same song stay on the choir's list: the site never serves one list's recording through another.
- Name the choir in `<name>`: on the open list nothing else says who sings.
- The song must be on the open list in the version the cut was lined up with.
