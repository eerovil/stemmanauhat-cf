<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from "vue";
import {
  carriedSettings, hasSungParts, sungCredit, carrySettings, credits, getJson, loadMe, postJson, problemLabels, Refused, remembered, MAX_AUDIO_DELAY,
  rememberSong, songMemory, validRate, type FlagProblem, type Me, type MixMode, type Recording, type Song, type CarriedSettings, type SongMemory } from "../api";
import { useMicrophone } from "../player/microphone";
import { PitchTrace } from "../player/trace";
import Icon from "../components/Icon.vue";
import { lang, t, words } from "../i18n";
import { FilePlayer, wantsFilePlayback } from "../player/file-player";
import { MidiPlayer } from "../player/midi";
import { LockScreen } from "../player/lock-screen";
import { DEFAULT_PIVOT, OCTAVE_DB, type Pivot } from "../player/balance";
import type { SungPlayer } from "../player/sung";
import type { ConcertPlayer } from "../player/concert";
import { writtenKey, type Notes } from "../player/unison";
import { hintTime, mapLoop, mapTime } from "../player/timeline";
import { focusOf, keepChoirPart, partLabel, staffOf, startingPart, visibleStaves } from "../player/part";
import { SlidingPieces } from "../player/slide";
import { DEFAULT_OTHERS, gainOf } from "../player/mix";
import type { Score } from "../player/score";
import { playheadAt } from "../player/signature";
import { hiddenDockOffset, lineOffset } from "../player/vertical";
import { buildCurve, curveAt, DelayLine, JUMP_FRACTION, SmoothClock, StartAnchor, timeAfter, type ScrollCurve } from "../player/scroll";
import { barLengths, nearest, parseTiming, passesOf, positionAt, startsOf, timeOf, type Pass, type Timing } from "../player/timing";
import { AREA_PAD, barNear, dragTo, edgeSpeed, handleSpots, measuresOf, passOfMeasure, type Handle } from "../player/loop-handles";
import { checkWait, FIRST_LOOP_BARS, LOOP_CHECK_MAX, LoopGuard, loopFrom, moveEnd, spanOf, validLoop, wakeAfter, type Loop } from "../player/loop";
import { roundsAt, runStart, timesPlayed } from "../player/verses";
import { ListenTimer, SettleTimer, settingValue, track, type SettingName, type Settings } from "../track";
import { typesText } from "../no-zoom";
import { ZOOMS, nextZoom, pinchZoom, wheelPixels, wheelScale } from "../player/pinch";
import RefusedView from "./Refused.vue";

const props = defineProps<{ choir: string; slug: string }>();

const song = ref<Song | null>(null);
const me = ref<Me | null>(null);
const refused = ref<number | null>(null);
const loading = ref(true);
const failure = ref("");
/** What the loading message says while the piano loads. */
const loadingNote = ref("");
/** The piano is in (#187): the score shows before it, and Play waits for it. */
const soundReady = ref(false);

const myPart = ref(0);
const rate = ref(1);
const playing = ref(false);
/**
 * What a finger drag under way will do when it lands (play or stay paused), or null. The play
 * button shows this mid-drag; `playing` stays the sound itself, for the loop and the listen record.
 */
const scrubPlays = ref<boolean | null>(null);
const buttonPlaying = computed(() => scrubPlays.value ?? playing.value);
const now = ref(0);
const bar = ref(1);
const barCount = ref(1);
/** The gain each part plays at (shown to tests on the panel). */
const levels = ref<number[]>([]);
/** Whether sound is coming out (checked while playing). */
const sounding = ref(false);

/** How the voices are mixed: the four ways singers practise (Eero, 2026-10-10). */
const mode = ref<MixMode>("focus");
const others = ref(DEFAULT_OTHERS);
/** The four ways, with their words in the language shown now (src/client/i18n.ts). */
const MODES = computed((): { id: MixMode; label: string; hint: string }[] =>
  (["focus", "equal", "minus", "solo"] as const).map((id) => ({ id, ...t.value.modes[id] })));

/**
 * Two ways to see the score: "Kaikki" is every staff that fits, on one line
 * scrolling sideways under a fixed cursor like the old videos; "Oma" is your own
 * staff alone, wrapped into page lines like a part sheet, the page following.
 */
type StaffMode = "all" | "own";
const staffMode = ref<StaffMode>("all");
const singleLine = computed(() => staffMode.value === "all");
/**
 * The note size: a staff is always the same height on this device, however many
 * staves the song has and whichever view shows it (Eero, eerovil/stemmanauhat-cf#24).
 */
const zoom = ref(remembered.zoom());
/** Säädöt › Lisäasetukset › Äänen viive (#208): how late this device's sound is heard, in ms. */
const audioDelay = ref(remembered.audioDelay());
function setAudioDelay(ms: number) {
  audioDelay.value = ms;
  remembered.setAudioDelay(ms);
  // Turned off: nothing of the delay's own waits on, for now or for when it is turned on again.
  if (!ms) {
    startAnchor.clear();
    smoothClock.release();
    tailUntil = 0;
  }
}

const sheetOpen = ref(false);
const askPart = ref(false);
/** True on the very first ask for this song: a part has to be chosen. */
const firstAsk = ref(false);
const showHint = ref(false);

const scrollBox = ref<HTMLElement | null>(null);
/** The one-line view's pinned clef, key and time signature is drawn in here (player/pinned.ts). */
const signatureBox = ref<HTMLElement | null>(null);
/** As tall as the window with the phone's address bar shown (`100svh`). */
const smallViewport = ref<HTMLElement | null>(null);
const scoreBox = ref<HTMLElement | null>(null);
const cursor = ref<HTMLElement | null>(null);
const dock = ref<HTMLElement | null>(null);
const dockHeight = ref(0);
const dockObserver = new ResizeObserver(([entry]) => {
  dockHeight.value = entry ? (entry.target as HTMLElement).offsetHeight : 0;
});
/** A phone held sideways: a touch screen wider than tall and short (a tablet is taller; a computer has a mouse). */
const SIDEWAYS = "(orientation: landscape) and (max-height: 500px) and (pointer: coarse)";
const sidewaysQuery = window.matchMedia(SIDEWAYS);
const sideways = ref(sidewaysQuery.matches);
const onSideways = (e: MediaQueryListEvent) => { sideways.value = e.matches; };
sidewaysQuery.addEventListener("change", onSideways);
/**
 * On a phone held sideways the dock slides away while the song plays, so more staves fit, and comes
 * back on any pause (eeron-omat-taskit#346). A finger drag that will play on keeps it away.
 */
const dockHidden = computed(() => sideways.value && buttonPlaying.value && !sheetOpen.value && !askPart.value && !flagging.value);
/** The sung voices' credit must show whenever they play (AGENTS.md): a strip of its own while the dock is hidden. */
const creditStrip = computed(() => dockHidden.value && playerKind.value === "sung");
const CREDIT_STRIP = 21;
/** The bottom strip's measured height: the credit, the 3px line under it and the phone's safe area. */
const miniBar = ref<HTMLElement | null>(null);
const miniBarHeight = ref(0);
const miniBarObserver = new ResizeObserver(([entry]) => {
  miniBarHeight.value = entry ? (entry.target as HTMLElement).offsetHeight : 0;
});
watch(miniBar, (el, old) => { if (old) miniBarObserver.unobserve(old); if (el) miniBarObserver.observe(el); });
/** The room the dock takes at the bottom of the screen now: only the credit strip's while it is hidden. */
const dockRoom = computed(() => (dockHidden.value ? (creditStrip.value ? miniBarHeight.value || CREDIT_STRIP + 3 : 0) : dockHeight.value));
// "Oma": the line being sung may sit where the returning dock goes, so the next frame checks it again.
watch(dockHidden, () => { lastTop = -1; });

/** Where the sung note sits across the one-line view (pixels): right of the pinned signs, by zoom (signature.ts). */
function playheadX(width: number): number {
  const at = playheadAt(width, score?.signatureWidth() ?? 0);
  if (score) score.pinnedOn = at.pinned;
  return at.x;
}
const smoothClock = new SmoothClock();
const startAnchor = new StartAnchor();
/** The places the music was at, for the audio delay (#208). */
const delayLine = new DelayLine();
let lastHeard = -1;
/** Until when (ms) the score plays out the delayed end of a song that ended by itself. */
let tailUntil = 0;
/** Whether the score moves on with the music this frame: not while it waits for the delay. */
let scoreMoving = false;
/**
 * The time the singer sees: taps, drags, swipes and the loop's "here" go by it, so with an
 * audio delay they act on the bar on screen, not the one the sound has reached (#208).
 */
function seenTime(): number {
  if (!mixer) return 0;
  if (!mixer.running || !audioDelay.value) return mixer.time();
  return delayLine.read(performance.now() - audioDelay.value) ?? mixer.time();
}
let curve: ScrollCurve | null = null;
let curveVersion = -1;
/** Counts timeline switches, so the scrolling score's animation is made again for the new timing. */
let timelineGen = 0;

let mixer: MidiPlayer | FilePlayer | SungPlayer | ConcertPlayer | null = null;
/** Which player has the song (shown to tests on the dock). */
const playerKind = ref<"midi" | "file" | "sung" | "concert" | "">("");
/** The singer's choice when the song has sung parts: piano (the default) or the sung parts. */
const sound = ref<"piano" | "sung">("piano");
/**
 * Säädöt › Lisäasetukset (eerovil/stemmanauhat-cf#117), for the sung parts only: how many dB
 * an octave lower sings louder and the middle that stays as recorded (carried from song to
 * song), and each sung part's own volume (this song's).
 */
const lowLouder = ref(OCTAVE_DB);
const middle = ref<Pivot>(DEFAULT_PIVOT);
const volumes = ref<number[]>([]);
const MIDDLES = ["moment", "song", 60] as const;
/**
 * Whether every part has a sung MP3 (marked `sung`: rows from before #36 list piano
 * MP3s under the same names) and this browser can play them together.
 */
const hasSung = computed(() => {
  const parts = song.value?.parts ?? [];
  return !wantsFilePlayback() && hasSungParts(parts);
});
/**
 * Concert recordings of this song (eeron-omat-taskit#344): each is another Ääni choice, the
 * recording itself with its own timing. `concert` is the one chosen (null for the piano or the
 * singing), `playingConcert` the one playing once it has loaded.
 */
const recordings = computed(() => song.value?.recordings ?? []);
const concert = ref<string | null>(null);
const playingConcert = ref<Recording | null>(null);
const concertFailed = ref(false);
/** A switch to the piano or the singing that failed while another sound plays on: what to tell. */
const switchFailed = ref<"pianoFailed" | "singingFailedConcert" | null>(null);
/** Shown when a practice loop could not be carried to the other sound's timing, and was cleared. */
const loopCleared = ref(false);
/** The Ääni choice's value for a recording. */
const recSound = (r: Recording) => `rec:${r.id}`;
/**
 * Ääni › Konsertti plays this recording: the one last chosen, else the newest. A song can have
 * several (one per concert), picked from a list under the choice (Eero, 2026-12-06).
 */
const lastConcert = ref<string | null>(null);
const concertChoice = computed(() => recordings.value.find((r) => r.id === lastConcert.value) ?? recordings.value[0] ?? null);
const soundButtons = computed(() => 1 + (hasSung.value ? 1 : 0) + (recordings.value.length ? 1 : 0));
/** What the Ääni choice shows: what plays, not what was asked for (a sung load can fall back to the piano). */
const shownSound = computed((): string => {
  if (switching.value) return concert.value ? `rec:${concert.value}` : sound.value;
  if (playerKind.value === "concert" && playingConcert.value) return recSound(playingConcert.value);
  return playerKind.value === "sung" ? "sung" : "piano";
});
/** The tempo the music plays at: a recording always plays as it was sung. */
const playRate = computed(() => (playerKind.value === "concert" ? 1 : rate.value));
/** True while the player is being swapped for the other sound. */
const switching = ref(false);
/** Firefox on Android slides the one-line view as moving picture pieces (player/slide.ts). */
let pieces: SlidingPieces | null = null;
let score: Score | null = null;
/** The timing playing now: the score's, or a recording's (switchTimeline). */
let timing: Timing | null = null;
/** The score's own timing, which the piano and the singing play. */
let scoreTiming: Timing | null = null;
let scorePasses: Pass[] = [];
/** A recording's length while one plays; else the song's. */
const timelineDuration = ref<number | null>(null);
let frame = 0;
let lastTop = -1;
let lastBottom = 0;
let resizeTimer: number | undefined;
/** The window's height now, and before the resizes waiting in `resizeTimer` (0 if none wait). */
let windowHeight = 0;
let heightBefore = 0;
/** The width the score was last laid out for: only a new width needs a new layout. */
let laidOutWidth = 0;

const duration = computed(() => timelineDuration.value ?? song.value?.duration ?? 0);

/**
 * The practice loop (#147): Säädöt's Kertaus keeps playing a section of whole bars over and
 * over. The section is remembered for the song on this device; the song always opens with
 * the loop off, and one tap brings the remembered section back.
 */
const passes = ref<Pass[]>([]);
const loop = ref<Loop | null>(null);
const loopOn = ref(false);
/** The loop's start and end in song seconds, while it is on. */
const loopSpan = computed((): [number, number] | null =>
  loopOn.value && loop.value ? spanOf(passes.value, loop.value, duration.value) : null);
/** Sees the music reach the loop's end, past the player's stale reports after a seek. */
const loopGuard = new LoopGuard();
/** How many times the loop has started over (on the dock for tests: it changes with no frames drawn). */
const loopStarts = ref(0);

const traceSvg = ref<SVGSVGElement | null>(null);
const traceLayer = ref<SVGGElement | null>(null);
const traceHead = ref<SVGCircleElement | null>(null);
let scoreXml = "";
let trace: PitchTrace | undefined;
const ownStaff = computed(() => staffOf(song.value!.parts, myPart.value));
watch([myPart, passes], () => trace?.reset(passes.value));

let entrances: MidiPlayer["entrances"] = [];
let cue: { position: number; end: number; deadline: number } | null = null;
const mic = useMicrophone(() => mixer?.audioContext ?? null, () => mixer && ("meter" in mixer ? mixer.meter : mixer.audio), enableMic, () => {
  finishCue();
  trace?.pause();
});
const { active: micOn, error: micError } = mic;

