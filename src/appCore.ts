import {
  HAND_LANDMARK_COUNT,
  type HandData,
  type HandFrame,
  type HandReport,
  type HandSide,
  type HandStatus,
  type PosePoint,
} from './types';
import {
  configsFromSettings,
  DEFAULT_FILTER_SETTINGS,
  HandOneEuroFilter,
  PoseOneEuroFilter,
  type FilterSettings,
} from './tracking/oneEuroFilter';
import { HandEstimator } from './tracking/handEstimator';
import { DEFAULT_MODEL, type ModelKey, type PoseTracker, type RawHand } from './tracking/poseTracker';
import {
  packHandFrame,
  type RecordedFrame,
  type RecordedHandFrame,
  type Recording,
} from './recording';

// Dieses Modul hält den Zustand, die Seitenelemente und die Anzeige-Logik.
// main.ts steuert Kamera, 3D-Bühne, Aufnahme und Wiedergabe und nutzt `state`.

// ---------- Kleine Helfer ----------

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Element #${id} fehlt in index.html`);
  return element as T;
}

type NoticeKind = 'info' | 'success' | 'error';
type CameraErrorKind = 'insecure' | 'permission' | 'notfound' | 'busy' | 'model' | 'disconnected' | 'unknown';
type CameraStatus = 'idle' | 'starting' | 'active';

const HAND_SIDES: readonly HandSide[] = ['left', 'right'];
/** Mindestabstand zwischen zwei Handerkennungen. Im schnellen Modell seltener, um langsame Geräte zu schonen. */
const HAND_INTERVAL_MS: Record<ModelKey, number> = { lite: 160, full: 80, heavy: 110 };
/** So lange bleibt eine kurz verlorene Hand sichtbar, damit sie nicht flackert. */
const HAND_GRACE_MS = 260;

const CAMERA_ERRORS: Record<CameraErrorKind, { title: string; text: string; hint: string }> = {
  insecure: {
    title: 'Sichere Verbindung nötig',
    text: 'Der Browser gibt die Kamera nur auf einer sicheren Seite frei. Öffne die Seite über https oder über localhost.',
    hint: 'Auf dem iPad geht das zum Beispiel über eine gehostete Seite mit https.',
  },
  permission: {
    title: 'Kamera nicht erlaubt',
    text: 'Der Browser hat den Zugriff auf die Kamera blockiert. Erlaube die Kamera und drücke dann erneut auf „Kamera starten“.',
    hint: 'iPad: Einstellungen → Apps → Safari → Kamera. Chrome: Schloss-Symbol in der Adressleiste → Kamera → Erlauben.',
  },
  notfound: {
    title: 'Keine Kamera gefunden',
    text: 'Die Seite hat keine Kamera gefunden. Schließe eine Kamera an oder öffne die Seite auf einem Gerät mit Kamera.',
    hint: 'Prüfe auch, ob die Kamera in den Einstellungen deines Geräts erlaubt ist.',
  },
  busy: {
    title: 'Kamera ist gerade belegt',
    text: 'Eine andere App oder ein anderer Tab benutzt die Kamera im Moment. Schließe sie und drücke dann erneut auf „Kamera starten“.',
    hint: 'Manchmal hilft es auch, den Browser-Tab kurz zu schließen und neu zu öffnen.',
  },
  model: {
    title: 'Bewegungsmodell nicht geladen',
    text: 'Das Modell für die Körpererkennung konnte nicht geladen werden. Prüfe deine Internetverbindung und drücke dann erneut auf „Kamera starten“.',
    hint: 'Die Seite versucht zuerst die Dateien aus dem Projekt und danach eine Online-Kopie.',
  },
  disconnected: {
    title: 'Kamera wurde getrennt',
    text: 'Die Verbindung zur Kamera ist abgebrochen. Prüfe das Kabel oder die Verbindung und starte die Kamera erneut.',
    hint: '',
  },
  unknown: {
    title: 'Kamera konnte nicht starten',
    text: 'Beim Öffnen der Kamera ist ein Fehler passiert. Schließe andere Kamera-Apps und versuche es noch einmal.',
    hint: 'Wenn es weiter nicht klappt, lade die Seite neu.',
  },
};

