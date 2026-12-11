-- Concert recordings as another sound for a song (eerovil/eeron-omat-taskit#344). One row is
-- one song cut from one concert. Its files (audio.mp3, and timing.json in recording seconds)
-- live in R2 under `prefix`, a folder named by the content's
-- hash, so a fixed cut is a new address and the year-long cache never serves the old one.
-- `song_prefix` is the song version the recording was lined up with: the bars in timing.json
-- are that version's, so a republished song hides the recording until it is lined up again.
-- `id` is the concert's slug ("kevatkonsertti-2026"). The open list
-- (choir 'public') has a row only for a recording published there on purpose, with files of its
-- own (stemmanauhat-cf#204).
CREATE TABLE recordings (
  choir TEXT NOT NULL,
  slug TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,            -- the concert's name as the Ääni choice shows it
  recorded_on TEXT,              -- YYYY-MM-DD, when known
  song_prefix TEXT NOT NULL,     -- songs.prefix the timing was made against
  prefix TEXT NOT NULL,          -- recordings/<choir>/<slug>/<id>/<content>/
  content TEXT NOT NULL,         -- the hash of the files, the last folder of prefix
  duration REAL NOT NULL,        -- seconds of audio.mp3
  published_at TEXT NOT NULL,
  PRIMARY KEY (choir, slug, id)
);