let hints: Notes | null = null;
function readPitch(aligned: number, fresh: boolean) {
  return mic.read(fresh, () => {
    if (!hints || !timing || !scoreTiming) return null;
    const time = hintTime(timing, passes.value, scoreTiming, scorePasses, aligned);
    return time === null ? null : writtenKey(hints, myPart.value, time);
  }, playerKind.value === "concert" && playingConcert.value !== null);
}

function enableMic() {
  if (!trace && traceLayer.value && traceHead.value) {
    trace = new PitchTrace(scoreXml, traceLayer.value, traceHead.value);
    const current = song.value!;
    void import("../player/sung")
      .then(({ loadNotes }) => loadNotes(current.base + "score.mid", current.parts.map(p => p.name), undefined, true))
      .then(notes => { if (!gone && current === song.value) hints = notes; })
      .catch(() => { /* Keep using the microphone without score hints. */ });
    scoreXml = "";
    trace.reset(passes.value);
  }
  // Hear just the chosen part through the current sound, without changing saved settings.
  const entrance = entrances[myPart.value];
  if (!entrance || !mixer || mixer.playing || drag || switching.value || playerKind.value === "concert") return;
  const preview = cue = { position: mixer.time(), end: entrance.end, deadline: performance.now() + 8000 };
  mixer.setOwn(true);
  mixer.setOthers(0);
  if (playerKind.value === "sung") (mixer as SungPlayer).setVolumes([]);
  if (mixer instanceof FilePlayer) mixer.prepareMix();
  mixer.seek(entrance.start);
  void mixer.play().catch(() => { if (cue === preview) finishCue(); });
}

function interruptCue(event: Event) {
  if (!cue || (event.target as Element).closest(".settings, .backdrop, summary")) return;
  finishCue();
}

function finishCue() {
  if (!cue || !mixer) return;
  const { position } = cue;
  cue = null;
  sounding.value = false;
  mixer.pause();
  mixer.setOwn(mode.value !== "minus");
  mixer.setOthers(others.value);
  if (mixer instanceof FilePlayer) mixer.prepareMix();
  if (playerKind.value === "sung") (mixer as SungPlayer).setVolumes(volumes.value);
  levels.value = mixer.effectiveLevels();
  seek(position);
}

/*
 * The loop on the score (#152): its bars shaded, with handles to drag. The start's handle
 * moves its first bar, the end's its last, and the one on the bottom edge the whole loop.
 * The layer sits where the cursor does: in the score, or with Firefox's moving pieces.
 */
const loopLayer = ref<HTMLElement | null>(null);
/** The score's layout (`Score.version`), so the shaded bars follow a new one. */
const layoutVersion = ref(-1);
watch(layoutVersion, () => {
  if (score && timing) trace?.redraw(score, timing, ownStaff.value);
});
/**
 * A handle being dragged. `draft` is the loop it shows; the playing loop (`loop`, `loopSpan`)
 * stays as it was until the handle is let go, so the music never jumps mid-drag.
 */
interface HandleDrag { which: Handle; pointer: number; start: Loop; grab: number; x: number; y: number; draft: Loop }
const handleDrag = ref<HandleDrag | null>(null);
/** The loop the score and the dock show: the dragged one while a handle is held. */
const shownLoop = computed(() => handleDrag.value?.draft ?? loop.value);
/** In the one-line view, how far a handle held at the edge has scrolled the line past the music, in px. */
let peek = 0;
let peekFrame = 0;
const loopBoxes = computed(() => {
  void layoutVersion.value;
  const l = shownLoop.value;
  if (!loopOn.value || !l || !score) return [];
  const bars = measuresOf(passes.value, l);
  return score.barBoxes().filter((b) => bars.has(b.measure));
});
const handles = computed(() => {
  const l = shownLoop.value;
  const first = l && passes.value[l.from];
  const last = l && passes.value[l.to];
  return first && last ? handleSpots(loopBoxes.value, first.measure, last.measure, singleLine.value) : null;
});
// A handle taken away while held (the loop turned off with another finger) never gets its
// pointerup: end the drag, or it would keep the other handles from working.
watch(handles, (h) => { if (!h && handleDrag.value) endHandleDrag(); });

/** Ends a handle's drag, leaving the loop as it was before the drag unless `onHandleUp` saves it. */
function endHandleDrag() {
  handleDrag.value = null;
  peek = 0;
  window.removeEventListener("pointermove", onHandleMove);
  window.removeEventListener("pointerup", onHandleUp);
  window.removeEventListener("pointercancel", onHandleCancel);
}

/** The play-through under a point on the screen, nearest `near`. */
function passAtPoint(clientX: number, clientY: number, near: number): number | null {
  const layer = loopLayer.value;
  if (!layer || !score) return null;
  // The layer's corner is the score's, wherever the line has been moved (pieces included).
  const r = layer.getBoundingClientRect();
  const m = barNear(score.barBoxes(), clientX - r.left, clientY - r.top);
  return m === null ? null : passOfMeasure(passes.value, m, near);
}

function onHandleDown(which: Handle, event: PointerEvent) {
  // The score under it would seek, or slide the line.
  event.stopPropagation();
  event.preventDefault();
  const l = loop.value;
  if (!l || handleDrag.value) return;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  // On the window, not the handle: moving the layer (Firefox's pieces) drops the capture.
  window.addEventListener("pointermove", onHandleMove);
  window.addEventListener("pointerup", onHandleUp);
  window.addEventListener("pointercancel", onHandleCancel);
  const grab = which === "mid" ? passAtPoint(event.clientX, event.clientY, Math.round((l.from + l.to) / 2)) ?? l.from : 0;
  handleDrag.value = { which, pointer: event.pointerId, start: { ...l }, grab, x: event.clientX, y: event.clientY, draft: { ...l } };
  peek = 0;
}

function onHandleMove(event: PointerEvent) {
  const h = handleDrag.value;
  if (!h || event.pointerId !== h.pointer) return;
  event.stopPropagation();
  h.x = event.clientX;
  h.y = event.clientY;
  followHandle();
}

/** Puts the dragged handle's end (or the whole loop) at the bar under the finger. */
function followHandle() {
  const h = handleDrag.value;
  const l = loop.value;
  if (!h || !l) return;
  const near = h.which === "mid" ? h.grab + (h.draft.from - h.start.from) : h.draft[h.which];
  const at = passAtPoint(h.x, h.y, near);
  if (at === null) return;
  // An end's handle keeps the other end as it is now (a stepper may have moved it meanwhile).
  const next = dragTo(h.which, h.which === "mid" ? h.start : l, at, h.grab, passes.value.length);
  if (next.from !== h.draft.from || next.to !== h.draft.to) h.draft = next;
}

function onHandleUp(event: PointerEvent) {
  const h = handleDrag.value;
  if (!h || event.pointerId !== h.pointer) return;
  endHandleDrag();
  // Only now does the music take the new loop.
  const l = loop.value;
  if (l && (h.draft.from !== l.from || h.draft.to !== l.to)) saveLoop(h.draft);
  intoLoop();
}

/** The browser took the pointer (a scroll, a call): the drag is dropped and the loop stays. */
function onHandleCancel(event: PointerEvent) {
  const h = handleDrag.value;
  if (h && event.pointerId === h.pointer) endHandleDrag();
}

/**
 * One-line view: a handle held near the line's edge scrolls the line along, so a loop can
 * reach bars off the screen. Called every frame; the line goes back to the music on letting go.
 */
function scrollUnderHandle(frameTime: number) {
  const h = handleDrag.value;
  const box = scrollBox.value;
  const since = peekFrame ? Math.min(0.1, (frameTime - peekFrame) / 1000) : 0;
  peekFrame = frameTime;
  if (!h || !box || !singleLine.value || !curve || !mixer) return;
  const r = box.getBoundingClientRect();
  const speed = edgeSpeed(h.x, r.left, r.right);
  if (!speed) return;
  // Never past the line's start or its end.
  const base = Math.max(0, curveAt(curve, seenTime()) - playheadX(box.clientWidth));
  const wrap = box.firstElementChild as HTMLElement | null;
  const width = score?.barBoxes().reduce((w, b) => Math.max(w, b.x1), 0) ?? wrap?.scrollWidth ?? 0;
  const most = Math.max(0, width - box.clientWidth + 16 - base);
  peek = Math.max(-base, Math.min(most, peek + speed * since));
  followHandle();
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

onMounted(async () => {
  // Added before anything is awaited, so leaving during the load removes them too.
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);
  // The song is asked at once, beside loadMe (#187), as the song list does; asked again if it was
  // refused before loadMe brought this choir's link back from the device (#153).
  const songUrl = `/api/songs/${encodeURIComponent(props.choir)}/${encodeURIComponent(props.slug)}`;
  const loaded = loadMe();
  const songData = getJson<Song>(songUrl).catch(async (error) => {
    if (error instanceof Refused && (await loaded).restored.includes(props.choir)) return getJson<Song>(songUrl);
    throw error;
  });
  songData.catch(() => {}); // Awaited below; this only keeps an early failure from going unhandled.
  me.value = (await loaded).me;
  try {
    song.value = await songData;
  } catch (error) {
    if (error instanceof Refused) { refused.value = error.status; return; }
    throw error;
  }
  const s = song.value;
  document.title = `${s.title} – ${words().siteName}`;
  remembered.setLast(props.choir, props.slug);

  // The part: this song's, else the one usually sung in this choir or the nearest above it in the
  // voice tree (S1b falling back to S1, Basso 2 to Basso), else ask. A fallback is not remembered,
  // so the next song with S1b starts on S1b again.
  const memory = songMemory(props.choir, props.slug);
  const part = startingPart(s.parts.map((p) => p.name), memory.part, remembered.part(props.choir), s.voices);
  myPart.value = Math.max(0, part);
  askPart.value = firstAsk.value = part < 0;
  showHint.value = !localStorage.getItem("stemmanauhat:hint-seen");
  // The settings follow the singer from song to song; the part belongs to the song.
  const carried = carriedSettings();
  if (carried.sound === "sung") endSungDot();
  else sungDotWanted.value = !localStorage.getItem(SUNG_TRIED_KEY);
  staffMode.value = carried.staves === "own" ? "own" : "all";
  sound.value = carried.sound === "sung" ? "sung" : "piano";
  if (typeof carried.lowLouder === "number" && carried.lowLouder >= 0 && carried.lowLouder <= 12) lowLouder.value = carried.lowLouder;
  if (MIDDLES.includes(carried.middle as never)) middle.value = carried.middle!;
  volumes.value = s.parts.map((p) => {
    const v = memory.volumes?.[p.name];
    return typeof v === "number" && v >= 0 && v <= 2 ? v : 1;
  });

  try {
    // Everything the page needs starts downloading at once (#137): the piano used to
    // wait for the score file, 8 MB for a long song.
    // OpenSheetMusicDisplay is most of the app's size: load it only on a song page.
    const scoreCode = import("../player/score");
    scoreCode.catch(() => {});
    // The page always opens on the piano; chosen singing loads behind it (loadSung).
    const pianoLoad = createPiano(s);
    pianoLoad.catch(() => {}); // Awaited in startSound; this only keeps an early failure from going unhandled.
    const [xml, timingJson] = await Promise.all([
      fetch(s.base + "score.musicxml").then((r) => r.text()),
      fetch(s.base + "timing.json").then((r) => r.json()),
    ]);
    // Left while loading: no player, and nothing left on the phone's lock screen.
    if (gone) { void pianoLoad.then((piano) => piano.destroy(), () => {}); return; }
    timing = scoreTiming = parseTiming(timingJson);
    barCount.value = timing.measures;
    passes.value = scorePasses = passesOf(timing);
    loop.value = validLoop(memory.loop, passes.value);
    // The score shows without waiting for the piano (#187): its sound file is 15 MB, 40 seconds
    // on a slow phone link, and the score's own files are in within a few seconds.
    loading.value = false;
    await Promise.all([showScore(xml, scoreCode), startSound(pianoLoad, carried, memory)]);
  } catch (error) {
    failure.value = String(error);
    loading.value = false;
    // The piano may fail after the score is up (#192 review): the error page has no score to move.
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", onResize);
  }
});

/** Draws the score once its box is on the page. */
async function showScore(xml: string, scoreCode: Promise<typeof import("../player/score")>) {
  // The score box exists only once loading is false.
  await new Promise(requestAnimationFrame);
  const { Score } = await scoreCode;
  if (gone || failure.value) return;
  score = new Score(scoreBox.value!);
  score.barLengths = barLengths(timing!);
  score.timesPlayed = timesPlayed(scorePasses);
  score.savedFactors = savedFactors;
  score.onFactors = saveFactors;
  score.signatureHost = signatureBox.value;
  if (dock.value) dockObserver.observe(dock.value);
  score.singleLine = singleLine.value;
  score.zoom = zoom.value;
  scoreXml = xml;
  await score.load(xml, visibleParts());
  // The piano failed while the score was drawn: the page shows the error, nothing to move.
  if (gone || failure.value) return;
  laidOutWidth = window.innerWidth;
  windowHeight = window.innerHeight;
  window.addEventListener("resize", onResize);
  frame = requestAnimationFrame(tick);
}

/** Puts the piano in once it has loaded, with the carried settings, then the recording or singing chosen. */
async function startSound(pianoLoad: Promise<MidiPlayer | FilePlayer>, carried: CarriedSettings, memory: SongMemory) {
  const piano = await pianoLoad;
  // Left, or the score failed and the page says so: no lock screen, no recording, no song_open.
  if (gone || failure.value) { piano.destroy(); return; }
  playerKind.value = pianoKind();
  entrances = piano.entrances;
  mixer = piano;
  mixer.setMaster(myPart.value);
  mixer.onEnded = onEnded;
  setMode(carried.mode ?? "focus", false);
  if (carried.others !== undefined && carried.mode !== "minus" && carried.mode !== "solo") setOthers(carried.others, false);
  // Before tempo carried, each song kept its own: the first song opened after
  // the change hands its tempo on, so nobody's saved tempo resets to 100 %.
  const carriedRate = validRate(carried.rate);
  const oldRate = validRate(memory.rate);
  if (carriedRate) setRate(carriedRate, false);
  else if (oldRate) { setRate(oldRate, false); carrySettings({ rate: oldRate }); }
  soundReady.value = true;
  lockScreen = new LockScreen({
    play: () => { if (!wantsPlaying()) void togglePlay(); },
    pause: () => { if (wantsPlaying()) void togglePlay(); },
    seek: (seconds) => { if (mixer) seek(seconds); else if (handoff) handoff.t = seconds; },
    time: () => mixer?.time() ?? handoff?.t ?? 0,
  });
  showSongOnLockScreen();
  lockScreen.setRate(playRate.value);
  track("song_open", where());
  window.addEventListener("pagehide", leaving);
  // Konsertti follows the singer from song to song (eeron-omat-taskit#350): the same concert when
  // this song was recorded there, else the one last chosen for this song, else the newest. Before
  // the choice was carried, only the recording chosen for this song opened again.
  const rememberedConcert = openingConcert(carried.concert, memory.concert);
  if (rememberedConcert) { concert.value = lastConcert.value = rememberedConcert.id; void loadConcert(rememberedConcert, true); }
  else if (sound.value === "sung" && hasSung.value) void loadSung();
}

