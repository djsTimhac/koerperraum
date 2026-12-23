import {
  HAND_LANDMARK_COUNT,
  LANDMARK_COUNT,
  type HandActivity,
  type HandData,
  type HandFrame,
  type HandSide,
  type PosePoint,
} from './types';

export const RECORDING_FORMAT = 'koerperraum-aufnahme';
export const RECORDING_VERSION = 1;
export const RECORDING_STORAGE_KEY = 'koerperraum.aufnahme.v1';
export const MAX_RECORDING_MS = 8000;
export const MIN_PLAYABLE_FRAMES = 2;

/**
 * Gespeicherter Frame:
 * t = Zeit in Millisekunden seit Beginn
 * p = Bildpunkte als flaches Array: 33 × [x, y, z, visibility]
 * w = Weltpunkte als flaches Array: 33 × [x, y, z] in Metern
 */
export interface RecordedFrame {
  t: number;
  p: number[];
  w: number[];
}

/**
 * Gespeicherte Hand:
 * p = Bildpunkte als flaches Array: 21 × [x, y, z, visibility]
 * w = Weltpunkte als flaches Array: 21 × [x, y, z] in Metern, relativ zum Handgelenk
 * a = optional: Handgelenk-Anker [x, y, z] in Metern (rohe MediaPipe-Welt)
 * s = optional: 'real' oder 'estimated' (fehlt es, gilt die Hand als echt)
 * c = optional: Vertrauen 0..1, act = optionaler Aktivitätshinweis
 */
export interface RecordedHand {
  p: number[];
  w: number[];
  a?: number[];
  s?: 'real' | 'estimated';
  c?: number;
  act?: HandActivity;
}

/** Zeitpunkt der Handerkennung. l = linke Hand, r = rechte Hand (kann null sein). */
export interface RecordedHandFrame {
  t: number;
  l: RecordedHand | null;
  r: RecordedHand | null;
}

export interface Recording {
  format: typeof RECORDING_FORMAT;
  version: typeof RECORDING_VERSION;
  createdAt: string;
  durationMs: number;
  fps: number;
  frames: RecordedFrame[];
  /** Optional: alte Aufnahmen ohne Hände bleiben gültig. */
  hands?: RecordedHandFrame[];
}

export interface WorldSample {
  world: PosePoint[];
}

function round5(value: number): number {
  return Math.round(value * 100000) / 100000;
}

export function packFrame(tMs: number, landmarks: PosePoint[], worldLandmarks: PosePoint[]): RecordedFrame {
  const p: number[] = [];
  const w: number[] = [];

  for (let i = 0; i < LANDMARK_COUNT; i += 1) {
    const point = landmarks[i];
    const world = worldLandmarks[i];
    p.push(round5(point.x), round5(point.y), round5(point.z), round5(point.visibility));
    w.push(round5(world.x), round5(world.y), round5(world.z));
  }

  return { t: Math.max(0, Math.round(tMs)), p, w };
}

function packHand(hand: HandData): RecordedHand {
  const p: number[] = [];
  const w: number[] = [];

  for (let i = 0; i < HAND_LANDMARK_COUNT; i += 1) {
    const point = hand.landmarks[i];
    const world = hand.worldLandmarks[i];
    p.push(round5(point.x), round5(point.y), round5(point.z), round5(point.visibility));
    w.push(round5(world.x), round5(world.y), round5(world.z));
  }

  const anchor = hand.anchor;
  const hasAnchor = anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y) && Number.isFinite(anchor.z);
  return {
    p,
    w,
    ...(hasAnchor ? { a: [round5(anchor.x), round5(anchor.y), round5(anchor.z)] } : {}),
    s: hand.status,
    c: round5(Math.min(1, Math.max(0, hand.confidence))),
    act: hand.activity,
  };
}

/** Packt beide Hände für einen Zeitpunkt. Fehlt eine Hand, wird null gespeichert. */
export function packHandFrame(tMs: number, hands: HandFrame): RecordedHandFrame {
  return {
    t: Math.max(0, Math.round(tMs)),
    l: hands.left ? packHand(hands.left) : null,
    r: hands.right ? packHand(hands.right) : null,
  };
}