const IDLE_COPY = {
  kicker: 'Live-Bewegungstracking',
  titleHtml: 'Dein Körper.<br />Live in 3D.',
  text: 'Stell dich mit dem ganzen Körper ins Bild. Etwa zwei Meter Abstand sind ideal. Deine Kamera bleibt auf deinem Gerät.',
};

function classifyCameraError(error: unknown): CameraErrorKind {
  const name = error instanceof Error ? error.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'permission';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'notfound';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'busy';
    default:
      return 'unknown';
  }
}

function hasAnyHand(hands: HandFrame): boolean {
  return hands.left !== null || hands.right !== null;
}

function countHands(hands: HandFrame): number {
  return Number(hands.left !== null) + Number(hands.right !== null);
}

// ---------- Seitenelemente ----------

const statFps = byId<HTMLDivElement>('stat-fps');
const fpsValue = byId<HTMLSpanElement>('fps-value');
const msValue = byId<HTMLSpanElement>('ms-value');
const pointsValue = byId<HTMLSpanElement>('points-value');
const engineValue = byId<HTMLSpanElement>('engine-value');
const engineLabel = byId<HTMLSpanElement>('engine-label');

const cameraStage = byId<HTMLElement>('camera-stage');
const recBadge = byId<HTMLSpanElement>('rec-badge');
const recRemaining = byId<HTMLSpanElement>('rec-remaining');
const video = byId<HTMLVideoElement>('camera-video');
const overlay = byId<HTMLCanvasElement>('skeleton-canvas');
const cameraEmpty = byId<HTMLDivElement>('camera-empty');
const emptyKicker = cameraEmpty.querySelector<HTMLParagraphElement>('.empty-kicker');
const emptyVisual = byId<HTMLDivElement>('empty-visual');
const emptyCopy = byId<HTMLDivElement>('empty-copy');
const emptyTitle = byId<HTMLHeadingElement>('empty-title');
const emptyText = byId<HTMLParagraphElement>('empty-text');
const emptyHint = byId<HTMLParagraphElement>('empty-hint');
const emptyHintText = byId<HTMLSpanElement>('empty-hint-text');
const emptyLoading = byId<HTMLDivElement>('empty-loading');
const emptyLoadingText = byId<HTMLParagraphElement>('empty-loading-text');
const emptyLoadingSub = byId<HTMLSpanElement>('empty-loading-sub');
const trackingChip = byId<HTMLDivElement>('tracking-chip');
const trackingChipText = byId<HTMLSpanElement>('tracking-chip-text');

const figureStage = byId<HTMLElement>('figure-stage');
const modeBadge = byId<HTMLSpanElement>('mode-badge');
const modeLabel = byId<HTMLSpanElement>('mode-label');
const figureCanvas = byId<HTMLCanvasElement>('figure-canvas');
const figureFallback = byId<HTMLDivElement>('figure-fallback');
const playbackBar = byId<HTMLDivElement>('playback-bar');
const playbackCaption = byId<HTMLSpanElement>('playback-caption');
const playbackTime = byId<HTMLSpanElement>('playback-time');
const playbackFill = byId<HTMLDivElement>('playback-fill');

const dockNotice = byId<HTMLDivElement>('dock-notice');
const noticeText = byId<HTMLParagraphElement>('notice-text');
const cameraBtn = byId<HTMLButtonElement>('camera-btn');
const cameraBtnLabel = byId<HTMLSpanElement>('camera-btn-label');
const recordBtn = byId<HTMLButtonElement>('record-btn');
const recordBtnLabel = byId<HTMLSpanElement>('record-btn-label');
const playBtn = byId<HTMLButtonElement>('play-btn');
const playBtnLabel = byId<HTMLSpanElement>('play-btn-label');
const durationField = byId<HTMLFieldSetElement>('duration-field');
const modelSelect = byId<HTMLSelectElement>('model-select');
const saveBtn = byId<HTMLButtonElement>('save-btn');
const loadBtn = byId<HTMLButtonElement>('load-btn');
const fileInput = byId<HTMLInputElement>('file-input');
const responseRange = byId<HTMLInputElement>('response-range');
const responseOutput = byId<HTMLOutputElement>('response-output');
const smoothingRange = byId<HTMLInputElement>('smoothing-range');
const smoothingOutput = byId<HTMLOutputElement>('smoothing-output');
const filterResetBtn = byId<HTMLButtonElement>('filter-reset');
const estimateToggle = byId<HTMLInputElement>('estimate-toggle');
const handStatus = byId<HTMLDivElement>('hand-status');
const handRows: Record<HandSide, HTMLDivElement> = {
  left: byId<HTMLDivElement>('hand-row-left'),
  right: byId<HTMLDivElement>('hand-row-right'),
};
const handStateText: Record<HandSide, HTMLSpanElement> = {
  left: byId<HTMLSpanElement>('hand-left-state'),
  right: byId<HTMLSpanElement>('hand-right-state'),
};
const handConfidenceText: Record<HandSide, HTMLSpanElement> = {
  left: byId<HTMLSpanElement>('hand-left-confidence'),
  right: byId<HTMLSpanElement>('hand-right-confidence'),
};
const handActivityText: Record<HandSide, HTMLSpanElement> = {
  left: byId<HTMLSpanElement>('hand-left-activity'),
  right: byId<HTMLSpanElement>('hand-right-activity'),
};

