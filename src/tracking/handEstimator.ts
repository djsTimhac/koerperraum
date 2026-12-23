import {
  HAND_LANDMARK_COUNT,
  type HandActivity,
  type HandData,
  type HandFrame,
  type HandReport,
  type HandSide,
  type HandSideInfo,
  type HandStatus,
  type PosePoint,
} from '../types';

/** Geschätzte Hand: wird gezeigt, wenn die echte Hand nicht erkannt wird. */
export type EstimateKind = 'behindBack' | 'pocket' | 'outside' | 'armReach';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Vec2 {
  x: number;
  y: number;
}

export interface PoseForEstimate {
  landmarks: PosePoint[];
  worldLandmarks: PosePoint[];
}

export interface HiddenHandEstimate {
  side: HandSide;
  kind: EstimateKind;
  targetWorld: Vec3;
  targetNormalized: Vec2;
  fingerDirWorld: Vec3;
  fingerDir2D: Vec2;
  handSideWorld: Vec3;
  handSide2D: Vec2;
  backWorld: Vec3;
  scale2D: number;
  confidence: number;
  outsideFrame: boolean;
  armsCloseToBody: boolean;
}

export interface EstimatorInput {
  now: number;
  pose: PoseForEstimate | null;
  realHands: HandFrame;
  handDetectionHasRun: boolean;
}

export interface EstimatorResult {
  hands: HandFrame;
  report: HandReport;
}

const SIDES: readonly HandSide[] = ['left', 'right'];
const ARM_VIS_MIN = 0.3;
const WRIST_VIS_MIN = 0.2;
const HANDOFF_MS = 240;
const LOST_CLEAR_MS = 650;
const MAX_SPEED_WORLD = 2.5;
const MAX_SPEED_NORM = 3.0;

// Handform in Metern im lokalen Handsystem: [quer über die Hand, entlang der Finger, Handfläche].
// Leicht geschlossene Hand, damit sie hinter dem Rücken oder in der Tasche plausibel wirkt.
const LOCAL_HAND: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0],
  [0.028, 0.025, 0.004], [0.05, 0.045, 0.012], [0.052, 0.068, 0.022], [0.038, 0.08, 0.03],
  [0.027, 0.085, 0], [0.03, 0.112, -0.01], [0.028, 0.118, -0.03], [0.024, 0.1, -0.048],
  [0.008, 0.09, 0], [0.008, 0.12, -0.01], [0.006, 0.126, -0.03], [0.004, 0.106, -0.05],
  [-0.012, 0.087, 0], [-0.014, 0.115, -0.01], [-0.014, 0.118, -0.03], [-0.014, 0.099, -0.048],
  [-0.031, 0.078, 0], [-0.034, 0.1, -0.008], [-0.032, 0.1, -0.026], [-0.03, 0.083, -0.04],
];