/**
 * Macht aus den Roh-Frames eine fertige Aufnahme.
 * Die Zeit beginnt bei 0 und endet beim letzten erkannten Frame.
 * Handdaten werden auf dieselbe Zeitbasis gebracht.
 */
export function finalizeRecording(
  frames: RecordedFrame[],
  createdAt = new Date(),
  handFrames: RecordedHandFrame[] = [],
): Recording | null {
  if (frames.length < MIN_PLAYABLE_FRAMES) return null;

  const start = frames[0].t;
  const normalized = frames
    .map((frame) => ({ t: Math.max(0, frame.t - start), p: frame.p, w: frame.w }))
    .sort((a, b) => a.t - b.t);

  const durationMs = Math.max(1, normalized[normalized.length - 1].t);
  const fps = Math.max(1, Math.round((normalized.length / durationMs) * 1000));

  let hands: RecordedHandFrame[] | undefined;
  if (handFrames.length > 0) {
    const normalizedHands = handFrames
      .map((frame) => ({ t: Math.max(0, frame.t - start), l: frame.l, r: frame.r }))
      .sort((a, b) => a.t - b.t);
    if (normalizedHands.some((frame) => frame.l !== null || frame.r !== null)) {
      hands = normalizedHands;
    }
  }

  return {
    format: RECORDING_FORMAT,
    version: RECORDING_VERSION,
    createdAt: createdAt.toISOString(),
    durationMs,
    fps,
    frames: normalized,
    ...(hands ? { hands } : {}),
  };
}

function isFiniteNumberArray(value: unknown, expectedLength: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === expectedLength &&
    value.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
  );
}

function isRecordedHand(value: unknown): value is RecordedHand {
  if (!value || typeof value !== 'object') return false;
  const hand = value as Partial<RecordedHand>;
  if (!isFiniteNumberArray(hand.p, HAND_LANDMARK_COUNT * 4) || !isFiniteNumberArray(hand.w, HAND_LANDMARK_COUNT * 3)) {
    return false;
  }
  // Zusatzfelder sind optional, damit alte Aufnahmen gültig bleiben.
  if (hand.a !== undefined && !isFiniteNumberArray(hand.a, 3)) return false;
  if (hand.s !== undefined && hand.s !== 'real' && hand.s !== 'estimated') return false;
  if (hand.c !== undefined && (typeof hand.c !== 'number' || !Number.isFinite(hand.c) || hand.c < 0 || hand.c > 1)) {
    return false;
  }
  if (hand.act !== undefined && typeof hand.act !== 'string') return false;
  return true;
}

function isRecordedHandFrame(value: unknown): value is RecordedHandFrame {
  if (!value || typeof value !== 'object') return false;
  const frame = value as Partial<RecordedHandFrame>;
  if (typeof frame.t !== 'number' || !Number.isFinite(frame.t) || frame.t < 0) return false;
  if (frame.l !== null && !isRecordedHand(frame.l)) return false;
  if (frame.r !== null && !isRecordedHand(frame.r)) return false;
  return true;
}

/** Prüft eine JSON-Datei oder den Browser-Speicher, bevor sie benutzt wird. */
export function isRecording(value: unknown): value is Recording {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<Recording>;

  if (candidate.format !== RECORDING_FORMAT || candidate.version !== RECORDING_VERSION) return false;
  if (typeof candidate.durationMs !== 'number' || !(candidate.durationMs > 0)) return false;
  if (!Array.isArray(candidate.frames) || candidate.frames.length < MIN_PLAYABLE_FRAMES) return false;
  if (candidate.frames.length > 5000) return false;

  let previousT = -1;
  for (const frame of candidate.frames) {
    if (!frame || typeof frame !== 'object') return false;
    if (typeof frame.t !== 'number' || !Number.isFinite(frame.t) || frame.t < 0 || frame.t < previousT) return false;
    if (!isFiniteNumberArray(frame.p, LANDMARK_COUNT * 4)) return false;
    if (!isFiniteNumberArray(frame.w, LANDMARK_COUNT * 3)) return false;
    previousT = frame.t;
  }

  if (candidate.hands !== undefined) {
    if (!Array.isArray(candidate.hands) || candidate.hands.length > 5000) return false;
    let previousHandT = -1;
    for (const frame of candidate.hands) {
      if (!isRecordedHandFrame(frame)) return false;
      if (frame.t < previousHandT) return false;
      previousHandT = frame.t;
    }
  }

  return true;
}