// ---------- Zustand ----------

const initialFilterConfigs = configsFromSettings(DEFAULT_FILTER_SETTINGS);
export const smoother = new PoseOneEuroFilter(initialFilterConfigs.normalized, initialFilterConfigs.world);
const handSmoother = new HandOneEuroFilter(initialFilterConfigs.normalized, initialFilterConfigs.world);
export const handEstimator = new HandEstimator();

export interface AppState {
  cameraStatus: CameraStatus;
  mediaStream: MediaStream | null;
  rafId: number;
  lastVideoTime: number;
  tracker: PoseTracker | null;
  modelKey: ModelKey;
  modelLoading: boolean;
  loadSeq: number;
  activeModelLoad: Promise<void> | null;
  filterSettings: FilterSettings;
  lastPose: { landmarks: PosePoint[]; worldLandmarks: PosePoint[] } | null;
  detectionWarned: boolean;
  /** Echt erkannte Hände (gefiltert). */
  realHands: HandFrame;
  /** Angezeigte Hände: echte Hände und geschätzte Geisterhände zusammen. */
  currentHands: HandFrame;
  lastHandSeenAt: Record<HandSide, number>;
  lastHandDetectAt: number;
  handDetectionHasRun: boolean;
  handReport: HandReport;
  frameTimes: number[];
  fps: number;
  processingMs: number;
  lastPerfUiAt: number;
  recordDurationMs: number;
  isRecording: boolean;
  recordStartPerf: number;
  recordBuffer: RecordedFrame[];
  recordHandBuffer: RecordedHandFrame[];
  recordHandsSeen: boolean;
  lastRecordHandKey: string;
  lastRecordHandPushAt: number;
  recordTimer: number;
  lastRecSeconds: number;
  savedRecording: Recording | null;
  isPlaying: boolean;
  playbackRaf: number;
  playbackStart: number;
  playbackHands: HandFrame;
  noticeTimer: number;
}

export const state: AppState = {
  cameraStatus: 'idle',
  mediaStream: null,
  rafId: 0,
  lastVideoTime: -1,
  tracker: null,
  modelKey: DEFAULT_MODEL,
  modelLoading: false,
  loadSeq: 0,
  activeModelLoad: null,
  filterSettings: { ...DEFAULT_FILTER_SETTINGS },
  lastPose: null,
  detectionWarned: false,
  realHands: { left: null, right: null },
  currentHands: { left: null, right: null },
  lastHandSeenAt: { left: -Infinity, right: -Infinity },
  lastHandDetectAt: -Infinity,
  handDetectionHasRun: false,
  handReport: {
    left: { status: 'lost', confidence: 0, activity: 'unbekannt' },
    right: { status: 'lost', confidence: 0, activity: 'unbekannt' },
  },
  frameTimes: [],
  fps: 0,
  processingMs: 0,
  lastPerfUiAt: 0,
  recordDurationMs: 5000,
  isRecording: false,
  recordStartPerf: 0,
  recordBuffer: [],
  recordHandBuffer: [],
  recordHandsSeen: false,
  lastRecordHandKey: '',
  lastRecordHandPushAt: -Infinity,
  recordTimer: 0,
  lastRecSeconds: -1,
  savedRecording: null,
  isPlaying: false,
  playbackRaf: 0,
  playbackStart: 0,
  playbackHands: { left: null, right: null },
  noticeTimer: 0,
};

const S = state;

// ---------- Meldungen ----------