function v3(x = 0, y = 0, z = 0): Vec3 {
  return { x, y, z };
}
function add3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}
function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}
function mul3(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}
function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
function cross3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}
function len3(a: Vec3): number {
  return Math.hypot(a.x, a.y, a.z);
}
function dist3(a: Vec3, b: Vec3): number {
  return len3(sub3(a, b));
}
function norm3(a: Vec3, fallback: Vec3): Vec3 {
  const l = len3(a);
  return l > 1e-6 ? mul3(a, 1 / l) : { ...fallback };
}
function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
}
function v2(x = 0, y = 0): Vec2 {
  return { x, y };
}
function add2(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}
function sub2(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}
function mul2(a: Vec2, s: number): Vec2 {
  return { x: a.x * s, y: a.y * s };
}
function dot2(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}
function len2(a: Vec2): number {
  return Math.hypot(a.x, a.y);
}
function dist2(a: Vec2, b: Vec2): number {
  return len2(sub2(a, b));
}
function norm2(a: Vec2, fallback: Vec2): Vec2 {
  const l = len2(a);
  return l > 1e-6 ? mul2(a, 1 / l) : { ...fallback };
}
function lerp2(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
function clamp01(value: number): number {
  return clamp(value, 0, 1);
}
function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}
function pointFinite(p: PosePoint | undefined): p is PosePoint {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
}
function inFrame(p: Vec2, margin: number): boolean {
  return p.x >= -margin && p.x <= 1 + margin && p.y >= -margin && p.y <= 1 + margin;
}
function clampFrame(p: Vec2): Vec2 {
  return { x: clamp(p.x, 0.04, 0.96), y: clamp(p.y, 0.04, 0.96) };
}
function clonePoints(points: PosePoint[]): PosePoint[] {
  return points.map((p) => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility }));
}
function lerpPoints(a: PosePoint[], b: PosePoint[], t: number): PosePoint[] {
  const out: PosePoint[] = [];
  for (let i = 0; i < HAND_LANDMARK_COUNT; i += 1) {
    const pa = a[i] ?? { x: 0, y: 0, z: 0, visibility: 1 };
    const pb = b[i] ?? pa;
    out.push({
      x: pa.x + (pb.x - pa.x) * t,
      y: pa.y + (pb.y - pa.y) * t,
      z: pa.z + (pb.z - pa.z) * t,
      visibility: 1,
    });
  }
  return out;
}
function translatePoints(points: PosePoint[], deltaX: number, deltaY: number): PosePoint[] {
  return points.map((p) => ({ x: p.x + deltaX, y: p.y + deltaY, z: p.z, visibility: p.visibility }));
}
function emptyInfo(): HandSideInfo {
  return { status: 'lost', confidence: 0, activity: 'unbekannt' };
}

const WRIST_INDEX: Record<HandSide, number> = { left: 15, right: 16 };
const ELBOW_INDEX: Record<HandSide, number> = { left: 13, right: 14 };
const SHOULDER_INDEX: Record<HandSide, number> = { left: 11, right: 12 };

/**
 * Leitet aus der Körperpose eine plausible versteckte Handposition ab.
 * Gibt null zurück, wenn Schulter oder Ellbogen nicht im Bild sind.
 */
