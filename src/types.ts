export const LANDMARK_COUNT = 33;
export const HAND_LANDMARK_COUNT = 21;

/** Ein Körperpunkt. x/y/z sind je nach Quelle Bildanteile oder Meter. */
export interface PosePoint {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

/** Geglättete Körperpunkte: Bildposition (2D + Tiefe) und Weltposition (3D). */
export interface SmoothedPose {
  landmarks: PosePoint[];
  worldLandmarks: PosePoint[];
}

export type HandSide = 'left' | 'right';
export type HandStatus = 'real' | 'estimated' | 'lost';

/** Kurzer Hinweis, was die Hand gerade tut. Keine sichere Aussage. */
export type HandActivity =
  | 'ruhig'
  | 'bewegt'
  | 'hinter dem Rücken'
  | 'hinter dem Rücken verschränkt'
  | 'in der Tasche'
  | 'außerhalb des Bildes'
  | 'unbekannt';

/**
 * Eine Hand mit 21 Punkten.
 * landmarks: Bildpunkte (0 = Handgelenk, 1–20 = Finger), absolut.
 * worldLandmarks: 3D-Punkte in Metern, relativ zum Handgelenk (Punkt 0 liegt bei 0).
 * anchor: Handgelenk in MediaPipe-Weltkoordinaten (Meter, roh). Fehlt er,
 * hängt die Hand am Handgelenk der Pose.
 */
export interface HandData {
  landmarks: PosePoint[];
  worldLandmarks: PosePoint[];
  anchor?: PosePoint;
  status: 'real' | 'estimated';
  confidence: number;
  activity: HandActivity;
}

/** Beide Hände. Fehlt eine Hand, ist ihr Wert null. */
export interface HandFrame {
  left: HandData | null;
  right: HandData | null;
}

export interface HandSideInfo {
  status: HandStatus;
  confidence: number;
  activity: HandActivity;
}

export interface HandReport {
  left: HandSideInfo;
  right: HandSideInfo;
}