function showNotice(text: string, kind: NoticeKind = 'info'): void {
  window.clearTimeout(S.noticeTimer);
  noticeText.textContent = text;
  dockNotice.dataset.kind = kind;
  dockNotice.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  dockNotice.hidden = false;

  if (kind !== 'error') {
    S.noticeTimer = window.setTimeout(() => {
      dockNotice.hidden = true;
    }, 6000);
  }
}

function clearNotice(): void {
  window.clearTimeout(S.noticeTimer);
  dockNotice.hidden = true;
}

// ---------- Regler für die Bewegung ----------

function responseLabel(value: number): string {
  if (value >= 85) return 'Sehr direkt';
  if (value >= 60) return 'Direkt';
  if (value >= 30) return 'Ausgeglichen';
  return 'Ruhig';
}

function smoothingLabel(value: number): string {
  if (value <= 30) return 'Wenig';
  if (value <= 65) return 'Mittel';
  return 'Stark';
}

function applyFilterSettings(settings: FilterSettings): void {
  S.filterSettings = {
    response: Math.min(100, Math.max(0, Math.round(settings.response))),
    smoothing: Math.min(100, Math.max(0, Math.round(settings.smoothing))),
  };

  const configs = configsFromSettings(S.filterSettings);
  smoother.setConfigs(configs.normalized, configs.world);
  handSmoother.setConfigs(configs.normalized, configs.world);

  const rLabel = responseLabel(S.filterSettings.response);
  const sLabel = smoothingLabel(S.filterSettings.smoothing);
  responseRange.value = String(S.filterSettings.response);
  smoothingRange.value = String(S.filterSettings.smoothing);
  responseOutput.textContent = rLabel;
  smoothingOutput.textContent = sLabel;
  responseRange.setAttribute('aria-valuetext', rLabel);
  smoothingRange.setAttribute('aria-valuetext', sLabel);
}

function onFilterInput(): void {
  applyFilterSettings({ response: Number(responseRange.value), smoothing: Number(smoothingRange.value) });
}

// ---------- Kamera-Leerzustand ----------

function updateIdleHint(): void {
  if (S.cameraStatus !== 'idle' || cameraEmpty.dataset.state !== 'idle') return;

  let hint: string;
  if (S.modelLoading) {
    hint = S.tracker ? 'Das neue Modell wird geladen …' : 'Das Bewegungsmodell wird geladen …';
  } else if (S.tracker) {
    hint = 'Drücke unten auf „Kamera starten“.';
  } else {
    hint = 'Das Modell fehlt noch. „Kamera starten“ versucht es erneut.';
  }
  emptyHintText.textContent = hint;
}

function resetCameraEmpty(): void {
  cameraEmpty.hidden = false;
  cameraEmpty.removeAttribute('aria-hidden');
  cameraEmpty.removeAttribute('role');
  cameraEmpty.dataset.state = 'idle';
  emptyCopy.hidden = false;
  emptyVisual.hidden = false;
  emptyLoading.hidden = true;
  emptyHint.hidden = false;
  if (emptyKicker) emptyKicker.textContent = IDLE_COPY.kicker;
  emptyTitle.innerHTML = IDLE_COPY.titleHtml;
  emptyText.textContent = IDLE_COPY.text;
  emptyLoadingText.textContent = 'Kamera wird vorbereitet …';
  emptyLoadingSub.textContent = 'Bestätige die Kamerafrage oben im Browser.';
  updateIdleHint();
}

function showCameraLoading(): void {
  cameraEmpty.hidden = false;
  cameraEmpty.removeAttribute('aria-hidden');
  cameraEmpty.removeAttribute('role');
  cameraEmpty.dataset.state = 'loading';
  emptyCopy.hidden = true;
  emptyVisual.hidden = true;
  emptyLoading.hidden = false;
  emptyLoadingText.textContent = 'Kamera wird vorbereitet …';
  emptyLoadingSub.textContent = 'Bestätige die Kamerafrage oben im Browser.';
}

function showCameraError(kind: CameraErrorKind): void {
  const info = CAMERA_ERRORS[kind];
  cameraEmpty.hidden = false;
  cameraEmpty.removeAttribute('aria-hidden');
  cameraEmpty.dataset.state = 'error';
  cameraEmpty.setAttribute('role', 'alert');
  emptyLoading.hidden = true;
  emptyCopy.hidden = false;
  emptyVisual.hidden = false;
  if (emptyKicker) emptyKicker.textContent = 'Kamera';
  emptyTitle.textContent = info.title;
  emptyText.textContent = info.text;
  emptyHint.hidden = info.hint.length === 0;
  emptyHintText.textContent = info.hint;
}