export function estimateHiddenHand(side: HandSide, pose: PoseForEstimate): HiddenHandEstimate | null {
  const { landmarks, worldLandmarks } = pose;
  if (landmarks.length < 33 || worldLandmarks.length < 33) return null;
  const core = [11, 12, 13, 14, 15, 16, 23, 24];
  if (!core.every((index) => pointFinite(landmarks[index]) && pointFinite(worldLandmarks[index]))) return null;

  const shN = landmarks[SHOULDER_INDEX[side]];
  const elN = landmarks[ELBOW_INDEX[side]];
  const wrN = landmarks[WRIST_INDEX[side]];
  const shW = worldLandmarks[SHOULDER_INDEX[side]];
  const elW = worldLandmarks[ELBOW_INDEX[side]];
  const wrW = worldLandmarks[WRIST_INDEX[side]];
  const shLN = landmarks[11];
  const shRN = landmarks[12];
  const hipLN = landmarks[23];
  const hipRN = landmarks[24];
  const shLW = worldLandmarks[11];
  const shRW = worldLandmarks[12];
  const hipLW = worldLandmarks[23];
  const hipRW = worldLandmarks[24];

  const elbowVis = elW.visibility;
  const shoulderVis = Math.min(shLW.visibility, shRW.visibility);
  const wristVis = wrW.visibility;
  const armVisible =
    shLW.visibility >= ARM_VIS_MIN &&
    elbowVis >= ARM_VIS_MIN &&
    inFrame({ x: shN.x, y: shN.y }, 0.25) &&
    inFrame({ x: elN.x, y: elN.y }, 0.25);
  if (!armVisible) return null;

  const shoulderMidW = mul3(add3(shLW, shRW), 0.5);
  const hipMidW = mul3(add3(hipLW, hipRW), 0.5);
  // Körperrahmen: seitlich (zum linken Arm), oben, vorn (Brust) und hinten (Rücken).
  let lateral = norm3(sub3(shLW, shRW), v3(1, 0, 0));
  let up = norm3(sub3(shoulderMidW, hipMidW), v3(0, -1, 0));
  lateral = norm3(sub3(lateral, mul3(up, dot3(lateral, up))), v3(1, 0, 0));
  up = norm3(sub3(up, mul3(lateral, dot3(up, lateral))), v3(0, -1, 0));
  const forward = norm3(cross3(lateral, up), v3(0, 0, -1));
  const back = mul3(forward, -1);
  const down = mul3(up, -1);
  const sideSign = side === 'left' ? 1 : -1;
  const handSide = mul3(lateral, sideSign);
  const torsoLen = Math.max(0.25, dist3(shoulderMidW, hipMidW));
  const hipHalf = clamp(dist3(hipLW, hipRW) * 0.5, 0.08, 0.18);

  // Ziele hinter dem Rücken und an der Hüfte (Tasche), mit der Körpergröße skaliert.
  const behindTarget = add3(
    add3(hipMidW, mul3(up, torsoLen * 0.32)),
    add3(mul3(handSide, hipHalf * 0.55), mul3(back, torsoLen * 0.44)),
  );
  const pocketTarget = add3(
    add3(hipMidW, mul3(handSide, hipHalf * 2.2)),
    add3(mul3(up, -torsoLen * 0.04), mul3(back, torsoLen * 0.1)),
  );

  const wristInFrame = wristVis >= WRIST_VIS_MIN && inFrame({ x: wrN.x, y: wrN.y }, 0.015);
  const wristNearFrame = wristVis >= 0.05 && inFrame({ x: wrN.x, y: wrN.y }, 0.12);
  const wristW = v3(wrW.x, wrW.y, wrW.z);
  const elbowW = v3(elW.x, elW.y, elW.z);
  const shoulderW = v3(shW.x, shW.y, shW.z);
  const hipMid = v3(hipMidW.x, hipMidW.y, hipMidW.z);
  const wristRel = sub3(wristW, hipMid);
  const elbowRel = sub3(elbowW, hipMid);
  const wristBehind =
    wristInFrame &&
    dot3(wristRel, back) > torsoLen * 0.12 &&
    Math.abs(dot3(wristRel, handSide)) < hipHalf * 1.05 &&
    dist3(wristW, hipMid) < torsoLen * 1.3;
  // Hangender Arm: Ellbogen liegt deutlich unter der Schulter (nicht seitlich erhoben).
  const elbowDrop = dot3(sub3(elbowW, shoulderW), down);
  const elbowLow = elbowDrop > torsoLen * 0.15 && elbowDrop < torsoLen * 1.1;
  const armsCloseToBody = Math.abs(dot3(elbowRel, lateral)) < torsoLen * 0.9;
  const pocketNear = wristInFrame && elbowLow && dist3(wristW, pocketTarget) < torsoLen * 0.45;

  const forearmLen = wristNearFrame ? clamp(dist3(elbowW, wristW), 0.14, 0.36) : torsoLen * 0.55;
  const armDir = norm3(sub3(elbowW, shoulderW), down);
  const extrapTarget = add3(elbowW, mul3(armDir, forearmLen));

  let kind: EstimateKind;
  let targetWorld: Vec3;
  if (wristBehind) {
    kind = 'behindBack';
    targetWorld = lerp3(wristW, behindTarget, 0.6);
  } else if (pocketNear) {
    kind = 'pocket';
    targetWorld = lerp3(wristW, pocketTarget, 0.5);
  } else if (wristInFrame && elbowLow && dist3(wristW, hipMid) < torsoLen * 0.85) {
    const lateralW = dot3(wristRel, handSide);
    const backW = dot3(wristRel, back);
    if (lateralW < hipHalf * 0.95 && backW > -torsoLen * 0.12) {
      kind = 'behindBack';
      targetWorld = lerp3(wristW, behindTarget, 0.5);
    } else {
      kind = 'pocket';
      targetWorld = lerp3(wristW, pocketTarget, 0.35);
    }
  } else {
    kind = 'armReach';
    targetWorld = wristNearFrame ? wristW : extrapTarget;
  }

  // Bildpunkte: dieselbe Logik in 2D, damit das gestrichelte Skelett zum Bild passt.
  const shoulderMidN = { x: (shLN.x + shRN.x) * 0.5, y: (shLN.y + shRN.y) * 0.5 };
  const hipMidN = { x: (hipLN.x + hipRN.x) * 0.5, y: (hipLN.y + hipRN.y) * 0.5 };
  let up2 = norm2(sub2(shoulderMidN, hipMidN), v2(0, -1));
  let lateral2 = norm2(sub2(shLN, shRN), v2(1, 0));
  lateral2 = norm2(sub2(lateral2, mul2(up2, dot2(lateral2, up2))), v2(1, 0));
  up2 = norm2(sub2(up2, mul2(lateral2, dot2(up2, lateral2))), v2(0, -1));
  const down2 = mul2(up2, -1);
  const handSide2D = mul2(lateral2, sideSign);
  const torso2D = Math.max(0.08, dist2(shoulderMidN, hipMidN));
  const scale2D = torso2D / 0.5;
  const hipHalfN = hipHalf * scale2D;
  const behind2D = add2(hipMidN, add2(mul2(up2, torso2D * 0.32), mul2(handSide2D, hipHalfN * 0.55)));
  const pocket2D = add2(hipMidN, add2(mul2(handSide2D, hipHalfN * 2.2), mul2(up2, -torso2D * 0.04)));

  let targetNormalized: Vec2;
  let outsideFrame = false;
  if (kind === 'behindBack') {
    targetNormalized = behind2D;
  } else if (kind === 'pocket') {
    targetNormalized = pocket2D;
  } else {
    const armDir2D = norm2(sub2(elN, shN), down2);
    const extrap2D = add2({ x: elN.x, y: elN.y }, mul2(armDir2D, forearmLen * scale2D));
    const wristOutside = !inFrame({ x: wrN.x, y: wrN.y }, 0.015);
    if (wristOutside) {
      // Der Handpunkt der Pose liegt außerhalb des Bildes: Geisterhand an den Rand setzen.
      kind = 'outside';
      outsideFrame = true;
      targetNormalized = clampFrame({ x: wrN.x, y: wrN.y });
    } else {
      targetNormalized = wristNearFrame ? { x: wrN.x, y: wrN.y } : extrap2D;
      if (!inFrame(targetNormalized, 0.015)) {
        kind = 'outside';
        outsideFrame = true;
        targetNormalized = clampFrame(targetNormalized);
      }
    }
  }
  if (!inFrame(targetNormalized, 0.015)) {
    outsideFrame = true;
    targetNormalized = clampFrame(targetNormalized);
  }

  const fingerDeltaWorld = sub3(targetWorld, elbowW);
  const fingerDirWorld = len3(fingerDeltaWorld) > 0.04 ? norm3(fingerDeltaWorld, down) : down;
  const fingerDelta2D = sub2(targetNormalized, { x: elN.x, y: elN.y });
  const fingerDir2D = len2(fingerDelta2D) > 0.012 ? norm2(fingerDelta2D, down2) : down2;

  let confidence =
    0.34 +
    0.22 * clamp01(Math.min(shoulderVis, elbowVis)) +
    (wristInFrame ? 0.12 * clamp01(wristVis) : 0.03);
  if (kind === 'behindBack') confidence += 0.06;
  if (kind === 'pocket') confidence += 0.08;
  if (outsideFrame) confidence -= 0.12;
  confidence = clamp(confidence, 0.22, 0.86);

  return {
    side,
    kind,
    targetWorld,
    targetNormalized,
    fingerDirWorld,
    fingerDir2D,
    handSideWorld: handSide,
    handSide2D,
    backWorld: back,
    scale2D,
    confidence,
    outsideFrame,
    armsCloseToBody,
  };
}