/** The piano: score.mid through the synth, or a rendered file on Firefox for Android. */
async function createPiano(s: Song): Promise<MidiPlayer | FilePlayer> {
  const log = (note: string) => { loadingNote.value = note; };
  // Sets no page state: the caller marks the piano as playing only once it takes over (review of #164).
  return (wantsFilePlayback() ? FilePlayer : MidiPlayer).create(s.base + "score.mid", s.parts.map((p) => p.name), log);
}

/** Which piano createPiano makes on this browser. */
const pianoKind = (): "midi" | "file" => (wantsFilePlayback() ? "file" : "midi");

/** Hand the song to another player at the same place, with the same part, mix and tempo. */
async function takeOver(next: MidiPlayer | FilePlayer | SungPlayer | ConcertPlayer, t: number, resume: boolean) {
  mixer = next;
  mixer.setMaster(myPart.value);
  mixer.onEnded = onEnded;
  setMode(mode.value, false);
  if (mode.value !== "minus" && mode.value !== "solo") setOthers(others.value, false);
  mixer.setRate(rate.value);
  lockScreen?.setRate(playRate.value);
  seek(t);
  // A handover is no start of the singer's: the new player's clock is followed as it comes.
  startAnchor.clear();
  if (resume) await mixer.play();
  playing.value = mixer.playing;
  levels.value = mixer.effectiveLevels();
  // The lock screen's bar ran on through the load; with the screen off no frame corrects it.
  // `t`, not the player's clock, which may still say 0 straight after the seek (midi.ts).
  lockScreen?.playing(mixer.playing, t);
  // The old player's loop wake may have gone off while the new one loaded: start one on this player.
  watchLoop();
}

/** The song played to its end: a loop that reaches the end (or was left behind) starts over. */
function onEnded() {
  if (cue) { finishCue(); return; }
  const span = loopSpan.value;
  if (span && mixer) {
    seek(span[0], true);
    void mixer.play();
    return;
  }
  // The last of the music is still on its way to the headphones: the score plays it out (#208).
  tailUntil = performance.now() + audioDelay.value;
  playing.value = false;
}

/**
 * Starts the loop over once the music reaches its end. Called every frame, and on the audio
 * clock just before the end (`wakeAfter`), since with the screen off no frames are drawn (#148).
 */
function checkLoop() {
  if (cue) return;
  const span = loopSpan.value;
  if (!span || !mixer?.running || drag?.moved) return;
  if (loopGuard.reached(mixer.time(), span[1], performance.now(), playRate.value)) {
    seek(span[0], true);
    loopStarts.value++;
  }
}

let cancelLoopWake: (() => void) | null = null;
/** Keeps a loop check waiting on the audio clock while a loop plays, each timed to just before the end. */
function watchLoop() {
  cancelLoopWake?.();
  cancelLoopWake = null;
  const span = loopSpan.value;
  if (!span || !mixer?.playing) return;
  const wait = mixer.running ? checkWait(loopGuard.place(mixer.time()), span[1], playRate.value) : LOOP_CHECK_MAX;
  cancelLoopWake = wakeAfter(wait, mixer.audioContext, () => {
    cancelLoopWake = null;
    checkLoop();
    watchLoop();
  });
}
watch([loopSpan, playing], watchLoop);

/** Counts sung loads, so a load the singer has since cancelled (Piano) is thrown away. */
let sungLoad = 0;

/**
 * The sung parts, loaded while the piano already plays (Eero, 2026-10-13: singing
 * must not slow the page down). Its code and the MP3s are fetched only now; once
 * every part is decoded the singing takes over at the same place. A load that
 * fails leaves the piano playing, and the Ääni switch says so.
 */
/** Loads the singing; false only when this load failed (not when the singer has since moved on). */
async function loadSung(): Promise<boolean> {
  const s = song.value;
  if (!s || !hasSung.value) return true;
  const load = ++sungLoad;
  switching.value = true;
  try {
    const { SungPlayer, loadNotes } = await import("../player/sung");
    const [sung, notes] = await Promise.all([
      SungPlayer.create(s.parts.map((p) => s.base + (p.file ?? ""))),
      loadNotes(s.base + "score.mid", s.parts.map((p) => p.name), s.base + "words.json"),
    ]);
    sung.setBalance(lowLouder.value, middle.value);
    sung.setVolumes(volumes.value);
    if (notes) sung.setUnisons(notes);
    if (load !== sungLoad || sound.value !== "sung" || concert.value !== null || !mixer) { sung.destroy(); return true; }
    const resume = mixer.playing;
    const t = mixer.time();
    mixer.pause();
    mixer.destroy();
    // From a recording, back to the score's timing at the same note.
    const here = switchTimeline(null, null, t);
    playerKind.value = "sung";
    await takeOver(sung, here, resume);
  } catch (error) {
    console.warn(`sung parts not played: ${String(error)}`);
    return load !== sungLoad;
  } finally {
    if (load === sungLoad) switching.value = false;
  }
  return true;
}

/** Counts recording loads, so one the singer has since left (another sound) is thrown away. */
let concertLoad = 0;

/**
 * A concert recording (eeron-omat-taskit#344), loaded while the piano or singing plays on, then
 * put in at the same note: the place, the practice loop and the score's scrolling move to the
 * recording's timing. A load that fails leaves the old sound playing, and the Ääni choice says so.
 */
async function loadConcert(rec: Recording, opening = false) {
  const s = song.value;
  if (!s) return;
  const load = ++concertLoad;
  sungLoad++;
  switching.value = true;
  concertFailed.value = false;
  let player: ConcertPlayer | null = null;
  let singInstead = false;
  try {
    const [{ ConcertPlayer }, timingJson] = await Promise.all([
      import("../player/concert"),
      fetch(rec.base + "timing.json").then((r) => {
        if (!r.ok) throw new Error(`timing: HTTP ${r.status}`);
        return r.json();
      }),
    ]);
    const recTiming = parseTiming(timingJson);
    player = await ConcertPlayer.create(rec.base, s.parts.length);
    if (load !== concertLoad || concert.value !== rec.id || !mixer || gone) { player.destroy(); return; }
    const resume = mixer.playing;
    const t = mixer.time();
    mixer.pause();
    mixer.destroy();
    const here = switchTimeline(rec, recTiming, t);
    playerKind.value = "concert";
    await takeOver(player, here, resume);
  } catch (error) {
    console.warn(`recording not played: ${String(error)}`);
    // A recording that loaded but was refused play (autoplay) stays in, paused: tapping Soita starts it.
    if (player && player === mixer) playing.value = false;
    else player?.destroy();
    if (load === concertLoad) {
      concertFailed.value = true;
      // The choice goes back to what still plays, so the list and the next visit do not name the failed one.
      // One that fails as the song opens leaves the carried and the song's choice as they were.
      keepPlayingChoice(sound.value, !opening);
      // Laulu carried with it: the song sings, as it would have without the recording.
      singInstead = opening && sound.value === "sung" && hasSung.value;
    }
  } finally {
    if (load === concertLoad) switching.value = false;
  }
  if (singInstead) void loadSung();
}

/**
 * Puts the page on another timing: a recording's, or the score's (`rec` null). Returns the second
 * on the new timing that plays the note second `t` played on the old one, carried by bar, beat
 * and round (player/timeline.ts). The practice loop is carried the same way, or cleared with a
 * notice when its ends would cross; the scroll curve is drawn again for the new timing.
 */
function switchTimeline(rec: Recording | null, recTiming: Timing | null, t: number): number {
  const next = rec && recTiming ? recTiming : scoreTiming;
  if (!timing || !next || (next === timing && playingConcert.value?.id === rec?.id)) return t;
  const nextPasses = rec ? passesOf(next) : scorePasses;
  const here = mapTime(timing, passes.value, next, nextPasses, t);
  let nextLoop: Loop | null = null;
  // Only a loop that is playing is carried; an idle one stays remembered for its own timing.
  const cleared = loopOn.value && loop.value !== null && (nextLoop = mapLoop(loop.value, passes.value, nextPasses)) === null;
  loopCleared.value = cleared;
  timing = next;
  passes.value = nextPasses;
  timelineDuration.value = rec ? rec.duration : null;
  playingConcert.value = rec;
  // No loop to carry: the one last used on this timing, if it still fits.
  if (!nextLoop && !cleared) nextLoop = validLoop(storedLoop(), nextPasses);
  loop.value = nextLoop;
  if (nextLoop) rememberLoop(nextLoop);
  else loopOn.value = false;
  curve = null;
  timelineGen++;
  lastTop = -1;
  showSongOnLockScreen();
  return here;
}

/** A recording's loop memory key: its id and its cut, as a new cut of it may count its verses another way. */
function loopKey(rec: Recording | null): string | undefined {
  return rec ? `${rec.id}/${rec.base.split("/").filter(Boolean).pop()}` : undefined;
}

/** The loop remembered for the timing playing now: the score's, or the recording's own. */
function storedLoop(): unknown {
  const memory = songMemory(props.choir, props.slug);
  const id = loopKey(playingConcert.value);
  return id ? memory.loops?.[id] : memory.loop;
}

/** Remembers the loop for the timing playing now (each timing counts its bars its own way). */
function rememberLoop(next: Loop) {
  const id = loopKey(playingConcert.value);
  if (!id) { rememberSong(props.choir, props.slug, { loop: next }); return; }
  rememberSong(props.choir, props.slug, { loops: { ...(songMemory(props.choir, props.slug).loops ?? {}), [id]: next } });
}

onBeforeUnmount(() => {
  finishCue();
  gone = true;
  endHandleDrag();
  leaving();
  window.removeEventListener("pagehide", leaving);
  cancelAnimationFrame(frame);
  cancelLoopWake?.();
  dockObserver.disconnect();
  miniBarObserver.disconnect();
  document.removeEventListener("click", onTapStart, true);
  document.removeEventListener("click", onPageTap);
  sidewaysQuery.removeEventListener("change", onSideways);
  window.removeEventListener("resize", onResize);
  window.removeEventListener("keydown", onKey);
  window.removeEventListener("keyup", onKey);
  if (swipe) window.clearTimeout(swipe.timer);
  window.clearTimeout(pinchSettle);
  cancelPress();
  mixer?.destroy();
  pieces?.destroy();
  lockScreen?.destroy();
});

/** The screen stays on while playing: singers sing along without touching the phone. */
let wakeLock: WakeLockSentinel | null = null;
async function keepAwake(on: boolean) {
  try {
    if (on && !wakeLock && "wakeLock" in navigator) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch { /* not allowed (battery saver, hidden tab): the screen may sleep */ }
}
watch(playing, (on) => { void keepAwake(on); lockScreen?.playing(on); });

/** The phone's lock screen and notification: the song's name and its play, pause and seek buttons (#148). */
let lockScreen: LockScreen | null = null;
/**
 * While the piano is rebuilt (singing → piano) there is no player: Soita, Tauko and the
 * lock screen's buttons change what the new one starts with.
 */
let handoff: { t: number; resume: boolean } | null = null;
/** Whether the singer wants the song playing: a finger drag pauses it only for the moment. */
const wantsPlaying = () => (drag?.moved ? drag.resume : mixer ? mixer.playing : handoff?.resume ?? false);
/** The song's name and makers; the singing voice's credit too while it sings (AGENTS.md). */
function showSongOnLockScreen() {
  const s = song.value;
  if (!s || !lockScreen) return;
  const made = [credits(s), playerKind.value === "sung" ? sungCredit(s.parts) : ""].filter(Boolean).join(" · ");
  lockScreen.setSong({ title: s.title, credits: made, site: words().siteName }, duration.value);
}
watch(playerKind, showSongOnLockScreen);
/** The page was left: a load still under way is thrown away. */
let gone = false;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && playing.value) void keepAwake(true);
});

// ---------------------------------------------------------------- usage events (eeron-omat-taskit#72)

/** Which song, part and kind of song an event is about. */
function where() {
  return { choir: props.choir, song: props.slug, part: song.value?.parts[myPart.value]?.name, sung: hasSung.value };
}
/** What is playing now: the piano also when singing was chosen but has not loaded. */
const playingSound = (): "piano" | "sung" | "concert" =>
  (playerKind.value === "concert" ? "concert" : playerKind.value === "sung" ? "sung" : "piano");
function settingsNow(): Settings {
  return {
    mode: mode.value, others: settingValue(others.value), rate: settingValue(rate.value), staves: staffMode.value,
    zoom: settingValue(zoom.value), sound: playingSound(), loop: loopOn.value ? "on" : "off",
  };
}
const listens = new ListenTimer<"piano" | "sung" | "concert">((id, seconds, played) =>
  track("listen", { ...where(), value: played, seconds, listen: id, settings: { ...settingsNow(), sound: played } }));
watch(playing, (on) => { if (on) listens.start(playingSound()); else listens.stop(); });
// Piano and singing are separate listens.
watch(playerKind, () => {
  if (!listens.running) return;
  listens.stop();
  if (playing.value) listens.start(playingSound());
});
let settingsSeen = false;
watch(sheetOpen, (open) => {
  if (!open || settingsSeen) return;
  settingsSeen = true;
  track("settings_open", where());
});
const settles = new SettleTimer();
/** A setting the singer changed; sliders and steppers send the value they end on. */
function noteSetting(setting: SettingName, value: () => string, settle = false) {
  settles.note(setting, () => track("setting", { ...where(), setting, value: value() }), settle);
}
function leaving() {
  listens.stop();
  settles.flush();
}

function reload() {
  location.reload();
}