// ---------- Anzeige der Messwerte ----------

function resetPerformanceUi(): void {
  S.frameTimes.length = 0;
  S.fps = 0;
  S.processingMs = 0;
  S.lastPerfUiAt = 0;
  statFps.dataset.level = 'idle';
  fpsValue.textContent = '–';
  msValue.textContent = '–';
  pointsValue.textContent = '0 / 33';
}

function registerFrame(now: number): void {
  S.frameTimes.push(now);
  while (S.frameTimes.length > 2 && now - S.frameTimes[0] > 1000) S.frameTimes.shift();

  if (S.frameTimes.length >= 3) {
    const span = S.frameTimes[S.frameTimes.length - 1] - S.frameTimes[0];
    if (span >= 250) {
      S.fps = ((S.frameTimes.length - 1) * 1000) / span;
    }
  }
}

function updatePerfUi(now: number, force = false): void {
  if (!force && now - S.lastPerfUiAt < 200) return;
  S.lastPerfUiAt = now;

  if (S.cameraStatus === 'active' && S.fps > 0) {
    fpsValue.textContent = String(Math.round(S.fps));
    statFps.dataset.level = S.fps >= 30 ? 'good' : S.fps >= 15 ? 'warn' : 'low';
  } else {
    fpsValue.textContent = '–';
    statFps.dataset.level = 'idle';
  }

  if (S.processingMs > 0) {
    const digits = S.processingMs < 1 ? 2 : 1;
    msValue.textContent = `${S.processingMs.toLocaleString('de-DE', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    })} ms`;
  } else {
    msValue.textContent = '–';
  }
}

function updateEngineUi(): void {
  if (!S.tracker) {
    engineValue.textContent = '–';
    engineLabel.textContent = 'Rechner';
    delete engineValue.dataset.delegate;
    return;
  }
  engineValue.textContent = S.tracker.info.delegate;
  engineValue.dataset.delegate = S.tracker.info.delegate;
  engineLabel.textContent = S.tracker.info.delegate === 'GPU' ? 'Grafik-Chip' : 'Prozessor';
}

// ---------- Steuerung und Status ----------

function syncModeBadge(): void {
  let mode: 'idle' | 'loading' | 'live' | 'searching' | 'recording' | 'playback' = 'idle';
  let label = 'Bereit';

  if (S.isPlaying) {
    mode = 'playback';
    label = 'Wiedergabe';
  } else if (S.isRecording) {
    mode = 'recording';
    label = 'Aufnahme';
  } else if (S.cameraStatus === 'active') {
    if (S.modelLoading) {
      mode = 'loading';
      label = 'Modell lädt';
    } else if (S.lastPose || hasAnyHand(S.currentHands)) {
      mode = 'live';
      label = 'Live';
    } else {
      mode = 'searching';
      label = 'Suche Person';
    }
  }

  figureStage.dataset.mode = mode;
  modeBadge.dataset.mode = mode;
  modeLabel.textContent = label;
}

const HAND_STATE_LABEL: Record<HandStatus, string> = {
  real: 'Sichtbar',
  estimated: 'Geschätzt',
  lost: 'Verloren',
};

/** Zeigt Zustand, Vertrauen und Aktivitätshinweis beider Hände im Kamerabild. */
function updateHandStatusUi(): void {
  handStatus.hidden = S.cameraStatus !== 'active';
  for (const side of HAND_SIDES) {
    const info = S.handReport[side];
    const row = handRows[side];
    if (row.dataset.status !== info.status) row.dataset.status = info.status;
    const stateLabel = HAND_STATE_LABEL[info.status];
    if (handStateText[side].textContent !== stateLabel) handStateText[side].textContent = stateLabel;
    const confidenceLabel = info.status === 'lost' ? '–' : `${Math.round(info.confidence * 100)} %`;
    if (handConfidenceText[side].textContent !== confidenceLabel) handConfidenceText[side].textContent = confidenceLabel;
    const activityLabel = info.status === 'lost' ? 'Kein Hinweis' : `Hinweis: ${info.activity}`;
    if (handActivityText[side].textContent !== activityLabel) handActivityText[side].textContent = activityLabel;
  }
}