/** Baut die 21 Punkte einer geschätzten Hand (Weltpunkte relativ zum Handgelenk + Bildpunkte). */
function buildGhostHand(estimate: HiddenHandEstimate): { world: PosePoint[]; norm: PosePoint[] } {
  const v = norm3(estimate.fingerDirWorld, v3(0, 1, 0));
  let u = sub3(estimate.handSideWorld, mul3(v, dot3(estimate.handSideWorld, v)));
  if (len3(u) < 0.01) u = cross3(v, estimate.backWorld);
  u = norm3(u, v3(1, 0, 0));
  const w = norm3(cross3(u, v), v3(0, 0, 1));
  const thumbSign = estimate.side === 'left' ? -1 : 1;

  const world: PosePoint[] = LOCAL_HAND.map(([a, b, c]) => {
    const p = add3(mul3(u, a * thumbSign), add3(mul3(v, b), mul3(w, c)));
    return { x: p.x, y: p.y, z: p.z, visibility: 1 };
  });
  world[0] = { x: 0, y: 0, z: 0, visibility: 1 };

  const acrossBase = estimate.handSide2D;
  const across = norm2(
    sub2(acrossBase, mul2(estimate.fingerDir2D, dot2(acrossBase, estimate.fingerDir2D))),
    v2(estimate.fingerDir2D.y, -estimate.fingerDir2D.x),
  );
  const s = estimate.scale2D;
  const norm: PosePoint[] = LOCAL_HAND.map(([a, b]) => ({
    x: estimate.targetNormalized.x + estimate.fingerDir2D.x * b * s + across.x * a * thumbSign * s,
    y: estimate.targetNormalized.y + estimate.fingerDir2D.y * b * s + across.y * a * thumbSign * s,
    z: 0,
    visibility: 1,
  }));
  norm[0] = { x: estimate.targetNormalized.x, y: estimate.targetNormalized.y, z: 0, visibility: 1 };

  return { world, norm };
}