/**
 * Laid out again only for a new width (page lines re-wrap, a phone turns). A
 * phone's address bar showing or hiding changes just the height: laying out
 * then made the one-line view jump in the middle of a song.
 *
 * The page view checks again that the line being sung is in view only if it
 * showed before: Safari shows and hides its bar as the singer scrolls, and
 * checking every time scrolled the page back while they read ahead (#93).
 */
function onResize() {
  // A turned phone moves the score from under the menu (a browser bar showing does not).
  if (pressMenu.value && pressMenu.value.width !== window.innerWidth) closePress();
  window.clearTimeout(resizeTimer);
  heightBefore ||= windowHeight;
  windowHeight = window.innerHeight;
  resizeTimer = window.setTimeout(() => {
    // Asked as the page is scrolled now, so scrolling on while the bar moves counts too.
    if (lastTop >= 0 && lineInView(lastTop, lastBottom, heightBefore)) lastTop = -1;
    heightBefore = 0;
    if (window.innerWidth === laidOutWidth) return;
    laidOutWidth = window.innerWidth;
    lastTop = -1;
    score?.render();
  }, 250);
}

/**
 * `frameTime` is when this frame will be shown. Everything is placed for that
 * moment, not for when this code happens to run: on a busy frame (a note
 * changing colour, say) the code runs late, and a position read from the clock
 * then would land a few milliseconds ahead and make the scroll hitch.
 */
function tick(frameTime: number) {
  frame = requestAnimationFrame(tick);
  if (!timing || !score) return;
  if (cue) {
    sounding.value = mixer?.sounding() ?? false;
    if (!mixer?.playing || mixer.time() >= cue.end || frameTime > cue.deadline) finishCue();
    return;
  }
  // No player yet: the piano is still loading (#187), or one sound hands over to another. The score is
  // placed and marked all the same, standing at the start or where the handover goes on.
  const running = mixer?.running ?? false;
  const late = running ? ((performance.now() - frameTime) / 1000) * playRate.value : 0;
  checkLoop();
  if (score.version !== layoutVersion.value) layoutVersion.value = score.version;
  scrollUnderHandle(frameTime);
  // With an audio delay, the singer's last start decides where the score's clock begins (#208).
  if (!mixer?.playing) startAnchor.clear();
  const step = mixer && audioDelay.value && mixer.playing ? startAnchor.frame(mixer.time(), running, frameTime) : null;
  if (step?.kind === "wait" || step?.kind === "start") {
    smoothClock.hold(step.t, frameTime);
    delayLine.jumpTo(frameTime, step.t);
  } else if (step?.kind === "fresh") smoothClock.release(true);
  const played = mixer ? smoothClock.read(mixer.time() - late, running, playRate.value, frameTime) : handoff?.t ?? 0;
  if (step?.kind === "fresh") delayLine.jumpTo(frameTime, played);
  // With an audio delay the score shows where the music was that long ago (#208); stopped, where it starts again.
  let heard = played;
  const tail = !running && frameTime < tailUntil;
  if ((running || tail) && audioDelay.value) {
    delayLine.push(frameTime, played, audioDelay.value);
    heard = delayLine.read(frameTime - audioDelay.value) ?? played;
  } else delayLine.jumpTo(frameTime, played);
  // Waiting for the delay (a start or a seek): the sliding pieces stand still too.
  scoreMoving = (running || tail) && (!audioDelay.value || heard !== lastHeard);
  lastHeard = heard;
  const t = drag?.moved ? drag.t : heard;
  trace?.follow(score, timing, ownStaff.value, t, playRate.value, frameTime, micOn.value && running && !drag?.moved ? readPitch : null);
  // The time and the progress bar show tenths at most: updating them every frame
  // re-rendered the controls 60 times a second, which a phone feels.
  const shown = Math.round(t * 10) / 10;
  if (shown !== now.value) now.value = shown;
  if (mixer) playing.value = mixer.playing;
  scrubPlays.value = drag?.moved ? drag.resume : null;
  if (mixer && running && frame % 15 === 0) sounding.value = mixer.sounding();
  // A seek or a drag on the page moves the lock screen's bar too.
  if (frame % 60 === 0) lockScreen?.showPosition();
  const position = positionAt(timing, t);
  showVerses(t);
  bar.value = position.measure + 1;
  const started = t > 0 || (mixer?.playing ?? false);
  const lit = score.light(started ? position.measure : null, position.beat,
    focusOf(song.value!.parts, myPart.value));
  const spot = score.marker(position.measure, position.beat);
  const el = cursor.value;
  if (!spot || !el) return;
  // Written only when they change: each write makes the browser restyle the page.
  setStyle(el, "transform", `translate(${spot.x0}px, ${spot.top}px)`);
  setStyle(el, "width", `${spot.x1 - spot.x0}px`);
  setStyle(el, "height", `${spot.bottom - spot.top}px`);
  if (el.dataset.measure !== String(position.measure)) el.dataset.measure = String(position.measure);
  if (el.dataset.lit !== String(lit)) el.dataset.lit = String(lit);
  if (singleLine.value) scrollTo(t);
  else if (spot.top !== lastTop) keepInView(spot.top, spot.bottom);
  lastTop = spot.top;
  lastBottom = spot.bottom;
}

/** What the words were last chosen for: worked out again only when the bar, the timing or the loop changes. */
let versesFor = { passes: [] as Pass[], index: -1, from: -1, to: -1 };
/**
 * The bars sung since the music last jumped back that have left the screen, and so show their next
 * verse: they keep it if the screen shows them again (a zoom out), as words must not change in view.
 */
let leftScreen = { passes: [] as Pass[], start: -1, index: -1, bars: new Set<number>() };

/** Shows each bar's words for the time round it is being sung, or will next be (player/verses.ts). */
function showVerses(t: number) {
  const all = toRaw(passes.value);
  const index = loopFrom(all, t).from;
  const l = loopOn.value ? loop.value : null;
  const was = versesFor;
  if (was.passes === all && was.index === index && was.from === (l?.from ?? -1) && was.to === (l?.to ?? -1)) return;
  versesFor = { passes: all, index, from: l?.from ?? -1, to: l?.to ?? -1 };
  const start = runStart(all, index);
  // A new run, or a seek back: what is on the screen now decides afresh.
  if (leftScreen.passes !== all || leftScreen.start !== start || index < leftScreen.index) leftScreen = { passes: all, start, index, bars: new Set() };
  leftScreen.index = index;
  const seen = barsOnScreen(t);
  const hidden = (m: number) => leftScreen.bars.has(m) || (seen !== null && !seen.has(m) && !!leftScreen.bars.add(m));
  score!.showRounds(roundsAt(all, index, l, hidden), timesPlayed(all));
}

/**
 * The bars on the screen at `t`, for the words (#206); null for all of them: in the page view, where
 * the singer scrolls as they like, and before the line can slide. A held loop handle's peek counts:
 * the bars it shows are on the screen.
 */
function barsOnScreen(t: number): Set<number> | null {
  const box = scrollBox.value;
  if (!singleLine.value || !box || !curve || curveVersion !== score!.version) return null;
  const left = lineLeft(curve, t, box.clientWidth);
  return new Set(score!.barBoxes().filter((b) => b.x1 > left && b.x0 < left + box.clientWidth).map((b) => b.measure));
}

/** One-line view: how far the line is slid left at `t`, peek included: where the screen's left edge is on it. */
function lineLeft(c: ScrollCurve, t: number, width: number): number {
  return Math.max(0, curveAt(c, t) - playheadX(width)) + peek;
}

function setStyle(el: HTMLElement, name: "transform" | "width" | "height", value: string) {
  if (el.style[name] !== value) el.style[name] = value;
}

/** "Oma" view: scroll the page so the line being sung sits in the upper part of the screen. */
function keepInView(top: number, bottom: number) {
  // Back to an earlier line at once: a slow scroll would show the old lines changing to the next verse (#206).
  const behavior = top < lastTop ? "instant" : "smooth";
  const box = scoreBox.value;
  if (!box || lineInView(top, bottom, window.innerHeight)) return;
  const visible = window.innerHeight - dockRoom.value;
  const lineTop = box.getBoundingClientRect().top + window.scrollY + top;
  window.scrollTo({ top: Math.max(0, lineTop - visible * 0.2), behavior });
}

/** "Oma" view: whether the line shows above the dock, as the page is scrolled now, in a window this tall. */
function lineInView(top: number, bottom: number, height: number): boolean {
  const box = scoreBox.value;
  if (!box || singleLine.value) return false;
  const pageTop = box.getBoundingClientRect().top + window.scrollY;
  const visible = height - dockRoom.value;
  return pageTop + top >= window.scrollY + 16 && pageTop + bottom <= window.scrollY + visible - 16;
}

/** One-line view: slide the line so the music sits at the playhead, along the smoothed curve. */
function scrollTo(t: number) {
  const box = scrollBox.value;
  const wrap = box?.firstElementChild as HTMLElement | null;
  if (!box || !wrap || !score || !timing) return;
  if (!curve || curveVersion !== score.version) {
    const s = score;
    const tm = timing;
    let last = 0;
    curve = buildCurve(duration.value, (sec) => {
      const p = positionAt(tm, sec);
      // A bar with nothing drawn stays where the music was, not at the song's start.
      last = s.xAt(p.measure, p.beat) ?? last;
      return last;
    }, box.clientWidth * JUMP_FRACTION);
    curveVersion = score.version;
  }
  const shift = playheadX(box.clientWidth);
  const vertical = verticalOffset(box.clientHeight);
  // A drag past a repeat sign peeks the line sideways (#157): the pinned signs follow it too.
  const offset = lineLeft(curve, t, box.clientWidth);
  // The practice loop's handles must stay seen and held: the pinned signs give way to them.
  const h = handles.value;
  score.pin(offset, vertical, shift, h ? [h.from.x - offset, h.to.x - offset, h.mid.x - offset] : []);
  if (wantsFilePlayback() && mixer) {
    pieces ??= new SlidingPieces(box, (tiles) => score?.wordsInto(tiles));
    pieces.build(score.version, scoreBox.value?.querySelector("svg:not(.highlights)") ?? null, wrap);
    // Until the pieces are drawn the line moves itself, below.
    if (pieces.ready(score.version)) {
      moveOverlays(pieces.movers);
      score.highlightInto(pieces.movers);
      wrap.style.transform = "";
      wrap.style.willChange = "auto";
      pieces.nudge(peek);
      pieces.follow(curve, `${curveVersion}:${timelineGen}:${shift}:${vertical}`, shift, vertical, box.clientWidth * JUMP_FRACTION,
        t, scoreMoving && !drag?.moved, playRate.value);
      return;
    }
    // During a rebuild the visible SVG moves with the wrap again.
    moveOverlays(wrap);
  }
  wrap.style.transform = `translate3d(${-offset}px, ${-vertical}px, 0)`;
}

/** These overlays all use the same coordinates relative to the drawn score. */
function moveOverlays(target: HTMLElement) {
  if (cursor.value?.parentElement === target) return;
  for (const layer of [loopLayer.value, traceSvg.value, cursor.value]) {
    if (layer) target.appendChild(layer);
  }
}

/** Back from moving pieces to the drawn score (the page view). */
function leavePieces(wrap: HTMLElement | null) {
  if (!pieces) return;
  pieces.stop();
  score?.highlightInto(null);
  if (wrap) wrap.style.willChange = "";
  if (wrap) moveOverlays(wrap);
}

/**
 * The line never scrolls up and down (`lineOffset`, player/vertical.ts): your own staff and its
 * lyrics stay in view at every size (eeron-omat-taskit#345). It is placed as if the address bar
 * were shown, so the bar hiding only adds room below the line instead of moving it (#93); the
 * dock sliding away while playing sideways does the same as far as it can (`hiddenDockOffset`).
 */
function verticalOffset(clientHeight: number): number {
  if (!score) return 0;
  // 0 in a browser without `svh`, which then places the line in the whole box.
  const small = smallViewport.value?.offsetHeight || window.innerHeight;
  // The room the page leaves for the dock as drawn now: in the frame the dock hides or returns,
  // Vue has not yet applied the new padding, so the box is still its old height.
  const page = scrollBox.value?.parentElement;
  const applied = page ? parseFloat(page.style.paddingBottom) || 0 : dockRoom.value;
  const boxHeight = clientHeight + applied - dockRoom.value - Math.max(0, window.innerHeight - small);
  const span = score.partSpan(staffOf(song.value!.parts, myPart.value));
  if (!dockHidden.value) return lineOffset(boxHeight, score.height, span);
  const shown = lineOffset(boxHeight - (dockHeight.value - dockRoom.value), score.height, span);
  return hiddenDockOffset(shown, boxHeight, score.height);
}

/** Sets the note size from the −/+ buttons, or, with `final` false, while a pinch goes on. */
function applyZoom(next: number, final = true) {
  if (Math.abs(next - zoom.value) < 1e-3) return;
  zoom.value = next;
  score?.setZoom(next, final);
  lastTop = -1;
  if (final) keepZoom();
}
/** Remembers the size and notes it for the usage events. */
function keepZoom() {
  remembered.setZoom(zoom.value);
  noteSetting("zoom", () => settingValue(zoom.value), true);
}
/** A pinch has ended: lay the page lines out for the size it left, and keep it. */
function endPinch() {
  pinching.value = false;
  score?.setZoom(zoom.value);
  keepZoom();
}

/**
 * Pinch zoom (#151): two fingers on the score change the note size, following the
 * fingers smoothly; never the page's own zoom (#92). The −/+ buttons still step
 * through ZOOMS from wherever a pinch left the size.
 */
const pinching = ref(false);
let pinch: { distance: number; zoom: number } | null = null;
function fingerGap(event: TouchEvent): number {
  const [a, b] = [event.touches[0]!, event.touches[1]!];
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}
function onTouchStart(event: TouchEvent) {
  if (event.touches.length !== 2) return;
  cancelPress();
  // A drag the first finger began gives way to the pinch.
  if (drag) {
    if (drag.resume && mixer) { lockScreen?.playing(true); armStart(); void mixer.play(); }
    drag = null;
    scrubPlays.value = null;
  }
  pinch = { distance: Math.max(fingerGap(event), 1), zoom: zoom.value };
  pinching.value = true;
}
function onTouchMove(event: TouchEvent) {
  if (!pinch || event.touches.length !== 2) return;
  if (event.cancelable) event.preventDefault();
  applyZoom(pinchTo(pinch.zoom, fingerGap(event) / pinch.distance), false);
}
function onTouchEnd(event: TouchEvent) {
  if (!pinch || event.touches.length >= 2) return;
  pinch = null;
  endPinch();
  dragJustEnded = true;
  window.setTimeout(() => { dragJustEnded = false; }, 0);
}