function updateTrackingUi(): void {
  const active = S.cameraStatus === 'active';
  const handsFound = countHands(S.currentHands);
  const realFound = countHands(S.realHands);
  const estimatedFound = Math.max(0, handsFound - realFound);
  const found = active && (S.lastPose !== null || handsFound > 0);
  const points = found && S.lastPose !== null ? '33 / 33' : '0 / 33';
  if (pointsValue.textContent !== points) pointsValue.textContent = points;

  trackingChip.hidden = !active;
  if (active) {
    trackingChip.dataset.found = String(found);
    trackingChip.dataset.hands = String(realFound);
    trackingChip.dataset.estimated = String(estimatedFound);

    let chipText: string;
    if (S.modelLoading) {
      chipText = 'Modell wird geladen …';
    } else if (S.lastPose !== null) {
      if (!S.tracker?.hasHandTracker) {
        chipText = '33 Punkte erkannt';
      } else if (realFound > 0) {
        chipText = `33 Punkte · ${realFound} ${realFound === 1 ? 'Hand' : 'Hände'} erkannt`;
        if (estimatedFound > 0) chipText += ` · ${estimatedFound} geschätzt`;
      } else if (estimatedFound > 0) {
        chipText = `33 Punkte · ${estimatedFound} ${estimatedFound === 1 ? 'Hand' : 'Hände'} geschätzt`;
      } else {
        chipText = '33 Punkte · Hände suchen …';
      }
    } else if (realFound > 0) {
      chipText = `${realFound} ${realFound === 1 ? 'Hand' : 'Hände'} erkannt · Körper suchen …`;
    } else {
      chipText = S.tracker?.hasHandTracker ? 'Keine Person oder Hand im Bild' : 'Keine Person im Bild';
    }

    if (trackingChipText.textContent !== chipText) trackingChipText.textContent = chipText;
  }

  updateHandStatusUi();
  syncModeBadge();
}

function syncControls(): void {
  const active = S.cameraStatus === 'active';
  const starting = S.cameraStatus === 'starting';
  const busy = S.modelLoading;

  cameraBtn.disabled = starting;
  cameraBtn.dataset.active = String(active);
  cameraBtnLabel.textContent = active ? 'Kamera stoppen' : starting ? 'Einen Moment …' : 'Kamera starten';

  recordBtn.disabled = !(active && !busy) && !S.isRecording;
  recordBtn.dataset.recording = String(S.isRecording);
  recordBtnLabel.textContent = S.isRecording ? 'Aufnahme stoppen' : 'Aufnahme starten';

  playBtn.disabled = !S.savedRecording || S.isRecording || (busy && !S.isPlaying);
  playBtn.dataset.playing = String(S.isPlaying);
  playBtnLabel.textContent = S.isPlaying ? 'Wiedergabe stoppen' : 'Abspielen';

  saveBtn.disabled = !S.savedRecording;
  durationField.disabled = S.isRecording;
  loadBtn.disabled = S.isRecording || busy;
  modelSelect.disabled = S.isRecording || busy;
  modelSelect.value = S.modelKey;

  cameraStage.classList.toggle('is-recording', S.isRecording);
  recBadge.hidden = !S.isRecording;

  syncModeBadge();
}


// ---------- Hände: Zuordnung, Glättung, Lebensdauer ----------

function resetHandState(): void {
  S.realHands.left = null;
  S.realHands.right = null;
  S.currentHands.left = null;
  S.currentHands.right = null;
  S.lastHandSeenAt.left = -Infinity;
  S.lastHandSeenAt.right = -Infinity;
  S.lastHandDetectAt = -Infinity;
  S.handDetectionHasRun = false;
  handSmoother.reset();
  handEstimator.reset();
  S.handReport = {
    left: { status: 'lost', confidence: 0, activity: 'unbekannt' },
    right: { status: 'lost', confidence: 0, activity: 'unbekannt' },
  };
  updateHandStatusUi();
}