interface HandoffState {
  start: number;
  world: PosePoint[];
  norm: PosePoint[];
  anchor: Vec3;
  confidence: number;
}

interface SideState {
  status: HandStatus;
  confidence: number;
  activity: HandActivity;
  estimateKind: EstimateKind | null;
  ghostWorld: PosePoint[] | null;
  ghostNorm: PosePoint[] | null;
  ghostAnchor: Vec3 | null;
  ghostSpeed: number;
  velocityWorld: Vec3;
  velocityNorm: Vec2;
  lastTime: number | null;
  lastOutput: HandData | null;
  handoff: HandoffState | null;
  lastRealSampleAnchor: Vec3 | null;
  lastRealSampleNorm: Vec2 | null;
  lastRealSampleAt: number | null;
  lastNormChangeAt: number | null;
  realSpeed: number;
  lostAt: number | null;
}

function createSideState(): SideState {
  return {
    status: 'lost',
    confidence: 0,
    activity: 'unbekannt',
    estimateKind: null,
    ghostWorld: null,
    ghostNorm: null,
    ghostAnchor: null,
    ghostSpeed: 0,
    velocityWorld: v3(),
    velocityNorm: v2(),
    lastTime: null,
    lastOutput: null,
    handoff: null,
    lastRealSampleAnchor: null,
    lastRealSampleNorm: null,
    lastRealSampleAt: null,
    lastNormChangeAt: null,
    realSpeed: 0,
    lostAt: null,
  };
}

function getPoseWrist(pose: PoseForEstimate | null, side: HandSide): Vec3 | null {
  if (!pose) return null;
  const wrist = pose.worldLandmarks[WRIST_INDEX[side]];
  if (!pointFinite(wrist)) return null;
  return v3(wrist.x, wrist.y, wrist.z);
}

function clampVec3Speed(v: Vec3, max: number): Vec3 {
  const l = len3(v);
  return l > max ? mul3(v, max / l) : v;
}

function clampVec2Speed(v: Vec2, max: number): Vec2 {
  const l = len2(v);
  return l > max ? mul2(v, max / l) : v;
}

