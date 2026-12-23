import { HAND_LANDMARK_COUNT, LANDMARK_COUNT, type HandData, type HandSide, type PosePoint, type SmoothedPose } from '../types';

export interface OneEuroConfig {
  /** Kleine Werte glätten stark, große Wertefolgen schnell. */
  minCutoff: number;
  /** Größere Werte lassen schnelle Bewegungen weniger verzögert durch. */
  beta: number;
  /** Glättung der Geschwindigkeitsschätzung. */
  dCutoff: number;
}

/** Sichtbare Regler: 0 bis 100. */
export interface FilterSettings {
  /** Wie direkt schnelle Bewegungen durchkommen. */
  response: number;
  /** Wie stark kleine Zitterbewegungen beruhigt werden. */
  smoothing: number;
}

export const DEFAULT_FILTER_SETTINGS: FilterSettings = { response: 70, smoothing: 35 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Rechnet die beiden Regler in One-Euro-Werte um.
 * - "Glättung" hebt oder senkt die Grundgrenzfrequenz (minCutoff).
 * - "Reaktion" erhöht beta. Dadurch steigt die Grenzfrequenz bei schnellen
 *   Bewegungen stark an, sodass sie fast ohne Nachziehen durchkommen.
 */
export function configsFromSettings(settings: FilterSettings): { normalized: OneEuroConfig; world: OneEuroConfig } {
  const response = clamp(settings.response, 0, 100) / 100;
  const smoothing = clamp(settings.smoothing, 0, 100) / 100;
  const baseCutoff = 1.0 + (1 - smoothing) * 5.0;
  const worldBeta = 0.5 + response * response * 8.5;

  return {
    normalized: {
      minCutoff: Math.max(1.0, baseCutoff * 0.85),
      beta: 0.4 + response * response * 5.0,
      dCutoff: 1.3,
    },
    world: {
      minCutoff: baseCutoff,
      beta: worldBeta,
      dCutoff: 1.3,
    },
  };
}

class LowPass {
  private value: number | null = null;

  filter(input: number, alpha: number): number {
    if (this.value === null) {
      this.value = input;
    } else {
      this.value = alpha * input + (1 - alpha) * this.value;
    }
    return this.value;
  }

  get last(): number | null {
    return this.value;
  }

  reset(): void {
    this.value = null;
  }
}

function smoothingFactor(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

/** One-Euro-Filter für eine einzelne Zahl. */
export class OneEuroFilter {
  private readonly xFilter = new LowPass();
  private readonly dxFilter = new LowPass();
  private previousRaw: number | null = null;
  private previousTime: number | null = null;

  constructor(
    private readonly config: OneEuroConfig,
    private readonly maxGapSeconds = 0.25,
  ) {}

  reset(): void {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.previousRaw = null;
    this.previousTime = null;
  }

  filter(value: number, timestampSeconds: number): number {
    if (this.previousTime === null || this.previousRaw === null) {
      this.previousTime = timestampSeconds;
      this.previousRaw = value;
      this.dxFilter.filter(0, 1);
      return this.xFilter.filter(value, 1);
    }

    const dt = timestampSeconds - this.previousTime;
    if (dt <= 0) {
      return this.xFilter.last ?? value;
    }
    if (dt > this.maxGapSeconds) {
      // Nach einer Pause neu anfangen, damit die Figur nicht kurz "nachzieht".
      this.previousTime = timestampSeconds;
      this.previousRaw = value;
      this.xFilter.reset();
      this.dxFilter.filter(0, 1);
      return this.xFilter.filter(value, 1);
    }

    const dx = (value - this.previousRaw) / dt;
    const edx = this.dxFilter.filter(dx, smoothingFactor(this.config.dCutoff, dt));
    const cutoff = this.config.minCutoff + this.config.beta * Math.abs(edx);
    const result = this.xFilter.filter(value, smoothingFactor(cutoff, dt));

    this.previousRaw = value;
    this.previousTime = timestampSeconds;
    return result;
  }
}

const DEFAULT_CONFIGS = configsFromSettings(DEFAULT_FILTER_SETTINGS);
export const NORMALIZED_FILTER_CONFIG: OneEuroConfig = DEFAULT_CONFIGS.normalized;
export const WORLD_FILTER_CONFIG: OneEuroConfig = DEFAULT_CONFIGS.world;

/**
 * Glättet alle 33 Körperpunkte.
 * Bildkoordinaten und Weltkoordinaten bekommen getrennte Filter,
 * weil sie in verschiedenen Einheiten gemessen werden.
 */
export class PoseOneEuroFilter {
  private readonly normalized: OneEuroFilter[] = [];
  private readonly world: OneEuroFilter[] = [];
  private readonly normalizedConfig: OneEuroConfig;
  private readonly worldConfig: OneEuroConfig;

  constructor(
    normalizedConfig: OneEuroConfig = NORMALIZED_FILTER_CONFIG,
    worldConfig: OneEuroConfig = WORLD_FILTER_CONFIG,
  ) {
    this.normalizedConfig = { ...normalizedConfig };
    this.worldConfig = { ...worldConfig };
    for (let i = 0; i < LANDMARK_COUNT * 3; i += 1) {
      this.normalized.push(new OneEuroFilter(this.normalizedConfig));
      this.world.push(new OneEuroFilter(this.worldConfig));
    }
  }

  setConfigs(normalizedConfig: OneEuroConfig, worldConfig: OneEuroConfig): void {
    Object.assign(this.normalizedConfig, normalizedConfig);
    Object.assign(this.worldConfig, worldConfig);
  }

  reset(): void {
    for (const filter of this.normalized) filter.reset();
    for (const filter of this.world) filter.reset();
  }

  /**
   * @param rawLandmarks Normalisierte Punkte von MediaPipe (x, y, z, visibility)
   * @param rawWorld Weltpunkte von MediaPipe in Metern (x, y, z, visibility)
   * @param timestampMs Zeitpunkt in Millisekunden
   */
  filter(rawLandmarks: PosePoint[], rawWorld: PosePoint[], timestampMs: number): SmoothedPose {
    const t = timestampMs / 1000;
    const landmarks: PosePoint[] = [];
    const worldLandmarks: PosePoint[] = [];

    for (let i = 0; i < LANDMARK_COUNT; i += 1) {
      const p = rawLandmarks[i] ?? { x: 0, y: 0, z: 0, visibility: 0 };
      const w = rawWorld[i] ?? { x: 0, y: 0, z: 0, visibility: 0 };
      const base = i * 3;

      landmarks.push({
        x: this.normalized[base].filter(p.x, t),
        y: this.normalized[base + 1].filter(p.y, t),
        z: this.normalized[base + 2].filter(p.z, t),
        visibility: p.visibility,
      });

      worldLandmarks.push({
        x: this.world[base].filter(w.x, t),
        y: this.world[base + 1].filter(w.y, t),
        z: this.world[base + 2].filter(w.z, t),
        visibility: w.visibility,
      });
    }

    return { landmarks, worldLandmarks };
  }
}

const HAND_OFFSET: Record<HandSide, number> = { left: 0, right: HAND_LANDMARK_COUNT * 3 };

/**
 * Glättet die 21 Punkte einer Hand, getrennt für links und rechts.
 * Die Hand wird seltener erkannt als der Körper. Deshalb werden die Filter
 * erst nach einer kurzen Pause zurückgesetzt, nicht bei jedem fehlenden Bild.
 */
export class HandOneEuroFilter {
  private readonly normalized: OneEuroFilter[] = [];
  private readonly world: OneEuroFilter[] = [];
  private readonly normalizedConfig: OneEuroConfig;
  private readonly worldConfig: OneEuroConfig;

  constructor(
    normalizedConfig: OneEuroConfig = NORMALIZED_FILTER_CONFIG,
    worldConfig: OneEuroConfig = WORLD_FILTER_CONFIG,
  ) {
    this.normalizedConfig = { ...normalizedConfig };
    this.worldConfig = { ...worldConfig };
    for (let i = 0; i < HAND_LANDMARK_COUNT * 3 * 2; i += 1) {
      // Hände werden seltener gemessen (etwa 3–15 Mal pro Sekunde). Deshalb
      // darf der Filter auch bei 0,3–0,6 s Abstand weiterrechnen statt neu zu starten.
      this.normalized.push(new OneEuroFilter(this.normalizedConfig, 0.7));
      this.world.push(new OneEuroFilter(this.worldConfig, 0.7));
    }
  }

  setConfigs(normalizedConfig: OneEuroConfig, worldConfig: OneEuroConfig): void {
    Object.assign(this.normalizedConfig, normalizedConfig);
    Object.assign(this.worldConfig, worldConfig);
  }

  reset(): void {
    for (const filter of this.normalized) filter.reset();
    for (const filter of this.world) filter.reset();
  }

  resetSide(side: HandSide): void {
    const offset = HAND_OFFSET[side];
    for (let i = 0; i < HAND_LANDMARK_COUNT * 3; i += 1) {
      this.normalized[offset + i].reset();
      this.world[offset + i].reset();
    }
  }

  filterSide(raw: HandData, timestampMs: number, side: HandSide): HandData | null {
    if (!raw || raw.landmarks.length < HAND_LANDMARK_COUNT || raw.worldLandmarks.length < HAND_LANDMARK_COUNT) {
      return null;
    }

    const t = timestampMs / 1000;
    const offset = HAND_OFFSET[side];
    const landmarks: PosePoint[] = [];
    const worldLandmarks: PosePoint[] = [];

    for (let i = 0; i < HAND_LANDMARK_COUNT; i += 1) {
      const p = raw.landmarks[i] ?? { x: 0, y: 0, z: 0, visibility: 1 };
      const w = raw.worldLandmarks[i] ?? { x: 0, y: 0, z: 0, visibility: 1 };
      const base = offset + i * 3;

      landmarks.push({
        x: this.normalized[base].filter(p.x, t),
        y: this.normalized[base + 1].filter(p.y, t),
        z: this.normalized[base + 2].filter(p.z, t),
        visibility: p.visibility,
      });

      worldLandmarks.push({
        x: this.world[base].filter(w.x, t),
        y: this.world[base + 1].filter(w.y, t),
        z: this.world[base + 2].filter(w.z, t),
        visibility: w.visibility,
      });
    }

    return { ...raw, landmarks, worldLandmarks };
  }
}