/** Rechnet die MediaPipe-Hand in eine Hand mit Weltpunkten relativ zum Handgelenk um. */
function rawHandToData(raw: RawHand): HandData | null {
  if (
    !raw ||
    raw.landmarks.length < HAND_LANDMARK_COUNT ||
    raw.worldLandmarks.length < HAND_LANDMARK_COUNT
  ) {
    return null;
  }

  const wrist = raw.worldLandmarks[0] ?? { x: 0, y: 0, z: 0 };
  const landmarks: PosePoint[] = [];
  const worldLandmarks: PosePoint[] = [];

  for (let i = 0; i < HAND_LANDMARK_COUNT; i += 1) {
    const p = raw.landmarks[i];
    const w = raw.worldLandmarks[i];
    landmarks.push({ x: p.x, y: p.y, z: p.z, visibility: p.visibility });
    worldLandmarks.push({
      x: w.x - wrist.x,
      y: w.y - wrist.y,
      z: w.z - wrist.z,
      visibility: 1,
    });
  }

  // Anker: Handgelenk in rohen MediaPipe-Weltkoordinaten (Meter).
  return {
    landmarks,
    worldLandmarks,
    anchor: { x: wrist.x, y: wrist.y, z: wrist.z, visibility: 1 },
    status: 'real',
    confidence: 1,
    activity: 'ruhig',
  };
}

function wristDistance(point: PosePoint, wrist: PosePoint): number {
  return Math.hypot(point.x - wrist.x, point.y - wrist.y);
}

/**
 * Ordnet die erkannten Hände der linken und rechten Seite zu.
 * Sind Körperpunkte da, entscheidet die Nähe zum Handgelenk der Pose
 * (15 = links, 16 = rechts). Die Beschriftung von MediaPipe hilft bei der
 * Entscheidung, wenn beide Handgelenke nah beieinander liegen. Ohne Pose
 * gilt die Beschriftung; fehlt sie, entscheidet die Bildseite.
 */
function assignHands(rawHands: RawHand[], poseLandmarks: PosePoint[] | null): HandFrame {
  const result: HandFrame = { left: null, right: null };
  const prepared: Array<{ raw: RawHand; data: HandData }> = [];

  for (const raw of rawHands) {
    const data = rawHandToData(raw);
    if (data) prepared.push({ raw, data });
    if (prepared.length === 2) break;
  }
  if (prepared.length === 0) return result;

  const hasPose = poseLandmarks !== null && poseLandmarks.length > 16;
  const poseWrists = hasPose && poseLandmarks ? { left: poseLandmarks[15], right: poseLandmarks[16] } : null;

  if (prepared.length === 1) {
    const entry = prepared[0];
    let side: HandSide | null = entry.raw.label;

    if (poseWrists) {
      const wrist = entry.raw.landmarks[0];
      const scoreLeft = wristDistance(wrist, poseWrists.left) + (entry.raw.label === 'right' ? 0.12 : 0);
      const scoreRight = wristDistance(wrist, poseWrists.right) + (entry.raw.label === 'left' ? 0.12 : 0);
      side = scoreLeft <= scoreRight ? 'left' : 'right';
    }

    if (!side) side = (entry.raw.landmarks[0]?.x ?? 0.5) >= 0.5 ? 'left' : 'right';
    result[side] = entry.data;
    return result;
  }

  const [a, b] = prepared;
  let aIsLeft: boolean;

  if (poseWrists) {
    const cost = (entry: { raw: RawHand }, side: HandSide): number => {
      const wrist = entry.raw.landmarks[0];
      const target = poseWrists[side];
      const penalty = entry.raw.label !== null && entry.raw.label !== side ? 0.12 : 0;
      return wristDistance(wrist, target) + penalty;
    };
    const aLeftCost = cost(a, 'left') + cost(b, 'right');
    const aRightCost = cost(a, 'right') + cost(b, 'left');
    aIsLeft = aLeftCost <= aRightCost;
  } else if (a.raw.label !== null && b.raw.label !== null && a.raw.label !== b.raw.label) {
    aIsLeft = a.raw.label === 'left';
  } else if (a.raw.label !== null && b.raw.label === null) {
    aIsLeft = a.raw.label === 'left';
  } else if (a.raw.label === null && b.raw.label !== null) {
    aIsLeft = b.raw.label === 'right';
  } else {
    // Im rohen Kamerabild erscheint die linke Hand weiter rechts.
    aIsLeft = a.raw.landmarks[0].x >= b.raw.landmarks[0].x;
  }

  if (aIsLeft) {
    result.left = a.data;
    result.right = b.data;
  } else {
    result.left = b.data;
    result.right = a.data;
  }
  return result;
}