/** Sucht den letzten Frame, dessen Zeitpunkt kleiner oder gleich t ist. */
function findFrameIndex(frames: ReadonlyArray<{ t: number }>, t: number): number {
  let low = 0;
  let high = frames.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (frames[mid].t <= t) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** Liefert die Weltpunkte an der Stelle t (Millisekunden) und blendet zwischen Frames über. */
export function sampleRecording(recording: Recording, tMs: number, out: PosePoint[]): PosePoint[] {
  const frames = recording.frames;
  const first = frames[0];
  const last = frames[frames.length - 1];

  let a = first;
  let b = first;
  let mix = 0;

  if (tMs >= last.t) {
    a = last;
    b = last;
  } else if (tMs > first.t) {
    const index = findFrameIndex(frames, tMs);
    a = frames[index];
    b = frames[Math.min(index + 1, frames.length - 1)];
    const span = b.t - a.t;
    // Bei langen Lücken (Person war kurz weg) nicht durch die Luft gleiten.
    if (b !== a && span > 0 && span <= 300) {
      mix = Math.min(1, Math.max(0, (tMs - a.t) / span));
    }
  }

  for (let i = 0; i < LANDMARK_COUNT; i += 1) {
    const offset = i * 3;
    let point = out[i];
    if (!point) {
      point = { x: 0, y: 0, z: 0, visibility: 1 };
      out[i] = point;
    }
    point.x = a.w[offset] + (b.w[offset] - a.w[offset]) * mix;
    point.y = a.w[offset + 1] + (b.w[offset + 1] - a.w[offset + 1]) * mix;
    point.z = a.w[offset + 2] + (b.w[offset + 2] - a.w[offset + 2]) * mix;
    point.visibility = 1;
  }

  return out;
}

function createSampleHand(): HandData {
  return { landmarks: [], worldLandmarks: [], status: 'real', confidence: 1, activity: 'unbekannt' };
}

function ensureHand(
  out: HandData,
  landmarks: PosePoint[],
  worldLandmarks: PosePoint[],
  anchor: PosePoint,
  status: 'real' | 'estimated',
  confidence: number,
  activity: HandActivity,
): HandData {
  out.landmarks = landmarks;
  out.worldLandmarks = worldLandmarks;
  out.anchor = anchor;
  out.status = status;
  out.confidence = confidence;
  out.activity = activity;
  return out;
}

function sampleHandSide(
  snapshots: RecordedHandFrame[],
  side: HandSide,
  tMs: number,
  out: HandData,
  poseWorld: PosePoint[],
): HandData | null {
  const key = side === 'left' ? 'l' : 'r';
  const index = findFrameIndex(snapshots, tMs);
  const a = snapshots[index];
  const aHand = a?.[key] ?? null;
  if (!aHand) return null;

  const b = snapshots[index + 1];
  const bHand = b?.[key] ?? null;
  let mix = 0;
  if (b && bHand && tMs > a.t) {
    const span = b.t - a.t;
    if (span > 0 && span <= 300) {
      mix = Math.min(1, Math.max(0, (tMs - a.t) / span));
    }
  }
  const other = bHand && mix > 0 ? bHand : null;

  const landmarks: PosePoint[] = [];
  const worldLandmarks: PosePoint[] = [];

  for (let i = 0; i < HAND_LANDMARK_COUNT; i += 1) {
    const pOffset = i * 4;
    const wOffset = i * 3;
    const bp = (offset: number): number => (other ? other.p[offset] : aHand.p[offset]);
    const bw = (offset: number): number => (other ? other.w[offset] : aHand.w[offset]);

    landmarks.push({
      x: aHand.p[pOffset] + (bp(pOffset) - aHand.p[pOffset]) * mix,
      y: aHand.p[pOffset + 1] + (bp(pOffset + 1) - aHand.p[pOffset + 1]) * mix,
      z: aHand.p[pOffset + 2] + (bp(pOffset + 2) - aHand.p[pOffset + 2]) * mix,
      visibility: aHand.p[pOffset + 3],
    });
    worldLandmarks.push({
      x: aHand.w[wOffset] + (bw(wOffset) - aHand.w[wOffset]) * mix,
      y: aHand.w[wOffset + 1] + (bw(wOffset + 1) - aHand.w[wOffset + 1]) * mix,
      z: aHand.w[wOffset + 2] + (bw(wOffset + 2) - aHand.w[wOffset + 2]) * mix,
      visibility: 1,
    });
  }

  // Anker: aus der Aufnahme, sonst (alte Aufnahme) das Handgelenk der Pose zum Zeitpunkt t.
  const poseWrist = poseWorld[side === 'left' ? 15 : 16];
  const fallback = poseWrist && Number.isFinite(poseWrist.x)
    ? { x: poseWrist.x, y: poseWrist.y, z: poseWrist.z, visibility: 1 }
    : { x: 0, y: 0, z: 0, visibility: 1 };
  const aAnchor = aHand.a && aHand.a.length === 3 ? aHand.a : null;
  const bAnchor = other?.a && other.a.length === 3 ? other.a : null;
  const anchor: PosePoint = aAnchor
    ? {
        x: aAnchor[0] + (bAnchor ? (bAnchor[0] - aAnchor[0]) * mix : 0),
        y: aAnchor[1] + (bAnchor ? (bAnchor[1] - aAnchor[1]) * mix : 0),
        z: aAnchor[2] + (bAnchor ? (bAnchor[2] - aAnchor[2]) * mix : 0),
        visibility: 1,
      }
    : fallback;

  // Alte Aufnahmen haben kein s/c/act: dann gilt die Hand als echt und sicher.
  const status: 'real' | 'estimated' = aHand.s === 'estimated' ? 'estimated' : 'real';
  const rawConfidence = aHand.c ?? (status === 'estimated' ? 0.5 : 1);
  const confidence = Math.min(1, Math.max(0, rawConfidence));
  const activity = (typeof aHand.act === 'string' && aHand.act.length > 0 ? aHand.act : 'unbekannt') as HandActivity;

  return ensureHand(out, landmarks, worldLandmarks, anchor, status, confidence, activity);
}

/**
 * Liefert die Hände an der Stelle t (Millisekunden) für die Wiedergabe.
 * Die Weltpunkte und der Anker werden zwischen zwei Hand-Messungen überblendet.
 * Alte Aufnahmen ohne "hands" liefern links und rechts null, alte Hände ohne
 * Anker hängen am Handgelenk der Pose.
 */
export function sampleRecordingHands(
  recording: Recording,
  tMs: number,
  out: HandFrame,
  poseWorld: PosePoint[] = [],
): HandFrame | null {
  const snapshots = recording.hands;
  if (!snapshots || snapshots.length === 0) {
    out.left = null;
    out.right = null;
    return null;
  }

  const leftOut = out.left ?? createSampleHand();
  const rightOut = out.right ?? createSampleHand();
  out.left = sampleHandSide(snapshots, 'left', tMs, leftOut, poseWorld);
  out.right = sampleHandSide(snapshots, 'right', tMs, rightOut, poseWorld);
  return out;
}

export function saveRecordingToStorage(recording: Recording): boolean {
  try {
    window.localStorage.setItem(RECORDING_STORAGE_KEY, JSON.stringify(recording));
    return true;
  } catch {
    // Speicher voll oder gesperrt (z. B. privater Modus). Die Aufnahme bleibt im Arbeitsspeicher.
    return false;
  }
}

export function loadRecordingFromStorage(): Recording | null {
  try {
    const raw = window.localStorage.getItem(RECORDING_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isRecording(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

export function recordingFileName(date = new Date()): string {
  const day = `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
  const time = `${twoDigits(date.getHours())}-${twoDigits(date.getMinutes())}`;
  return `koerperraum-aufnahme-${day}-${time}.json`;
}

export function downloadRecording(recording: Recording): void {
  const blob = new Blob([JSON.stringify(recording)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = recordingFileName();
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function formatSeconds(seconds: number, digits = 1): string {
  return seconds.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
