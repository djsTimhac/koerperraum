import { FilesetResolver, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision';
import { HAND_LANDMARK_COUNT, LANDMARK_COUNT, type HandSide, type PosePoint } from '../types';

export type ModelKey = 'lite' | 'full' | 'heavy';
export type Delegate = 'GPU' | 'CPU';
export type ModelSource = 'lokal' | 'CDN';

export interface ModelOption {
  key: ModelKey;
  label: string;
  file: string;
  cdnModel: string;
}

export const MODEL_OPTIONS: readonly ModelOption[] = [
  {
    key: 'lite',
    label: 'Schnell',
    file: 'pose_landmarker_lite.task',
    cdnModel:
      'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
  },
  {
    key: 'full',
    label: 'Ausgewogen',
    file: 'pose_landmarker_full.task',
    cdnModel:
      'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task',
  },
  {
    key: 'heavy',
    label: 'Maximal',
    file: 'pose_landmarker_heavy.task',
    cdnModel:
      'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task',
  },
];

export const DEFAULT_MODEL: ModelKey = 'full';

export interface TrackerInfo {
  model: ModelKey;
  delegate: Delegate;
  source: ModelSource;
  wasmBase: string;
  modelUrl: string;
  handDelegate: Delegate | null;
  handSource: ModelSource | null;
}

export interface RawPose {
  landmarks: PosePoint[];
  worldLandmarks: PosePoint[];
}

/** Ein gefundenes Hand-Skelett: 21 Bildpunkte und 21 Weltpunkte von MediaPipe. */
export interface RawHand {
  label: HandSide | null;
  confidence: number;
  landmarks: PosePoint[];
  worldLandmarks: PosePoint[];
}

const VISION_VERSION = '1.5.0';
const LOCAL_HAND_MODEL = 'models/hand_landmarker.task';
const CDN_HAND_MODEL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task';

type VisionFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

function localUrl(path: string): string {
  return new URL(path, document.baseURI).href;
}

function removeTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

/** Prüft grob, ob dieser Browser WebGL kann. Ohne WebGL versuchen wir GPU gar nicht erst. */
function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (!context) return false;
    const lose = context.getExtension('WEBGL_lose_context');
    lose?.loseContext();
    return true;
  } catch {
    return false;
  }
}

interface SourceCandidate {
  source: ModelSource;
  wasmBase: string;
  modelUrl: string;
}