/** A pinch's size within the −/+ range. */
function pinchTo(from: number, scale: number): number {
  return pinchZoom(from, scale, ZOOMS[0]!, ZOOMS[ZOOMS.length - 1]!);
}
let pinchSettle: number | undefined;
/** Shows the size while a Ctrl+wheel pinch goes on, and keeps it once the wheel stops (it has no end event). */
function wheelZoom(next: number) {
  applyZoom(next, false);
  pinching.value = true;
  window.clearTimeout(pinchSettle);
  pinchSettle = window.setTimeout(endPinch, 300);
}

/**
 * A Mac trackpad (#151). A pinch comes as a wheel with Ctrl held (Chrome,
 * Firefox, Edge) or as Safari's gesture events; either changes the note size, never the
 * page's zoom. In the one-line view a two-finger swipe moves the song on or back without pausing it.
 */
let pinchWheel = { zoom: 1, scale: 1 };
let gesture: { zoom: number } | null = null;
/**
 * A wheel's swipe moves the song as it plays, like the progress bar: no pause. A jump at most every
 * SWIPE_SEEK_MS, so the sound keeps up; the swipe's pixels in between wait in `px`, and are measured
 * from where the music is when they land, never from an older place it has since played past.
 */
let swipe: { px: number; timer: number } | null = null;
const SWIPE_SEEK_MS = 100;
function swipeBy(px: number) {
  if (!mixer || !curve) return;
  const from = seenTime();
  seek(Math.max(0, Math.min(duration.value, timeAfter(curve, from, px))));
}
function onWheel(event: WheelEvent) {
  if (event.ctrlKey) {
    event.preventDefault();
    if (gesture) return;
    if (!pinching.value) pinchWheel = { zoom: zoom.value, scale: 1 };
    // Kept within the sizes, so a pinch back from the limit acts at once.
    pinchWheel.scale = Math.min(ZOOMS[ZOOMS.length - 1]! / pinchWheel.zoom,
      Math.max(ZOOMS[0]! / pinchWheel.zoom, pinchWheel.scale * wheelScale(event.deltaY, event.deltaMode)));
    wheelZoom(pinchTo(pinchWheel.zoom, pinchWheel.scale));
    return;
  }
  if (!singleLine.value || !mixer || !curve || drag) return;
  // Sideways is the swipe; a plain mouse wheel's up-down moves the same way.
  const raw = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  if (raw === 0) return;
  event.preventDefault();
  const px = wheelPixels(raw, event.deltaMode);
  if (swipe) { swipe.px += px; return; }
  swipeBy(px);
  swipe = { px: 0, timer: window.setTimeout(() => {
    const rest = swipe!.px;
    swipe = null;
    if (rest) swipeBy(rest);
  }, SWIPE_SEEK_MS) };
}
/** Safari's own pinch (a Mac trackpad); an iPhone's pinch is already the touches'. */
function onGestureStart(event: Event) {
  event.preventDefault();
  gesture = pinch ? null : { zoom: zoom.value };
}
// Safari says when its pinch ends, so it needs no timer: the page lines re-wrap and the
// badge goes only at gestureend, however long the fingers rest.
function onGestureChange(event: Event) {
  event.preventDefault();
  if (!gesture || pinch) return;
  applyZoom(pinchTo(gesture.zoom, (event as Event & { scale: number }).scale), false);
  pinching.value = true;
}
function onGestureEnd(event: Event) {
  event.preventDefault();
  if (gesture && pinching.value) endPinch();
  gesture = null;
}

function changeZoom(step: number) {
  applyZoom(nextZoom(ZOOMS, zoom.value, step));
}

/** Saved bar widths for the one-line view (#137), by which parts are drawn. */
const savedFactors = (visible: string) => song.value?.layouts?.[visible];

/**
 * Shares the bar widths this browser worked out, so the next opening anywhere lays the
 * score out once. Nothing waits for it, and a refusal (the open list, an agent) is fine.
 */
function saveFactors(visible: string, factors: number[]) {
  const s = song.value;
  if (!s?.version) return;
  (s.layouts ??= {})[visible] = factors;
  void fetch(`/api/songs/${encodeURIComponent(props.choir)}/${encodeURIComponent(props.slug)}/layout`, {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: s.version, visible, factors }),
  }).catch(() => {});
}

/** Which staves to draw: all, or only yours (shared with another part when the page prints it so). */
function visibleParts(): boolean[] {
  return visibleStaves(song.value!.parts, myPart.value, singleLine.value);
}

async function setStaffMode(next: StaffMode) {
  if (!score || next === staffMode.value) return;
  staffMode.value = next;
  // Laid out once the page is in the new view: the one-line view's box is as wide as its content.
  await nextTick();
  carrySettings({ staves: next });
  noteSetting("staves", () => next);
  const wrap = scrollBox.value?.firstElementChild as HTMLElement | null;
  if (wrap) wrap.style.transform = "";
  leavePieces(wrap);
  window.scrollTo(0, 0);
  score.singleLine = singleLine.value;
  score.setVisible(visibleParts());
  lastTop = -1;
}

function choosePart(index: number) {
  const parts = song.value!.parts;
  const ownStaffChanges = !singleLine.value && staffOf(parts, index) !== staffOf(parts, myPart.value);
  myPart.value = index;
  const name = song.value!.parts[index]!.name;
  // Picking "Basso" in a song not divided keeps "Basso 2" as the choir's part (#107).
  if (!keepChoirPart(remembered.part(props.choir), name, song.value!.voices)) remembered.setPart(props.choir, name);
  rememberSong(props.choir, props.slug, { part: name });
  mixer?.setMaster(index);
  if (mixer) levels.value = mixer.effectiveLevels();
  if (ownStaffChanges && score) {
    score.setVisible(visibleParts());
    lastTop = -1;
  }
}

/** A part as the singer sees it: its place's name in the voice tree, in the site's language (#107). */
function labelOf(name: string | undefined): string {
  return name === undefined ? "" : partLabel(name, song.value?.voices ?? [], lang.value);
}

function pickPart(index: number) {
  choosePart(index);
  askPart.value = firstAsk.value = false;
}

function setOthers(value: number, save = true) {
  others.value = value;
  mixer?.setOthers(value);
  if (mixer) levels.value = mixer.effectiveLevels();
  if (save) carrySettings({ others: value });
}

/** One tap for each way of practising; the slider still fine-tunes the others. */
function setMode(next: MixMode, save = true) {
  mode.value = next;
  mixer?.setOwn(next !== "minus");
  const level = { focus: DEFAULT_OTHERS, equal: 1, minus: 1, solo: 0 }[next];
  setOthers(level, false);
  if (save) {
    carrySettings({ mode: next, others: level });
    noteSetting("mode", () => next);
  }
}

function onOthersSlider(value: number) {
  if (mode.value === "solo" && value > 0) setMode("focus");
  setOthers(value);
  noteSetting("others", () => settingValue(others.value), true);
}

function setRate(value: number, save = true) {
  rate.value = value;
  if (save) {
    carrySettings({ rate: value });
    noteSetting("rate", () => settingValue(rate.value), true);
  }
  mixer?.setRate(value);
  lockScreen?.setRate(value);
}

function setBalance(db: number, mid: Pivot) {
  lowLouder.value = db;
  middle.value = mid;
  carrySettings({ lowLouder: db, middle: mid as 60 | "song" | "moment" });
  if (playerKind.value === "sung") (mixer as SungPlayer).setBalance(db, mid);
}

function setVolume(part: number, value: number) {
  volumes.value = volumes.value.map((v, i) => (i === part ? value : v));
  const s = song.value!;
  rememberSong(props.choir, props.slug, { volumes: Object.fromEntries(s.parts.map((p, i) => [p.name, volumes.value[i]!])) });
  if (playerKind.value === "sung") {
    (mixer as SungPlayer).setVolumes(volumes.value);
    levels.value = mixer!.effectiveLevels();
  }
}

/**
 * Swap the sound: the piano, the sung parts or a concert recording (`rec:<id>`), keeping the
 * place (the same note, when the timing changes), the tempo and the mix.
 */
async function setSound(next: string) {
  if (!song.value || !mixer) return;
  const rec = recordings.value.find((r) => recSound(r) === next);
  if (rec) {
    if (concert.value === rec.id && (switching.value || shownSound.value === next)) {
      // Already playing (opened from this song's own memory or as its newest): the tap still
      // makes it the concert the next songs open on.
      carrySettings({ concert: rec.id });
      return;
    }
    concert.value = rec.id;
    lastConcert.value = rec.id;
    rememberSong(props.choir, props.slug, { concert: rec.id });
    carrySettings({ concert: rec.id });
    track("sound_choice", { ...where(), value: "concert" });
    noteSetting("sound", () => "concert");
    await loadConcert(rec);
    return;
  }
  if (next !== "piano" && next !== "sung") return;
  if (next === sound.value && concert.value === null && (switching.value || next === shownSound.value)) {
    // Already playing, as after a carried recording that failed as the song opened: it still ends Konsertti.
    carrySettings({ concert: null });
    return;
  }
  const load = ++concertLoad;
  const before = sound.value;
  const fromConcert = playerKind.value === "concert";
  concertFailed.value = false;
  switchFailed.value = null;
  if (concert.value !== null) {
    concert.value = null;
    rememberSong(props.choir, props.slug, { concert: undefined });
  }
  sound.value = next;
  carrySettings({ sound: next, concert: null });
  if (next === "sung") endSungDot();
  track("sound_choice", { ...where(), value: next });
  noteSetting("sound", () => next);
  if (next === "sung") {
    // From a recording, a failed load leaves the recording on and chosen; from the piano, the
    // piano plays on and the Laulu choice stays, as before (its own notice says so).
    if (!(await loadSung()) && fromConcert && load === concertLoad) { keepPlayingChoice(before); switchFailed.value = "singingFailedConcert"; }
    return;
  }
  // Piano: a sung load still under way is dropped, and singing or a recording that plays hands back.
  sungLoad++;
  switching.value = false;
  if (playerKind.value !== "sung" && playerKind.value !== "concert") return;
  // The piano is made first: the sound playing now stays until it is ready (round 2 of the design).
  let piano: MidiPlayer | FilePlayer;
  try {
    piano = await createPiano(song.value);
  } catch (error) {
    console.warn(`piano not played: ${String(error)}`);
    if (load === concertLoad) { keepPlayingChoice(before); switchFailed.value = "pianoFailed"; }
    return;
  }
  if (load !== concertLoad || !mixer || gone) { piano.destroy(); return; }
  handoff = { resume: mixer.playing, t: mixer.time() };
  lockScreen?.showPosition(handoff.t);
  mixer.pause();
  mixer.destroy();
  mixer = null;
  try {
    const here = switchTimeline(null, null, handoff.t);
    playerKind.value = pianoKind();
    await takeOver(piano, here, handoff.resume);
  } finally {
    handoff = null;
  }
}

/** The recording a song opens on, from the carried Konsertti choice and this song's own memory. */
function openingConcert(carriedConcert: string | null | undefined, songConcert: string | undefined): Recording | null {
  const find = (id: string | null | undefined) => recordings.value.find((r) => r.id === id) ?? null;
  if (carriedConcert === undefined) return find(songConcert);
  if (carriedConcert === null) return null;
  return find(carriedConcert) ?? find(songConcert) ?? recordings.value[0] ?? null;
}

/** After a failed switch: the choice goes back to the sound still playing, and so does its memory. */
function keepPlayingChoice(before: string, carry = true) {
  const rec = playerKind.value === "concert" ? playingConcert.value : null;
  concert.value = rec?.id ?? null;
  if (rec) lastConcert.value = rec.id;
  sound.value = before === "sung" ? "sung" : "piano";
  // A recording that failed as the song opened leaves both choices as they were, to try again.
  if (!carry) return;
  carrySettings({ sound: sound.value, concert: rec?.id ?? null });
  rememberSong(props.choir, props.slug, { concert: rec?.id });
}

function stepTempo(delta: number) {
  setRate(Math.min(1.5, Math.max(0.5, Math.round((rate.value + delta) * 100) / 100)));
}

/** Turns the loop on (at the remembered section, else four bars from here) or off. */
function setLoopOn(on: boolean) {
  if (!mixer || !passes.value.length || on === loopOn.value) return;
  if (on && !loop.value) saveLoop(loopFrom(passes.value, seenTime()));
  loopOn.value = on;
  noteSetting("loop", () => (on ? "on" : "off"));
  if (on) intoLoop();
}

/** Moves the loop's first or last bar one step. */
function stepLoop(which: "from" | "to", delta: number) {
  if (!loop.value) return;
  saveLoop(moveEnd(loop.value, which, delta, passes.value.length));
  intoLoop();
}

/** Puts the loop's first or last bar at the bar playing now. */
function loopHere(which: "from" | "to") {
  if (!loop.value || !mixer) return;
  const here = loopFrom(passes.value, seenTime()).from;
  saveLoop(moveEnd(loop.value, which, here - loop.value[which], passes.value.length));
  intoLoop();
}

function saveLoop(next: Loop) {
  loop.value = next;
  loopCleared.value = false;
  rememberLoop(next);
}

/** When the music is outside the loop, it moves to the loop's start. */
function intoLoop() {
  const span = loopSpan.value;
  if (!span || !mixer) return;
  const t = loopGuard.place(mixer.time());
  if (t < span[0] - 0.01 || t >= span[1] - 0.05) seek(span[0]);
  else loopGuard.moved(t, performance.now());
}

/** "Tahti 12", or "Tahti 12 (2.)" for the second time a repeat plays it. */
function passLabel(index: number): string {
  const p = passes.value[index];
  if (!p) return "";
  const repeated = passes.value.some((q) => q.measure === p.measure && q.round > 1);
  return `${t.value.bar} ${p.measure + 1}${repeated ? ` (${p.round}.)` : ""}`;
}

/** The loop's bars as the dock shows them: "5–8". */
const loopBars = computed(() => {
  const l = shownLoop.value;
  const a = l && passes.value[l.from];
  const b = l && passes.value[l.to];
  return a && b ? (l.from === l.to ? `${a.measure + 1}` : `${a.measure + 1}–${b.measure + 1}`) : "";
});

