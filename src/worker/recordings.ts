/**
 * Concert recordings as another sound for a song (eerovil/eeron-omat-taskit#344): which ones a
 * song lists, and which files the recording route serves. A concert is the choir's own: the open
 * list shows one only when it was published there on purpose, as a row and files of the open
 * list's own (`publish-recording.sh public … --open-list`, #204), never a private choir's.
 */

/** The open list's choir id (README): the only public choir that may have recordings. */
export const OPEN_LIST = "public";

/**
 * Whether a choir's recordings may be shown at all. A private choir's singers see theirs. Of the
 * choirs open to everyone only the open list has any, so opening a choir that was private does
 * not open its concerts with it.
 */
export function mayHaveRecordings(choir: string, choirPublic: boolean): boolean {
  return !choirPublic || choir === OPEN_LIST;
}

/** The one folder a row's files may be in: its own choir's, so no list ever serves another's. */
function ownFolder(choir: string, slug: string, id: string, content: string): string {
  return `recordings/${choir}/${slug}/${id}/${content}/`;
}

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
    .filter((r) => r.song_prefix === songPrefix && r.prefix === ownFolder(choir, slug, r.id, r.content))
    .sort((a, b) => (b.recorded_on ?? b.published_at).localeCompare(a.recorded_on ?? a.published_at)
      || b.published_at.localeCompare(a.published_at))
    .map((r) => ({
      id: r.id, name: r.name, recordedOn: r.recorded_on, duration: r.duration,
      base: `/recordings/${[choir, slug, r.id, r.content].map(encodeURIComponent).join("/")}/`,
    }));
}

/**
 * Whether a recording's file may be served: the row has this content, its files are in the folder
 * of the choir asked for, it was lined up with the song version live now, and the file is one of a
 * recording's. Who may ask (mayHaveRecordings, then the song's own access) is settled before this.
 */
export function servable(row: Pick<RecordingRow, "id" | "song_prefix" | "prefix" | "content"> | null,
  songPrefix: string | null, choir: string, slug: string, content: string, file: string): boolean {
  return row !== null && songPrefix !== null && row.content === content && row.song_prefix === songPrefix
    && row.prefix === ownFolder(choir, slug, row.id, content) && RECORDING_FILES.has(file);
}
