/**
 * Concert recordings as another sound for a song (eerovil/eeron-omat-taskit#344): which ones a
 * song lists, and which files the recording route serves. Only for a private choir: a concert
 * is the choir's own, not for the open list.
 */

/** The files a recording has; the route serves nothing else. */
export const RECORDING_FILES = new Set(["audio.mp3", "timing.json"]);

export interface RecordingRow {
  id: string;
  name: string;
  recorded_on: string | null;
  song_prefix: string;
  prefix: string;
  content: string;
  duration: number;
  published_at: string;
}

/** A recording as the song's page reads it. */
export interface Recording {
  id: string;
  name: string;
  recordedOn: string | null;
  duration: number;
  /** Where its files are: the content hash is in the address, so a new cut is a new URL. */
  base: string;
}

/**
 * The recordings to list for a song: only those lined up with the version published now, since
 * their bars are that version's. Newest concert first: by its date, or when it has none (the date
 * is optional, Eero 2026-12-06) by when it was published; the same day, the later published first.
 */
export function listedRecordings(rows: RecordingRow[], choir: string, slug: string, songPrefix: string): Recording[] {
  return rows
    .filter((r) => r.song_prefix === songPrefix && r.prefix.endsWith(`/${r.content}/`))
    .sort((a, b) => (b.recorded_on ?? b.published_at).localeCompare(a.recorded_on ?? a.published_at)
      || b.published_at.localeCompare(a.published_at))
    .map((r) => ({
      id: r.id, name: r.name, recordedOn: r.recorded_on, duration: r.duration,
      base: `/recordings/${[choir, slug, r.id, r.content].map(encodeURIComponent).join("/")}/`,
    }));
}

/**
 * Whether a recording's file may be served: the row has this content, it was lined up with the
 * song version live now, and the file is one of a recording's. A public choir is refused before
 * this is asked.
 */
export function servable(row: Pick<RecordingRow, "song_prefix" | "content"> | null, songPrefix: string | null,
  content: string, file: string): boolean {
  return row !== null && songPrefix !== null && row.content === content && row.song_prefix === songPrefix
    && RECORDING_FILES.has(file);
}