function getSourceCandidates(model: ModelOption): SourceCandidate[] {
  const localWasm = removeTrailingSlash(localUrl('mediapipe/wasm'));
  const localModel = localUrl(`models/${model.file}`);
  const cdnWasm = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/wasm`;

  return [
    { source: 'lokal', wasmBase: localWasm, modelUrl: localModel },
    { source: 'CDN', wasmBase: cdnWasm, modelUrl: model.cdnModel },
  ];
}

interface HandTrackerResult {
  landmarker: HandLandmarker;
  delegate: Delegate;
  source: ModelSource;
}

/**
 * Lädt den HandLandmarker mit derselben WASM-Datei wie das Körpermodell.
 * Zuerst lokal, danach als Online-Kopie. Klappt das Handmodell nicht,
 * läuft das Körper-Tracking trotzdem weiter.
 */
async function createHandLandmarker(
  fileset: VisionFileset,
  poseCandidate: SourceCandidate,
  poseDelegate: Delegate,
  forceCpu: boolean,
): Promise<HandTrackerResult | null> {
  const handModels: Array<{ source: ModelSource; modelUrl: string }> = [];
  if (poseCandidate.source === 'lokal') {
    handModels.push({ source: 'lokal', modelUrl: localUrl(LOCAL_HAND_MODEL) });
  }
  handModels.push({ source: 'CDN', modelUrl: CDN_HAND_MODEL });

  const delegates: Delegate[] = poseDelegate === 'GPU' && !forceCpu ? ['GPU', 'CPU'] : ['CPU'];
  let lastError: unknown = null;

  for (const handModel of handModels) {
    for (const delegate of delegates) {
      try {
        const landmarker = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: handModel.modelUrl,
            delegate,
          },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        return { landmarker, delegate, source: handModel.source };
      } catch (error) {
        lastError = error;
      }
    }
  }

  console.warn('[Körperraum] Das Handmodell konnte nicht geladen werden. Das Körper-Tracking läuft weiter.', lastError);
  return null;
}

/**
 * Lädt den PoseLandmarker und zusätzlich den HandLandmarker.
 * 1. Dateien aus dem Projekt (schnell, offlinefähig)
 * 2. GPU, falls WebGL verfügbar ist
 * 3. CPU als Rückfall
 * 4. CDN als Rückfall, falls die lokalen Dateien fehlen
 *
 * @param forceCpu true erzwingt den Prozessor. Das hilft bei Rechnern, deren
 * Grafik-Chip von MediaPipe nicht unterstützt wird (z. B. über ?delegate=CPU).
 */
export async function createPoseTracker(modelKey: ModelKey, forceCpu = false): Promise<PoseTracker> {
  const model = MODEL_OPTIONS.find((option) => option.key === modelKey) ?? MODEL_OPTIONS[1];
  const delegates: Delegate[] = !forceCpu && webglAvailable() ? ['GPU', 'CPU'] : ['CPU'];
  let lastError: unknown = null;

  for (const candidate of getSourceCandidates(model)) {
    let fileset: VisionFileset;
    try {
      fileset = await FilesetResolver.forVisionTasks(candidate.wasmBase);
    } catch (error) {
      lastError = error;
      continue;
    }

    for (const delegate of delegates) {
      try {
        const landmarker = await PoseLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: candidate.modelUrl,
            delegate,
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
          outputSegmentationMasks: false,
        });

        const handTracker = await createHandLandmarker(fileset, candidate, delegate, forceCpu);

        return new PoseTracker(landmarker, handTracker?.landmarker ?? null, {
          model: model.key,
          delegate,
          source: candidate.source,
          wasmBase: candidate.wasmBase,
          modelUrl: candidate.modelUrl,
          handDelegate: handTracker?.delegate ?? null,
          handSource: handTracker?.source ?? null,
        });
      } catch (error) {
        lastError = error;
      }
    }
  }

  const message = lastError instanceof Error ? lastError.message : String(lastError ?? 'unbekannter Fehler');
  throw new Error(`Pose-Modell konnte nicht geladen werden: ${message}`);
}

/** Hülle um MediaPipe PoseLandmarker und HandLandmarker. */
export class PoseTracker {
  private lastTimestamp = -1;
  private lastHandTimestamp = -1;
  private handBroken = false;

  constructor(
    private readonly landmarker: PoseLandmarker,
    private readonly handLandmarker: HandLandmarker | null,
    public readonly info: TrackerInfo,
  ) {}

  get hasHandTracker(): boolean {
    return this.handLandmarker !== null && !this.handBroken;
  }

  /** Verarbeitet ein Videobild für den Körper. Gibt null zurück, wenn keine Person erkannt wurde. */
  detect(video: HTMLVideoElement, timestampMs: number): RawPose | null {
    // MediaPipe verlangt streng steigende Zeitstempel.
    const timestamp = Math.max(Math.round(timestampMs), this.lastTimestamp + 1);
    this.lastTimestamp = timestamp;

    const result = this.landmarker.detectForVideo(video, timestamp);
    const landmarks = result.landmarks[0];
    const worldLandmarks = result.worldLandmarks[0];
    if (!landmarks || !worldLandmarks) return null;
    if (landmarks.length < LANDMARK_COUNT || worldLandmarks.length < LANDMARK_COUNT) return null;

    return {
      landmarks: landmarks.slice(0, LANDMARK_COUNT).map((point) => ({
        x: point.x,
        y: point.y,
        z: point.z,
        visibility: point.visibility ?? 1,
      })),
      worldLandmarks: worldLandmarks.slice(0, LANDMARK_COUNT).map((point) => ({
        x: point.x,
        y: point.y,
        z: point.z,
        visibility: point.visibility ?? 1,
      })),
    };
  }

  /**
   * Verarbeitet ein Videobild für beide Hände (21 Punkte pro Hand).
   * Läuft unabhängig vom Körper-Tracking, damit Hände auch außerhalb der
   * Körperpunkte erkannt werden. Gibt eine leere Liste zurück, wenn keine
   * Hand sichtbar ist oder das Handmodell nicht verfügbar ist.
   */
  detectHands(video: HTMLVideoElement, timestampMs: number): RawHand[] {
    if (!this.handLandmarker || this.handBroken) return [];

    const timestamp = Math.max(Math.round(timestampMs), this.lastHandTimestamp + 1);
    this.lastHandTimestamp = timestamp;

    try {
      const result = this.handLandmarker.detectForVideo(video, timestamp);
      const hands: RawHand[] = [];
      const count = Math.min(result.landmarks.length, result.worldLandmarks.length, 2);

      for (let i = 0; i < count; i += 1) {
        const landmarks = result.landmarks[i];
        const worldLandmarks = result.worldLandmarks[i];
        if (!landmarks || !worldLandmarks) continue;
        if (landmarks.length < HAND_LANDMARK_COUNT || worldLandmarks.length < HAND_LANDMARK_COUNT) continue;

        const category = result.handedness?.[i]?.[0];
        const rawLabel = category?.categoryName?.toLowerCase();
        const label: HandSide | null = rawLabel === 'left' || rawLabel === 'right' ? rawLabel : null;

        hands.push({
          label,
          confidence: category?.score ?? 1,
          landmarks: landmarks.slice(0, HAND_LANDMARK_COUNT).map((point) => ({
            x: point.x,
            y: point.y,
            z: point.z,
            visibility: typeof point.visibility === 'number' && point.visibility > 0 ? point.visibility : 1,
          })),
          worldLandmarks: worldLandmarks.slice(0, HAND_LANDMARK_COUNT).map((point) => ({
            x: point.x,
            y: point.y,
            z: point.z,
            visibility: typeof point.visibility === 'number' && point.visibility > 0 ? point.visibility : 1,
          })),
        });
      }

      return hands;
    } catch (error) {
      // Lieber ohne Hände weiterlaufen als die ganze Kamera-Schleife zu verlieren.
      this.handBroken = true;
      console.warn('[Körperraum] Das Handtracking wurde gestoppt:', error);
      return [];
    }
  }

  close(): void {
    this.handLandmarker?.close();
    this.landmarker.close();
  }
}