/**
 * Space plays and pauses on a computer (#151). The keyup is cancelled too, or a button
 * last clicked would also be pressed. Text fields, ticks, sliders and the open
 * Säädöt sheet or a dialog keep their own Space, so it still ticks a box or presses "Lähetä".
 */
function spacePlays(el: Element): boolean {
  if (typesText(el)) return false;
  if (el instanceof HTMLInputElement || el.closest("summary")) return false;
  return !el.closest('.sheet, [role="dialog"]');
}
function onKey(event: KeyboardEvent) {
  if (event.key === "Escape" && pressMenu.value) { closePress(); return; }
  if (event.code !== "Space" && event.key !== " ") return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  // With a panel open Space is the panel's, wherever the focus was left.
  if (sheetOpen.value || askPart.value || flagging.value || pressMenu.value) return;
  if (event.target instanceof Element && !spacePlays(event.target)) return;
  event.preventDefault();
  if (event.type === "keydown" && !event.repeat) void togglePlay();
}

async function togglePlay() {
  finishCue();
  if (!mixer) {
    if (handoff) playing.value = handoff.resume = !handoff.resume;
    return;
  }
  // During a drag the sound only waits: a press decides whether letting go plays.
  if (drag?.moved) {
    drag.resume = !drag.resume;
    scrubPlays.value = drag.resume;
    return;
  }
  if (mixer.playing) mixer.pause();
  else {
    if (loopSpan.value) intoLoop();
    else if (duration.value && mixer.time() >= duration.value - 0.05) seek(0);
    // Before anything is awaited: an iPhone starts the silent element only from the tap.
    lockScreen?.playing(true);
    armStart();
    await mixer.play();
  }
  playing.value = mixer.playing;
  levels.value = mixer.effectiveLevels();
}

/** Jumps to a bar's play-through nearest where we are now (a repeat has several). */
function jumpTo(barIndex: number) {
  if (!timing || !mixer) return;
  const t = nearest(startsOf(timing, barIndex), seenTime());
  if (t !== null) seek(t);
}

function seekTo(event: Event) {
  const t = Number((event.target as HTMLInputElement).value);
  if (mixer) seek(t);
  else if (handoff) handoff.t = t;
}

/** The singer starts the music: with an audio delay the score starts from where it stands now (#208). */
function armStart() {
  if (audioDelay.value && mixer) startAnchor.arm(mixer.time(), performance.now());
}

/** Moves the music: a move past the loop's end is not the loop reaching it. */
function seek(t: number, auto = false) {
  finishCue();
  trace?.pause();
  mixer?.seek(t);
  // The singer's own seek shows at once; the loop's wrap reaches the score when it is heard (#208).
  if (!auto) {
    // The score's clock starts at `t` once the music runs, not from the player's report, which may still be the old place.
    if (audioDelay.value) startAnchor.arm(t, performance.now());
    delayLine.jumpTo(performance.now(), t);
    tailUntil = 0;
  } else {
    smoothClock.release();
    startAnchor.clear();
  }
  loopGuard.moved(t, performance.now());
  // The lock screen's bar moves on by itself: tell it of the jump (with no frames, nothing else will).
  // `t`, not the player's clock, which may still give the old place (midi.ts).
  lockScreen?.showPosition(t);
}

/**
 * Flagging the score (#41): a singer in a private choir says what is wrong and
 * where, and it waits for Eero on /admin. The open list takes no flags.
 */
const canFlag = computed(() => me.value?.choirs.some((c) => c.id === props.choir && !c.public && !c.staging) ?? false);
/** `bar` turns into a number once typed in: Vue reads a number field as one. */
const flagging = ref<{ problems: FlagProblem[]; bar: string | number; note: string; name: string } | null>(null);
const flagError = ref("");
const flagSending = ref(false);
const flagThanks = ref(false);
let flagThanksTimer: number | undefined;

function startFlag() {
  sheetOpen.value = false;
  // A finger drag still under way lands paused too.
  if (drag?.moved) drag.resume = false;
  if (mixer?.playing) {
    mixer.pause();
    playing.value = false;
  }
  flagError.value = "";
  flagging.value = { problems: [], bar: String(bar.value), note: "", name: "" };
}

async function sendFlag() {
  const f = flagging.value!;
  if (!f.problems.length && !f.note.trim()) {
    flagError.value = words().flagNeedSomething;
    return;
  }
  const typed = String(f.bar).trim();
  const barNumber = typed ? Number(typed) : null;
  flagSending.value = true;
  flagError.value = "";
  try {
    const { id } = await postJson<{ id: number }>(
      `/api/songs/${encodeURIComponent(props.choir)}/${encodeURIComponent(props.slug)}/flags`,
      { problems: f.problems, bar: barNumber, note: f.note, name: f.name, part: song.value!.parts[myPart.value]?.name });
    song.value!.flags.unshift({ id, bar: barNumber, problems: [...f.problems], note: f.note.trim() || null,
      created_at: new Date().toISOString() });
    flagging.value = null;
    flagThanks.value = true;
    window.clearTimeout(flagThanksTimer);
    flagThanksTimer = window.setTimeout(() => { flagThanks.value = false; }, 4000);
  } catch (error) {
    flagError.value = (error as Error).message;
  } finally {
    flagSending.value = false;
  }
}

/** "Tahti 12 · Väärä nuotti · the note": one open flag on the settings sheet. */
function flagLine(f: Song["flags"][number]): string {
  return [f.bar ? `${words().bar} ${f.bar}` : "", problemLabels(f.problems), f.note ?? ""].filter(Boolean).join(" · ");
}

function dismissHint() {
  showHint.value = false;
  localStorage.setItem("stemmanauhat:hint-seen", "1");
}

/**
 * Telling singers a song can be heard sung (#84): on a song with singing, a dot on
 * Säädöt for a singer who has never chosen Laulu, and in Säädöt the Ääni row lit up
 * with a dot on Laulu. It stays until Laulu has been tried once on this device
 * (Eero, 2026-10-18). It never covers the score and never plays anything by itself.
 */
const SUNG_TRIED_KEY = "stemmanauhat:sung-tried";
const sungDotWanted = ref(false);
const showSungDot = computed(() => sungDotWanted.value && hasSung.value && !loading.value && !failure.value);
/** Säädöt shows the Ääni row lit up while the dot is wanted. */
const soundLit = computed(() => sheetOpen.value && showSungDot.value);
function endSungDot() {
  sungDotWanted.value = false;
  localStorage.setItem(SUNG_TRIED_KEY, "1");
}

function closePanels() {
  sheetOpen.value = false;
}

/**
 * A tap on the score plays or pauses; in the "Oma" page view a tap on a note
 * moves there instead (not while the dock is hidden: then a tap pauses). With a panel open it just closes the panel.
 */
function onScoreClick(event: MouseEvent) {
  if (pressJustOpened) { pressJustOpened = false; return; }
  if (pressMenu.value) { closePress(); return; }
  if (dragJustEnded) { dragJustEnded = false; return; }
  if (showHint.value) dismissHint();
  if (sheetOpen.value) { closePanels(); return; }
  // With the dock hidden, a tap must pause: it is the way back to the dock.
  if (!singleLine.value && !dockHidden.value && seekToNote(event)) return;
  void togglePlay();
}

/**
 * While the dock is hidden, a tap anywhere that is not a control pauses: it is the way back to the
 * dock. The score has its own tap (onScoreClick); the loop handles stop theirs; the bar-hold menu,
 * the panels' backdrops, the hint card and every button, link or field keep their own.
 * Whether the dock was hidden is read as the tap begins (capture phase), before any handler of the
 * tap runs: a backdrop that closes Säädöt, or the play button, hides the dock during the same click.
 */
const OWN_TAP = "button, a, input, select, textarea, label, [role='menu'], .press-scrim, .backdrop, .picker-backdrop, .hint-card";
let hiddenAtTap = false;
function onTapStart() { hiddenAtTap = dockHidden.value && !pressMenu.value; }
function onPageTap(event: MouseEvent) {
  if (!hiddenAtTap) return;
  hiddenAtTap = false;
  // The path as dispatched: an element the tap removed still names its old ancestors here.
  const path = event.composedPath().filter((el): el is Element => el instanceof Element);
  if (path.some((el) => el === scoreBox.value || el.matches(OWN_TAP))) return;
  onScoreClick(event);
}
document.addEventListener("click", onTapStart, true);
document.addEventListener("click", onPageTap);

/** Moves to the note tapped, in the play-through nearest now; playing or paused stays as it was. */
function seekToNote(event: MouseEvent): boolean {
  const box = scoreBox.value;
  if (!box || !score || !timing || !mixer) return false;
  const rect = box.getBoundingClientRect();
  const note = score.noteAt(event.clientX - rect.left, event.clientY - rect.top);
  const t = note ? timeOf(timing, note.measure, note.beat, seenTime()) : null;
  if (t === null) return false;
  seek(t);
  return true;
}

/**
 * In the one-line view, dragging the score sideways moves through the song:
 * left is forward. A tap without moving is still a tap.
 */
interface Drag { pointer: number; startX: number; startT: number; t: number; moved: boolean; resume: boolean }
let drag: Drag | null = null;
let dragJustEnded = false;
const DRAG_THRESHOLD = 8;

function onPointerDown(event: PointerEvent) {
  // A new press replaces a drag left by a press let go off the score.
  if (pinch || !event.isPrimary) { cancelPress(); return; }
  startPress(event);
  if (!singleLine.value || !mixer || !curve) return;
  const t = seenTime();
  drag = { pointer: event.pointerId, startX: event.clientX, startT: t, t, moved: false, resume: false };
}

function onPointerMove(event: PointerEvent) {
  movePress(event);
  if (pinch || !drag || event.pointerId !== drag.pointer || !curve || !mixer) return;
  const dx = event.clientX - drag.startX;
  if (!drag.moved && Math.abs(dx) < DRAG_THRESHOLD) return;
  if (!drag.moved) {
    drag.moved = true;
    // A drag is never also a hold: one threshold, so the two cannot both start.
    cancelPress();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    // The sound waits while the score is dragged and starts again where it is let go.
    drag.resume = mixer.playing;
    if (drag.resume) mixer.pause();
  }
  drag.t = Math.min(duration.value, timeAfter(curve, drag.startT, -dx));
}

function onPointerUp(event: PointerEvent) {
  cancelPress();
  if (!drag || event.pointerId !== drag.pointer) return;
  if (drag.moved && mixer) {
    seek(drag.t);
    if (drag.resume) { lockScreen?.playing(true); armStart(); void mixer.play(); }
    // Swallow the click that may end a drag, but only that one: browsers do not
    // always send it, and a stale flag would eat the next real tap.
    dragJustEnded = true;
    window.setTimeout(() => { dragJustEnded = false; }, 0);
  }
  drag = null;
  scrubPlays.value = null;
}

/**
 * The bar menu (#158): a finger held still on the score for PRESS_MS opens a small menu by
 * it for the bar under it: repeat that bar (or FIRST_LOOP_BARS from it), move the loop's ends
 * there, play from there, flag it. A right click opens it on a computer. Eero picked the bubble
 * at the finger over a sheet from the bottom, which covered the bar (2026-12-05).
 */
const PRESS_MS = 500;
/**
 * The open menu: the point held, its bar, the bar's top and bottom on the screen (the bubble
 * keeps clear of them), and the window width it was placed for.
 */
const pressMenu = ref<{ x: number; y: number; pass: number; top: number; bottom: number; width: number } | null>(null);
let press: { pointer: number; x: number; y: number; timer: number } | null = null;
/** The menu opened under a finger still held: the click its release may send is not a tap (nor the menu's close). */
let pressJustOpened = false;
/** The pressed bar, shaded while the menu is open. */
const pressBoxes = computed(() => {
  void layoutVersion.value;
  const m = pressMenu.value && passes.value[pressMenu.value.pass]?.measure;
  if (m === undefined || m === null || !score) return [];
  return score.barBoxes().filter((b) => b.measure === m);
});

function startPress(event: PointerEvent) {
  cancelPress();
  // The click a held release may send comes after its pointerup, in a task of its own, and
  // may not come at all: the next press ends the wait for it.
  pressJustOpened = false;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  const { pointerId, clientX, clientY } = event;
  press = { pointer: pointerId, x: clientX, y: clientY, timer: window.setTimeout(() => openPress(clientX, clientY, true), PRESS_MS) };
}
function movePress(event: PointerEvent) {
  if (press && event.pointerId === press.pointer && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= DRAG_THRESHOLD) cancelPress();
}
/** A press let go off the score never reaches its pointerup: leaving the score ends it. */
function onPointerLeave(event: PointerEvent) {
  if (press && event.pointerId === press.pointer) cancelPress();
}
function cancelPress() {
  if (press) window.clearTimeout(press.timer);
  press = null;
}
function openPress(x: number, y: number, held: boolean) {
  if (!soundReady.value) return; // Its choices play or loop: nothing to do before the piano is in.
  press = null;
  if (pinch || handleDrag.value || !mixer || !passes.value.length) return;
  const at = passAtPoint(x, y, loopFrom(passes.value, seenTime()).from);
  if (at === null) return;
  if (held) {
    // A one-line drag that never moved is now the press: letting go neither taps nor seeks.
    drag = null;
    pressJustOpened = true;
    navigator.vibrate?.(15);
  }
  if (sheetOpen.value) closePanels();
  if (showHint.value) dismissHint();
  // The piece of the bar on the row held (a bar broken over two rows has two).
  const r = loopLayer.value!.getBoundingClientRect();
  const measure = passes.value[at]!.measure;
  const pieces = score!.barBoxes().filter((b) => b.measure === measure);
  const piece = pieces.sort((a, b) => Math.abs((a.top + a.bottom) / 2 + r.top - y) - Math.abs((b.top + b.bottom) / 2 + r.top - y))[0];
  const top = piece ? piece.top + r.top - AREA_PAD : y;
  const bottom = piece ? piece.bottom + r.top + AREA_PAD : y;
  pressMenu.value = { x, y, pass: at, top, bottom, width: window.innerWidth };
}
function closePress() {
  pressMenu.value = null;
  menuDown = false;
}
/**
 * The finger that opened the menu lets go over the backdrop or, on a short screen, over an item,
 * and that release's click lands there: only a press begun on the backdrop or the menu counts.
 * A tap beside the menu closes it. A keyboard's click (detail 0) has no press and always counts.
 */