/** Übernimmt neue echte Hand-Messungen, glättet sie und hält sie kurz fest. */
function updateHands(rawHands: RawHand[], poseForMatch: PosePoint[] | null, at: number): void {
  const assigned = assignHands(rawHands, poseForMatch);

  for (const side of HAND_SIDES) {
    const rawHand = assigned[side];
    const sinceSeen = at - S.lastHandSeenAt[side];

    if (rawHand) {
      if (sinceSeen > HAND_GRACE_MS) handSmoother.resetSide(side);

      const filtered = handSmoother.filterSide(rawHand, at, side);
      if (filtered) {
        S.realHands[side] = filtered;
        S.lastHandSeenAt[side] = at;
      }
    } else if (sinceSeen > HAND_GRACE_MS) {
      S.realHands[side] = null;
    }
  }
}

/** Kurzer Schlüssel für den Zustand der Hände (ohne laufende Position). */
function handStateKey(hands: HandFrame): string {
  const part = (hand: HandData | null): string =>
    hand ? `${hand.status === 'estimated' ? 'e' : 'r'}:${hand.activity}` : '-';
  return `${part(hands.left)}|${part(hands.right)}`;
}

/**
 * Führt Schätzung und Anzeige zusammen und schreibt während der Aufnahme
 * Hand-Schnappschüsse: bei jeder echten Erkennung, bei Zustandswechseln und
 * bei bewegten Geisterhänden regelmäßig.
 */
function syncEstimator(now: number, pose: { landmarks: PosePoint[]; worldLandmarks: PosePoint[] } | null, detectionRan: boolean): void {
  const result = handEstimator.update({
    now,
    pose,
    realHands: S.realHands,
    handDetectionHasRun: S.handDetectionHasRun,
  });
  S.currentHands.left = result.hands.left;
  S.currentHands.right = result.hands.right;
  S.handReport = result.report;
  updateHandStatusUi();

  if (!S.isRecording) return;
  if (hasAnyHand(S.currentHands)) S.recordHandsSeen = true;
  if (!S.recordHandsSeen) return;

  const key = handStateKey(S.currentHands);
  const hasEstimated = S.currentHands.left?.status === 'estimated' || S.currentHands.right?.status === 'estimated';
  const changed = key !== S.lastRecordHandKey;
  const estimatedTick = hasEstimated && now - S.lastRecordHandPushAt >= 140;
  if (detectionRan || changed || estimatedTick) {
    S.recordHandBuffer.push(packHandFrame(now - S.recordStartPerf, S.currentHands));
    S.lastRecordHandKey = key;
    S.lastRecordHandPushAt = now;
  }
}


export type { NoticeKind, CameraErrorKind, CameraStatus };
export { applyFilterSettings, assignHands, byId, CAMERA_ERRORS, cameraBtn, cameraBtnLabel, cameraEmpty, cameraStage, classifyCameraError, clearNotice, countHands, dockNotice, durationField, emptyCopy, emptyHint, emptyHintText, emptyKicker, emptyLoading, emptyLoadingSub, emptyLoadingText, emptyText, emptyTitle, emptyVisual, engineLabel, engineValue, estimateToggle, figureCanvas, figureFallback, figureStage, fileInput, filterResetBtn, fpsValue, HAND_GRACE_MS, HAND_INTERVAL_MS, HAND_SIDES, HAND_STATE_LABEL, handActivityText, handConfidenceText, handRows, handStateKey, handStateText, handStatus, hasAnyHand, IDLE_COPY, loadBtn, modeBadge, modeLabel, modelSelect, msValue, noticeText, onFilterInput, overlay, playbackBar, playbackCaption, playbackFill, playbackTime, playBtn, playBtnLabel, pointsValue, rawHandToData, recBadge, recordBtn, recordBtnLabel, recRemaining, registerFrame, resetCameraEmpty, resetHandState, resetPerformanceUi, responseLabel, responseOutput, responseRange, saveBtn, showCameraError, showCameraLoading, showNotice, smoothingLabel, smoothingOutput, smoothingRange, statFps, syncControls, syncEstimator, syncModeBadge, trackingChip, trackingChipText, updateEngineUi, updateHands, updateHandStatusUi, updateIdleHint, updatePerfUi, updateTrackingUi, video, wristDistance };