/**
 * Schätzt verdeckte Hände, hält sie weich und blendet beim Auftauchen
 * einer echten Hand sanft über. Arbeitet nur mit den Pose- und Handdaten.
 */
export class HandEstimator {
  private enabled = true;
  private readonly sides: Record<HandSide, SideState> = {
    left: createSideState(),
    right: createSideState(),
  };

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      for (const side of SIDES) {
        const s = this.sides[side];
        s.handoff = null;
        s.status = 'lost';
        s.estimateKind = null;
        s.activity = 'unbekannt';
        s.confidence = 0;
        s.ghostWorld = null;
        s.ghostNorm = null;
        s.ghostAnchor = null;
        s.velocityWorld = v3();
        s.velocityNorm = v2();
        s.ghostSpeed = 0;
        s.lastOutput = null;
      }
    }
  }

  reset(): void {
    for (const side of SIDES) this.sides[side] = createSideState();
  }

  update(input: EstimatorInput): EstimatorResult {
    const { now, pose, realHands, handDetectionHasRun } = input;
    const estimates: Record<HandSide, HiddenHandEstimate | null> = {
      left: pose ? estimateHiddenHand('left', pose) : null,
      right: pose ? estimateHiddenHand('right', pose) : null,
    };

    const hands: HandFrame = { left: null, right: null };
    const report: HandReport = { left: emptyInfo(), right: emptyInfo() };

    for (const side of SIDES) {
      const real = realHands[side];
      if (real && real.landmarks.length >= HAND_LANDMARK_COUNT && real.worldLandmarks.length >= HAND_LANDMARK_COUNT) {
        const hand = this.updateReal(side, real, pose, now);
        hands[side] = hand;
        report[side] = { status: 'real', confidence: 1, activity: hand.activity };
      } else {
        const result = this.updateHidden(side, estimates[side], now, handDetectionHasRun);
        hands[side] = result.hand;
        report[side] = result.info;
      }
    }

    // Beide Hände hinter dem Rücken: nur ein Hinweis, wenn beide Armlagen dazu passen.
    if (
      hands.left?.status === 'estimated' &&
      hands.right?.status === 'estimated' &&
      this.sides.left.estimateKind === 'behindBack' &&
      this.sides.right.estimateKind === 'behindBack'
    ) {
      hands.left.activity = 'hinter dem Rücken verschränkt';
      hands.right.activity = 'hinter dem Rücken verschränkt';
      report.left.activity = hands.left.activity;
      report.right.activity = hands.right.activity;
    }

    return { hands, report };
  }

  private updateReal(side: HandSide, real: HandData, pose: PoseForEstimate | null, now: number): HandData {
    const s = this.sides[side];
    const poseWrist = getPoseWrist(pose, side);
    const anchor: Vec3 | null = poseWrist ?? s.ghostAnchor ?? s.lastRealSampleAnchor;
    const anchorNorm: Vec2 = { x: real.landmarks[0].x, y: real.landmarks[0].y };
    const lastTime = s.lastTime;

    if (lastTime !== null) {
      const gap = now - lastTime;
      if (gap > 450) {
        s.realSpeed = 0;
        s.velocityWorld = v3();
        s.velocityNorm = v2();
      }
    }

    // Geschwindigkeit für kurze Fortschreibung und die Aktivität "ruhig/bewegt".
    if (s.lastRealSampleAt !== null && now - s.lastRealSampleAt > 450) {
      s.velocityWorld = v3();
      s.realSpeed = 0;
    }
    if (anchor && s.lastRealSampleAnchor && s.lastRealSampleAt !== null) {
      const dt = (now - s.lastRealSampleAt) / 1000;
      if (dt > 0.004 && dt < 0.45) {
        const delta = sub3(anchor, s.lastRealSampleAnchor);
        const speed = clamp(dist3(anchor, s.lastRealSampleAnchor) / dt, 0, 4);
        s.realSpeed = s.realSpeed === 0 ? speed : s.realSpeed * 0.65 + speed * 0.35;
        const inst = clampVec3Speed(mul3(delta, 1 / dt), MAX_SPEED_WORLD);
        s.velocityWorld = lerp3(s.velocityWorld, inst, 0.55);
      }
    }
    if (s.lastRealSampleNorm && s.lastNormChangeAt !== null && dist2(anchorNorm, s.lastRealSampleNorm) > 0.0008) {
      const dt = (now - s.lastNormChangeAt) / 1000;
      if (dt > 0.02 && dt < 0.5) {
        const inst = clampVec2Speed(mul2(sub2(anchorNorm, s.lastRealSampleNorm), 1 / dt), MAX_SPEED_NORM);
        s.velocityNorm = lerp2(s.velocityNorm, inst, 0.6);
      }
      s.lastNormChangeAt = now;
    } else if (s.lastNormChangeAt === null) {
      s.lastNormChangeAt = now;
    }

    const activity: HandActivity = s.realSpeed > 0.35 ? 'bewegt' : 'ruhig';

    // Beim Auftauchen nach einer Schätzung weich vom Geist zur echten Hand überblenden.
    const previous = s.lastOutput;
    if (s.status === 'estimated' && previous && previous.status === 'estimated' && !s.handoff) {
      const fromAnchor = previous.anchor ? v3(previous.anchor.x, previous.anchor.y, previous.anchor.z) : (s.ghostAnchor ?? anchor ?? v3());
      s.handoff = {
        start: now,
        world: clonePoints(previous.worldLandmarks),
        norm: clonePoints(previous.landmarks),
        anchor: fromAnchor,
        confidence: previous.confidence,
      };
    }

    let outWorld = clonePoints(real.worldLandmarks);
    let outNorm = clonePoints(real.landmarks);
    let outAnchor: Vec3 | null = anchor;
    let confidence = 1;

    if (s.handoff) {
      const k = clamp01((now - s.handoff.start) / HANDOFF_MS);
      const ease = smoothstep(k);
      outWorld = lerpPoints(s.handoff.world, real.worldLandmarks, ease);
      outNorm = lerpPoints(s.handoff.norm, real.landmarks, ease);
      if (anchor) outAnchor = lerp3(s.handoff.anchor, anchor, ease);
      confidence = s.handoff.confidence + (1 - s.handoff.confidence) * ease;
      if (k >= 1) s.handoff = null;
    }

    const out: HandData = {
      landmarks: outNorm,
      worldLandmarks: outWorld,
      ...(outAnchor ? { anchor: { ...outAnchor, visibility: 1 } } : {}),
      status: 'real',
      confidence,
      activity,
    };

    s.status = 'real';
    s.confidence = confidence;
    s.activity = activity;
    s.estimateKind = null;
    s.lostAt = null;
    s.lastTime = now;
    s.lastOutput = out;
    s.ghostWorld = clonePoints(out.worldLandmarks);
    s.ghostNorm = clonePoints(out.landmarks);
    s.ghostAnchor = outAnchor ? { ...outAnchor } : null;

    s.lastRealSampleAnchor = anchor ? { ...anchor } : null;
    if (!s.lastRealSampleNorm || dist2(anchorNorm, s.lastRealSampleNorm) > 0.0008) {
      s.lastRealSampleNorm = { ...anchorNorm };
    }
    s.lastRealSampleAt = now;

    return out;
  }

  private updateHidden(
    side: HandSide,
    estimate: HiddenHandEstimate | null,
    now: number,
    handDetectionHasRun: boolean,
  ): { hand: HandData | null; info: HandSideInfo } {
    const s = this.sides[side];
    s.handoff = null;

    if (!this.enabled || !handDetectionHasRun || !estimate) {
      if (s.status !== 'lost') s.lostAt = now;
      s.status = 'lost';
      s.confidence = 0;
      s.activity = 'unbekannt';
      s.estimateKind = null;
      s.lastOutput = null;
      s.velocityWorld = v3();
      s.velocityNorm = v2();
      s.ghostSpeed = 0;
      if (s.lostAt !== null && now - s.lostAt > LOST_CLEAR_MS) {
        s.ghostWorld = null;
        s.ghostNorm = null;
        s.ghostAnchor = null;
      }
      s.lastTime = now;
      return { hand: null, info: { status: 'lost', confidence: 0, activity: 'unbekannt' } };
    }

    const built = buildGhostHand(estimate);
    const starting = s.status !== 'estimated' || !s.ghostWorld || !s.ghostNorm || !s.ghostAnchor;
    const dt = s.lastTime === null ? 0.016 : clamp((now - s.lastTime) / 1000, 0, 0.12);

    if (starting) {
      const hasPrevious = s.ghostWorld !== null && s.ghostNorm !== null && s.ghostAnchor !== null;
      if (hasPrevious) {
        // Vom letzten echten (oder alten geschätzten) Stand weich zum neuen Ziel laufen.
        s.ghostWorld = lerpPoints(s.ghostWorld!, built.world, 1 - Math.exp(-dt / 0.12));
        s.ghostNorm = lerpPoints(s.ghostNorm!, built.norm, 1 - Math.exp(-dt / 0.12));
        s.ghostAnchor = lerp3(s.ghostAnchor!, estimate.targetWorld, 1 - Math.exp(-dt / 0.12));
      } else {
        s.ghostWorld = built.world;
        s.ghostNorm = built.norm;
        s.ghostAnchor = { ...estimate.targetWorld };
        s.velocityWorld = v3();
        s.velocityNorm = v2();
      }
    } else {
      // Kurze Bewegungsfortschreibung: Geschwindigkeit wirkt noch etwas nach und klingt ab.
      const decay = Math.exp(-dt / 0.22);
      const prevAnchor = s.ghostAnchor!;
      const vel = mul3(s.velocityWorld, dt * decay);
      s.velocityWorld = mul3(s.velocityWorld, decay);
      s.velocityNorm = mul2(s.velocityNorm, decay);
      const pulled = lerp3(add3(prevAnchor, vel), estimate.targetWorld, 1 - Math.exp(-dt / 0.11));
      s.ghostAnchor = pulled;

      const shapeMix = 1 - Math.exp(-dt / 0.09);
      const movedNorm = translatePoints(s.ghostNorm!, s.velocityNorm.x * dt, s.velocityNorm.y * dt);
      s.ghostNorm = lerpPoints(movedNorm, built.norm, shapeMix);
      s.ghostWorld = lerpPoints(s.ghostWorld!, built.world, shapeMix);
      s.ghostWorld[0] = { x: 0, y: 0, z: 0, visibility: 1 };

      if (dt > 0.001) {
        const speed = dist3(s.ghostAnchor, prevAnchor) / dt;
        s.ghostSpeed = s.ghostSpeed === 0 ? speed : s.ghostSpeed * 0.7 + speed * 0.3;
      }
    }

    const smoothedConfidence =
      s.confidence > 0 ? s.confidence * 0.7 + estimate.confidence * 0.3 : estimate.confidence;
    let activity: HandActivity;
    if (estimate.kind === 'behindBack') activity = 'hinter dem Rücken';
    else if (estimate.kind === 'pocket') activity = 'in der Tasche';
    else if (estimate.kind === 'outside') activity = 'außerhalb des Bildes';
    else activity = s.ghostSpeed > 0.35 ? 'bewegt' : 'ruhig';

    const hand: HandData = {
      landmarks: clonePoints(s.ghostNorm!),
      worldLandmarks: clonePoints(s.ghostWorld!),
      anchor: { ...s.ghostAnchor!, visibility: 1 },
      status: 'estimated',
      confidence: smoothedConfidence,
      activity,
    };

    s.status = 'estimated';
    s.confidence = smoothedConfidence;
    s.activity = activity;
    s.estimateKind = estimate.kind;
    s.lostAt = null;
    s.lastTime = now;
    s.lastOutput = hand;
    s.lastRealSampleAt = null;

    return {
      hand,
      info: { status: 'estimated', confidence: smoothedConfidence, activity },
    };
  }
}