let menuDown = false;
function onScrimClick() {
  if (menuDown) closePress();
}
function onMenuClick(event: MouseEvent) {
  if (!menuDown && event.detail > 0) event.stopPropagation();
}
/** The phone's own long-press menu (copy, save image) never shows on the score; a right click opens ours. */
function onScoreContextMenu(event: MouseEvent) {
  event.preventDefault();
  if (pressMenu.value || pressJustOpened || press) return;
  // The keyboard's menu key gives no point (0, 0): it opens the menu for the bar playing now.
  const c = cursor.value?.getBoundingClientRect();
  if (event.clientX === 0 && event.clientY === 0 && c) openPress(c.left + c.width / 2, c.top + c.height / 2, false);
  else openPress(event.clientX, event.clientY, false);
}

/** Repeats `bars` bars from the pressed one: the loop is on, and the music at its start. */
function pressLoopFrom(bars: number) {
  const m = pressMenu.value;
  closePress();
  if (!m || !mixer) return;
  saveLoop({ from: m.pass, to: Math.min(passes.value.length - 1, m.pass + bars - 1) });
  if (!loopOn.value) {
    loopOn.value = true;
    noteSetting("loop", () => "on");
  }
  seek(passes.value[m.pass]!.start);
}
/** Puts the loop's first or last bar at the pressed bar (the other end moves too if they would cross). */
function pressLoopEnd(which: "from" | "to") {
  const m = pressMenu.value;
  closePress();
  if (!m || !loop.value) return;
  saveLoop(moveEnd(loop.value, which, m.pass - loop.value[which], passes.value.length));
  intoLoop();
}
function pressLoopOff() {
  closePress();
  setLoopOn(false);
}
async function pressPlayFrom() {
  const m = pressMenu.value;
  closePress();
  if (!m || !mixer) return;
  // A loop the bar is outside of would take the music back to its start: playing from
  // here leaves the loop, playing or paused alike.
  const l = loop.value;
  if (loopOn.value && l && (m.pass < l.from || m.pass > l.to)) setLoopOn(false);
  seek(passes.value[m.pass]!.start);
  if (!mixer.playing) await togglePlay();
}
function pressFlag() {
  const m = pressMenu.value;
  closePress();
  if (!m) return;
  startFlag();
  if (flagging.value) flagging.value.bar = String(passes.value[m.pass]!.measure + 1);
}
function pressSettings() {
  closePress();
  sheetOpen.value = true;
}
/** How many bars "Toista N tahtia tästä" repeats from the pressed bar: fewer at the song's end. */
const pressBars = computed(() => (pressMenu.value ? Math.min(FIRST_LOOP_BARS, passes.value.length - pressMenu.value.pass) : 0));
/**
 * The bubble stays on screen and off the pressed bar: below the bar (above the dock) when
 * the menu fits there or there is more room there than above it, else above the bar. A menu
 * taller than its room scrolls, and on a screen too short for either it may cover the bar
 * rather than go off the screen. A turned phone closes it (onResize).
 */
const PRESS_MENU_WIDTH = 248;
/** About the menu's height with every item: below the bar when this fits. */
const PRESS_MENU_FITS = 300;
const PRESS_GAP = 8;
const PRESS_MIN_ROOM = 160;
const pressBubbleStyle = computed(() => {
  const m = pressMenu.value;
  if (!m) return {};
  const w = Math.min(PRESS_MENU_WIDTH, window.innerWidth - 16);
  const left = Math.min(Math.max(8, m.x - w / 2), window.innerWidth - w - 8);
  const floor = window.innerHeight - dockRoom.value;
  const below = floor - m.bottom - 2 * PRESS_GAP;
  const above = m.top - 2 * PRESS_GAP;
  if (below >= PRESS_MENU_FITS || below >= above) {
    const top = Math.min(m.bottom + PRESS_GAP, Math.max(PRESS_GAP, floor - PRESS_GAP - PRESS_MIN_ROOM));
    return { left: `${left}px`, width: `${w}px`, top: `${top}px`, maxHeight: `${floor - PRESS_GAP - top}px` };
  }
  // Its lower edge: just above the bar, but low enough for PRESS_MIN_ROOM (covering the bar if it must).
  const edge = Math.max(m.top - PRESS_GAP, Math.min(PRESS_GAP + PRESS_MIN_ROOM, floor - PRESS_GAP));
  return { left: `${left}px`, width: `${w}px`, bottom: `${window.innerHeight - edge}px`, maxHeight: `${edge - PRESS_GAP}px` };
});
</script>

<template>
  <RefusedView v-if="refused" :status="refused" :email="me?.email" />
  <main v-else class="player" @pointerdown.capture="interruptCue" @keydown.capture="interruptCue" :class="{ 'one-line': singleLine }"
    :style="{ paddingBottom: `${dockRoom + (singleLine ? 0 : 16)}px` }">
    <div ref="smallViewport" class="small-viewport" aria-hidden="true"></div>
    <p v-if="loading" class="hint page">{{ loadingNote || t.loading }}</p>
    <p v-else-if="failure" class="error page" role="alert">
      {{ t.loadFailed }} {{ failure }}
      <button type="button" class="link" @click="reload">{{ t.retry }}</button>
    </p>

    <template v-else-if="song">
      <div v-if="pinching" class="pinch-size" aria-hidden="true">{{ Math.round(zoom * 100) }} %</div>
      <div ref="scrollBox" class="score-scroll" :class="{ 'single-line': singleLine }" data-testid="score-scroll"
        @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp"
        @pointercancel="onPointerUp" @pointerleave="onPointerLeave" @touchstart.passive="onTouchStart" @touchmove="onTouchMove"
        @touchend="onTouchEnd" @touchcancel="onTouchEnd" @wheel="onWheel" @gesturestart="onGestureStart"
        @gesturechange="onGestureChange" @gestureend="onGestureEnd" @contextmenu="onScoreContextMenu">
        <div class="score-wrap">
          <div ref="scoreBox" class="score" data-testid="score" @click="onScoreClick"></div>
          <div ref="loopLayer" class="loop-layer" aria-hidden="true">
            <div v-for="(b, i) in pressBoxes" :key="`p${i}`" class="press-area"
              :style="{ transform: `translate(${b.x0}px, ${b.top - AREA_PAD}px)`, width: `${b.x1 - b.x0}px`, height: `${b.bottom - b.top + 2 * AREA_PAD}px` }"></div>
            <div v-for="(b, i) in loopBoxes" :key="i" class="loop-area" data-testid="loop-area"
              :style="{ transform: `translate(${b.x0}px, ${b.top - AREA_PAD}px)`, width: `${b.x1 - b.x0}px`, height: `${b.bottom - b.top + 2 * AREA_PAD}px` }"></div>
            <template v-if="handles">
              <div v-for="w in (['from', 'to', 'mid'] as const)" :key="w" class="loop-handle" :class="[w, { active: handleDrag?.which === w }]"
                :data-testid="`loop-handle-${w}`"
                :style="{ transform: `translate(${handles[w].x}px, ${handles[w].top}px)`, height: `${handles[w].bottom - handles[w].top}px` }"
                @pointerdown="onHandleDown(w, $event)" @click.stop><span class="grip"></span><span v-if="w === 'mid'" class="arrows">‹ ›</span></div>
            </template>
          </div>
          <svg ref="traceSvg" class="pitch-trace" width="1" height="1" aria-hidden="true">
            <g ref="traceLayer" fill="none" stroke="#dc4a08" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
            <circle ref="traceHead" visibility="hidden" r="4.3" fill="#dc4a08" stroke="white" stroke-width="1.5"/>
          </svg>
          <div ref="cursor" class="cursor" data-testid="cursor" aria-hidden="true"></div>
        </div>
        <div ref="signatureBox" class="signature" data-testid="signature" aria-hidden="true" hidden></div>
      </div>


      <!-- The bar menu (#158): a finger held on the score opens it by the finger. -->
      <template v-if="pressMenu">
        <div class="press-scrim" @pointerdown="menuDown = true" @click="onScrimClick" @contextmenu.prevent="closePress"></div>
        <div class="press-menu" role="menu" @pointerdown="menuDown = true" @click.capture="onMenuClick" :aria-label="passLabel(pressMenu.pass)" data-testid="press-menu" :style="pressBubbleStyle">
          <div class="press-title">{{ passLabel(pressMenu.pass) }}</div>
          <button type="button" role="menuitem" @click="pressLoopFrom(1)"><span class="ico"><Icon name="loop" :size="20" /></span>{{ t.repeatBar }}</button>
          <button v-if="pressBars > 1" type="button" role="menuitem" @click="pressLoopFrom(pressBars)"><span class="ico"><Icon name="loop" :size="20" /></span>{{ t.repeatBarsFrom(pressBars) }}</button>
          <template v-if="loopOn && loop">
            <button v-if="pressMenu.pass !== loop.from" type="button" role="menuitem" @click="pressLoopEnd('from')"><span class="ico">⇤</span>{{ t.loopStartHere }}</button>
            <button v-if="pressMenu.pass !== loop.to" type="button" role="menuitem" @click="pressLoopEnd('to')"><span class="ico">⇥</span>{{ t.loopEndHere }}</button>
            <button type="button" role="menuitem" @click="pressLoopOff"><span class="ico">✕</span>{{ t.loopOffNow }}</button>
          </template>
          <button type="button" role="menuitem" @click="pressPlayFrom"><span class="ico">▶</span>{{ t.playFromBar }}</button>
          <button v-if="canFlag" type="button" role="menuitem" @click="pressFlag"><span class="ico">⚑</span>{{ t.flagBar }}</button>
          <button type="button" role="menuitem" @click="pressSettings"><span class="ico">⚙</span>{{ t.settings }}…</button>
        </div>
      </template>

      <!-- A one-time hint: a small card above the dock, like the other sheets. -->
      <div v-if="showHint && !askPart && !sheetOpen && !flagging" class="hint-card" role="note" :style="{ bottom: `${dockRoom + 12}px` }">
        <ul>
          <!-- With the dock hidden a tap pauses in "Oma" too (onScoreClick). -->
          <li v-if="singleLine || dockHidden"><Icon name="tap" :size="20" /><span><b>{{ t.tapWord }}</b>{{ t.tapPlay }}</span></li>
          <li v-else><Icon name="tap" :size="20" /><span><b>{{ t.tapWord }}</b>{{ t.tapMove }}</span></li>
          <li v-if="singleLine"><Icon name="scroll" :size="20" /><span><b>{{ t.dragWord }}</b>{{ t.dragMove }}</span></li>
          <li><Icon name="loop" :size="20" /><span><b>{{ t.holdWord }}</b>{{ t.holdMenu }}</span></li>
        </ul>
        <button type="button" @click="dismissHint">{{ t.gotIt }}</button>
      </div>

      <!-- Säädöt: a sheet just above the dock; a tap on the dimmed score closes it. -->
      <div v-if="sheetOpen" class="backdrop" @click="closePanels"></div>
      <!-- No taller than the screen above the dock: Lisäasetukset's part rows scroll within it. -->
      <div v-if="sheetOpen" class="sheet"
        :style="{ bottom: `${dockHeight - 1}px`, maxHeight: `calc(100dvh - ${dockHeight}px - env(safe-area-inset-top) - 8px)` }">
        <div class="handle" aria-hidden="true"></div>
        <ul v-if="song.flags.length" class="flags" :aria-label="t.reportedProblems">
          <li v-for="f in song.flags" :key="f.id">{{ t.reportedProblem }} {{ flagLine(f) }}</li>
        </ul>
        <div class="section-label">{{ t.listening }}</div>
        <!-- A recording plays as it was sung: no mix modes and no tempo (eeron-omat-taskit#344). -->
        <template v-if="playerKind !== 'concert'">
          <div class="segmented modes" role="group" :aria-label="t.howYouListen">
            <button v-for="m in MODES" :key="m.id" type="button" :class="{ on: mode === m.id }"
              :aria-pressed="mode === m.id" @click="setMode(m.id)">{{ m.label }}</button>
          </div>
          <div class="mode-hint">{{ MODES.find((m) => m.id === mode)?.hint }}</div>
        </template>
        <template v-if="hasSung || recordings.length">
          <div class="setting" :class="{ lit: soundLit }">
            <span class="row-label">{{ t.sound }}</span>
            <div class="segmented" :class="soundButtons === 2 ? 'two' : 'sounds'" role="group" :aria-label="t.sound"
              data-testid="sound-choice">
              <button type="button" :class="{ on: shownSound === 'piano' }" :aria-pressed="shownSound === 'piano'"
                @click="setSound('piano')">{{ t.piano }}</button>
              <button v-if="hasSung" type="button" :class="{ on: shownSound === 'sung' }" :aria-pressed="shownSound === 'sung'"
                @click="setSound('sung')">{{ t.sung }}<span v-if="soundLit" class="sung-dot"
                  data-testid="sung-dot-choice"></span></button>
              <button v-if="concertChoice" type="button" :class="{ on: shownSound.startsWith('rec:') }"
                :aria-pressed="shownSound.startsWith('rec:')" data-testid="concert-choice"
                @click="setSound(recSound(concertChoice))">{{ t.concertChoice }}</button>
            </div>
          </div>
          <div v-if="concert && recordings.length > 1" class="setting">
            <span class="row-label">{{ t.concertPick }}</span>
            <select class="concert-pick" :value="`rec:${concert}`" :aria-label="t.concertPick" data-testid="concert-pick"
              @change="setSound(($event.target as HTMLSelectElement).value)">
              <option v-for="r in recordings" :key="r.id" :value="recSound(r)">{{ r.name }}</option>
            </select>
          </div>
          <div v-if="soundLit" class="mode-hint sung-tip">{{ t.sungTip }}</div>
          <div v-if="switching" class="mode-hint">{{ concert ? t.loadingConcert : t.loadingSinging }}</div>
          <div v-else-if="concertFailed" class="mode-hint">{{ t.concertFailed }}</div>
          <div v-else-if="switchFailed" class="mode-hint" data-testid="switch-failed">{{ t[switchFailed] }}</div>
          <div v-else-if="!concert && sound === 'sung' && playerKind !== 'sung'" class="mode-hint">{{ t.singingFailed }}</div>
        </template>
        <div v-if="playerKind === 'concert'" class="mode-hint">{{ t.concertHint }}</div>
        <div v-if="playerKind !== 'concert'" class="setting">
          <span class="row-label">{{ t.tempo }}</span>
          <div class="stepper" role="group" :aria-label="t.tempo">
            <button type="button" :aria-label="t.slower" :disabled="rate <= 0.5" @click="stepTempo(-0.05)">−</button>
            <button type="button" class="value" :aria-label="t.normalTempo" @click="setRate(1)">
              {{ rate === 1 ? t.normal : `${Math.round(rate * 100)} %` }}</button>
            <button type="button" :aria-label="t.faster" :disabled="rate >= 1.5" @click="stepTempo(0.05)">+</button>
          </div>
        </div>
        <!-- Kertaus (#147): repeat a section of whole bars. The steppers move a bar at a time; a tap
             on the bar number puts that end at the bar playing now. -->
        <div class="setting">
          <span class="row-label">{{ t.loop }}</span>
          <div class="segmented two" role="group" :aria-label="t.loop">
            <button type="button" :class="{ on: !loopOn }" :aria-pressed="!loopOn" @click="setLoopOn(false)">{{ t.loopOff }}</button>
            <button type="button" :class="{ on: loopOn }" :aria-pressed="loopOn" @click="setLoopOn(true)">{{ t.loopOn }}</button>
          </div>
        </div>
        <template v-if="loopOn && loop">
          <div v-for="end in (['from', 'to'] as const)" :key="end" class="setting">
            <span class="row-label">{{ end === "from" ? t.loopStart : t.loopEnd }}</span>
            <div class="stepper" role="group" :aria-label="end === 'from' ? t.loopStart : t.loopEnd">
              <button type="button" :aria-label="t.barEarlier" :disabled="loop[end] <= 0" @click="stepLoop(end, -1)">−</button>
              <button type="button" class="value" :aria-label="`${end === 'from' ? t.loopStart : t.loopEnd}: ${t.loopHere}`"
                :data-testid="`loop-${end}`" @click="loopHere(end)">{{ passLabel(loop[end]) }}</button>
              <button type="button" :aria-label="t.barLater" :disabled="loop[end] >= passes.length - 1"
                @click="stepLoop(end, 1)">+</button>
            </div>
          </div>
          <div class="mode-hint">{{ t.loopHint }}</div>
        </template>
        <div v-if="loopCleared" class="mode-hint" data-testid="loop-cleared">{{ t.loopCleared }}</div>
        <div class="divider"></div>
        <div class="section-label">{{ t.score }}</div>
        <div class="setting">
          <span class="row-label">{{ t.staves }}</span>
          <div class="segmented two" role="group" :aria-label="t.staves">
            <button type="button" :class="{ on: staffMode === 'all' }" :aria-pressed="staffMode === 'all'"
              @click="setStaffMode('all')">{{ t.allStaves }}</button>
            <button type="button" :class="{ on: staffMode === 'own' }" :aria-pressed="staffMode === 'own'"
              @click="setStaffMode('own')">{{ t.ownStaff }}</button>
          </div>
        </div>
        <div class="setting">
          <span class="row-label">{{ t.scoreSize }}</span>
          <div class="stepper" role="group" :aria-label="t.scoreSize">
            <button type="button" :aria-label="t.smaller" :disabled="zoom <= ZOOMS[0]!" @click="changeZoom(-1)">−</button>
            <span class="value">{{ Math.round(zoom * 100) }} %</span>
            <button type="button" :aria-label="t.larger" :disabled="zoom >= ZOOMS[ZOOMS.length - 1]!"
              @click="changeZoom(1)">+</button>
          </div>
        </div>
        <!-- Lisäasetukset (#117): closed until tapped. Muut stemmat for every song; on a sung song
             also the singing's balance by pitch and each sung part's volume; last, the score download. -->
        <details class="advanced">
          <summary>{{ t.advanced }}</summary>
          <div class="setting">
            <span class="row-label">{{ t.mic }}</span>
            <button type="button" class="mic" :aria-pressed="micOn" :aria-label="t.mic"
              :disabled="!micOn && (!soundReady || switching)" @click="mic.toggle()">
              <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
                <rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6"/>
              </svg>
              {{ micOn ? t.loopOn : t.loopOff }}
            </button>
          </div>
          <div class="mode-hint">{{ t.micHint }}</div>
          <div v-if="micError" class="mode-hint" role="alert">{{ micError }}</div>
          <div v-if="mode !== 'solo' && playerKind !== 'concert'" class="others-row">
            <span class="row-label">{{ t.otherParts }}</span>
            <input type="range" min="0" max="1" step="0.01" :value="others" :aria-label="t.otherPartsVolume"
              @input="onOthersSlider(Number(($event.target as HTMLInputElement).value))" />
            <span class="others-value">{{ Math.round(gainOf(others) * 100) }} %</span>
          </div>
          <div class="others-row">
            <span class="row-label">{{ t.audioDelay }}</span>
            <input type="range" min="0" :max="MAX_AUDIO_DELAY" step="10" :value="audioDelay" :aria-label="t.audioDelay"
              data-testid="audio-delay" @input="setAudioDelay(Number(($event.target as HTMLInputElement).value))" />
            <span class="others-value">{{ audioDelay }} ms</span>
          </div>
          <div class="mode-hint">{{ t.audioDelayHint }}</div>
          <template v-if="hasSung">
            <div class="mode-hint">{{ t.advancedSungOnly }}</div>
            <div class="others-row">
              <span class="row-label">{{ t.lowLouder }}</span>
              <input type="range" min="0" max="12" step="1" :value="lowLouder" :aria-label="t.lowLouder"
                @input="setBalance(Number(($event.target as HTMLInputElement).value), middle)" />
              <span class="others-value">{{ lowLouder }} {{ t.dbPerOctave }}</span>
            </div>
            <div class="setting">
              <span class="row-label">{{ t.middle }}</span>
              <div class="segmented three" role="group" :aria-label="t.middle">
                <button v-for="m in MIDDLES" :key="m" type="button" :class="{ on: middle === m }" :aria-pressed="middle === m"
                  @click="setBalance(lowLouder, m)">{{ m === 60 ? "C4" : m === "song" ? t.middleSong : t.middleMoment }}</button>
              </div>
            </div>
            <div class="mode-hint">{{ middle === 60 ? t.middleCHint : middle === "song" ? t.middleSongHint : t.middleMomentHint }}</div>
            <div v-for="(p, i) in song.parts" :key="p.name" class="others-row">
              <span class="row-label">{{ labelOf(p.name) }}</span>
              <input type="range" min="0" max="2" step="0.05" :value="volumes[i] ?? 1" :aria-label="`${labelOf(p.name)}: ${t.partVolume}`"
                @input="setVolume(i, Number(($event.target as HTMLInputElement).value))" />
              <span class="others-value">{{ Math.round((volumes[i] ?? 1) * 100) }} %</span>
            </div>
          </template>
          <!-- The song's score as a file (#142), under Lisäasetukset (Eero): MusicXML, which MuseScore opens. Whoever may open
               the song may download it, as the player already fetches the same file. -->
          <a class="download" :href="song.base + 'score.musicxml'" :download="`${song.title}.musicxml`"
            data-testid="download-score">{{ t.downloadScore }}</a>
          <div class="mode-hint">{{ t.downloadScoreHint }}</div>
        </details>
        <template v-if="canFlag">
          <div class="divider"></div>
          <button type="button" class="flag-open" @click="startFlag">{{ t.reportProblem }}</button>
        </template>
      </div>

      <div v-if="flagThanks" class="hint-card" role="status" :style="{ bottom: `${dockRoom + 12}px` }">
        <span class="flag-thanks">{{ t.flagThanks }}</span>
        <button type="button" @click="flagThanks = false">{{ t.gotIt }}</button>
      </div>

      <!-- The dock: the position line on its top edge, then one row. -->
      <!-- While the dock is hidden: a thin line on the bottom edge shows how far the song has gone. -->
      <div v-if="dockHidden" ref="miniBar" class="mini-bar">
        <div v-if="creditStrip" class="mini-credit" data-testid="mini-credit" :style="{ height: `${CREDIT_STRIP}px` }">{{ sungCredit(song.parts) }}</div>
        <div class="mini-progress" data-testid="mini-progress" aria-hidden="true"
          :style="{ '--fill': `${duration ? (now / duration) * 100 : 0}%` }">
          <div v-if="loopSpan && duration" class="mini-loop"
            :style="{ left: `${(loopSpan[0] / duration) * 100}%`, width: `${((loopSpan[1] - loopSpan[0]) / duration) * 100}%` }"></div>
        </div>
      </div>

      <section ref="dock" class="dock" :class="{ hidden: dockHidden }" :inert="dockHidden" :data-gains="levels.map((g) => g.toFixed(3)).join(' ')" :data-player="playerKind"
        :data-loop-starts="loopStarts">
        <div v-if="loopSpan && duration" class="loop-band" data-testid="loop-band" aria-hidden="true"
          :style="{ left: `${(loopSpan[0] / duration) * 100}%`, width: `${((loopSpan[1] - loopSpan[0]) / duration) * 100}%` }"></div>
        <input class="progress" type="range" min="0" :max="duration" step="0.1" :value="now" :disabled="!soundReady"
          :style="{ '--fill': `${duration ? (now / duration) * 100 : 0}%` }" :aria-label="t.position"
          @input="seekTo" />
        <div class="dock-row">
          <a :href="`/c/${encodeURIComponent(props.choir)}`" class="back" :aria-label="t.backToSongs">
            <Icon name="chevronLeft" :size="24" /></a>
          <div class="info">
            <span class="info-title">{{ song.title }}</span>
            <span v-if="credits(song)" class="info-credits">{{ credits(song) }}</span>
            <!-- While the loop is on, its bars take the time's place: the dock has no room for both on a phone. -->
            <span class="info-meta">{{ t.bar }} {{ bar }} / {{ barCount }} ·
              <button v-if="loopOn" type="button" class="loop-tag" data-testid="loop-tag" :disabled="!soundReady"
                :aria-label="`${t.loop}: ${t.bar} ${loopBars}`" @click="sheetOpen = true"><Icon name="loop" :size="13" />{{ loopBars }}</button>
              <template v-else><span data-testid="time">{{ clock(now) }}</span> / {{ clock(duration) }}</template></span>
            <!-- The voice's terms: credit it wherever its singing plays (AGENTS.md). -->
            <span v-if="!soundReady" class="info-credits sung-loading" data-testid="sound-loading">{{ loadingNote || t.loadingPiano }}</span>
            <span v-else-if="switching && concert" class="info-credits sung-loading">{{ t.loadingConcert }}</span>
            <span v-else-if="switching && sound === 'sung'" class="info-credits sung-loading">{{ t.loadingSinging }}</span>
            <span v-else-if="playerKind === 'concert' && playingConcert" class="info-credits concert-name" data-testid="concert-name">{{ playingConcert.name }}</span>
            <span v-else-if="playerKind === 'sung'" class="info-credits sung-credit">{{ sungCredit(song.parts) }}</span>
          </div>
          <button type="button" class="own" :aria-label="t.changePart" @click="askPart = true">
            <span class="own-tag">{{ t.ownTag }}</span><span class="own-name">{{ labelOf(song.parts[myPart]?.name) }}</span></button>
          <button type="button" class="play" :aria-label="buttonPlaying ? t.pause : t.play" :disabled="!soundReady"
            :data-sounding="sounding ? '1' : '0'" @click="togglePlay"><Icon :name="buttonPlaying ? 'pause' : 'play'" :size="24" /></button>
          <!-- Säädöt, the loop and the press menu wait for the piano too: what they set goes to the piano,
               and the piano's own start would put the opening settings back over a change (#192 helpers). -->
          <button type="button" class="settings" :class="{ on: sheetOpen, listening: micOn }" :aria-expanded="sheetOpen" :disabled="!soundReady"
            :aria-label="sheetOpen ? t.closeSettings : t.settings" @click="sheetOpen = !sheetOpen">
            <Icon :name="sheetOpen ? 'close' : 'more'" :size="22" />
            <span v-if="showSungDot && !sheetOpen" class="sung-dot" data-testid="sung-dot"></span></button>
        </div>
      </section>

      <!-- Ilmoita virheestä (#41): a sheet from the bottom, over everything, like the part picker. -->
      <template v-if="flagging">
        <div class="picker-backdrop" @click="flagging = null"></div>
        <form class="picker flag-form" role="dialog" :aria-label="t.reportProblem" @submit.prevent="sendFlag">
          <div class="handle" aria-hidden="true"></div>
          <h2>{{ t.reportProblem }}</h2>
          <p>{{ t.flagIntro }}</p>
          <div class="flag-problems" role="group" :aria-label="t.whatsWrong">
            <label v-for="(label, key) in t.flagProblems" :key="key" :class="{ on: flagging.problems.includes(key) }">
              <input v-model="flagging.problems" type="checkbox" :value="key" />{{ label }}</label>
          </div>
          <label class="flag-field flag-bar">{{ t.bar }}
            <input v-model="flagging.bar" type="number" inputmode="numeric" min="1" :max="barCount" /></label>
          <label class="flag-field">{{ t.notes }}
            <textarea v-model="flagging.note" rows="2" maxlength="1000"></textarea></label>
          <label v-if="!me?.email" class="flag-field">{{ t.yourName }}
            <input v-model="flagging.name" type="text" maxlength="100" /></label>
          <p v-if="flagError" class="error" role="alert">{{ flagError }}</p>
          <div class="flag-actions">
            <button type="submit" class="send" :disabled="flagSending">{{ t.send }}</button>
            <button type="button" @click="flagging = null">{{ t.cancel }}</button>
          </div>
        </form>
      </template>

      <!-- Oma stemma: a sheet from the bottom, over everything. On the first visit a part must be picked. -->
      <template v-if="askPart">
        <div class="picker-backdrop" @click="if (!firstAsk) askPart = false;"></div>
        <div class="picker" role="dialog" :aria-label="t.chooseYourPart">
          <div class="handle" aria-hidden="true"></div>
          <h2>{{ t.whichPart }}</h2>
          <p>{{ t.partIntro }}</p>
          <div class="picker-grid">
            <button v-for="(p, i) in song.parts" :key="i" type="button"
              :class="{ mine: i === myPart && !firstAsk }" @click="pickPart(i)">{{ labelOf(p.name) }}</button>
          </div>
        </div>
      </template>
    </template>
  </main>
</template>
