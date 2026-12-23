import { HAND_LANDMARK_COUNT, LANDMARK_COUNT, type HandFrame, type PosePoint } from '../types';

export type BoneGroup = 'torso' | 'arm' | 'leg' | 'face';

export interface Bone {
  a: number;
  b: number;
  group: BoneGroup;
}

/** Die Knochen des MediaPipe-Skeletts. Alle 33 Punkte kommen im Overlay vor. */
export const SKELETON_BONES: Bone[] = [
  // Kopf
  { a: 0, b: 1, group: 'face' },
  { a: 1, b: 2, group: 'face' },
  { a: 2, b: 3, group: 'face' },
  { a: 3, b: 7, group: 'face' },
  { a: 0, b: 4, group: 'face' },
  { a: 4, b: 5, group: 'face' },
  { a: 5, b: 6, group: 'face' },
  { a: 6, b: 8, group: 'face' },
  { a: 9, b: 10, group: 'face' },
  // Rumpf
  { a: 11, b: 12, group: 'torso' },
  { a: 11, b: 23, group: 'torso' },
  { a: 12, b: 24, group: 'torso' },
  { a: 23, b: 24, group: 'torso' },
  // Arme und Hände
  { a: 11, b: 13, group: 'arm' },
  { a: 13, b: 15, group: 'arm' },
  { a: 15, b: 17, group: 'arm' },
  { a: 15, b: 19, group: 'arm' },
  { a: 15, b: 21, group: 'arm' },
  { a: 17, b: 19, group: 'arm' },
  { a: 12, b: 14, group: 'arm' },
  { a: 14, b: 16, group: 'arm' },
  { a: 16, b: 18, group: 'arm' },
  { a: 16, b: 20, group: 'arm' },
  { a: 16, b: 22, group: 'arm' },
  { a: 18, b: 20, group: 'arm' },
  // Beine und Füße
  { a: 23, b: 25, group: 'leg' },
  { a: 25, b: 27, group: 'leg' },
  { a: 27, b: 29, group: 'leg' },
  { a: 27, b: 31, group: 'leg' },
  { a: 29, b: 31, group: 'leg' },
  { a: 24, b: 26, group: 'leg' },
  { a: 26, b: 28, group: 'leg' },
  { a: 28, b: 30, group: 'leg' },
  { a: 28, b: 32, group: 'leg' },
  { a: 30, b: 32, group: 'leg' },
];

/** Knochen einer Hand (0 = Handgelenk, 1–4 Daumen, 5–8 Zeige-, 9–12 Mittel-, 13–16 Ring-, 17–20 kleiner Finger). */
export const HAND_BONES: ReadonlyArray<readonly [number, number]> = [
  // Handfläche
  [0, 5],
  [5, 9],
  [9, 13],
  [13, 17],
  [0, 17],
  // Daumen
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  // Zeigefinger
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  // Mittelfinger
  [0, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  // Ringfinger
  [0, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  // Kleiner Finger
  [17, 18],
  [18, 19],
  [19, 20],
];

const HAND_TIPS = new Set([4, 8, 12, 16, 20]);

/** Große Gelenke bekommen einen kräftigen Akzentpunkt. */
const ACCENT_POINTS = new Set([11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]);
const MEDIUM_POINTS = new Set([17, 18, 19, 20, 21, 22, 29, 30, 31, 32, 7, 8]);

const COLOR = {
  accent: '#6BE7FF',
  accentSoft: 'rgba(107, 231, 255, 0.28)',
  hand: '#8FF0C4',
  ghost: '#FFD166',
  light: '#F5F4EE',
  dark: 'rgba(4, 9, 19, 0.72)',
};

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

/**
 * Zeichnet das Skelett passend zum Kamerabild.
 * Das Video wird per CSS gespiegelt (Selbstansicht). Deshalb wird x hier
 * ebenfalls gespiegelt. Das gilt genauso für die Hände.
 *
 * @param fit "cover" schneidet das Video am Rand ab, "contain" zeigt es ganz.
 * Die Rechnung muss genau zu object-fit in styles.css passen.
 * @param hands Geglättete Hände (21 Bildpunkte pro Hand), unabhängig vom Körper.
 */
export function drawSkeleton(
  canvas: HTMLCanvasElement,
  landmarks: PosePoint[] | null,
  videoWidth: number,
  videoHeight: number,
  fit: 'cover' | 'contain' = 'cover',
  hands: HandFrame | null = null,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width === 0 || height === 0) return;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const hasPose = landmarks !== null && landmarks.length >= LANDMARK_COUNT;
  const hasHands =
    hands !== null &&
    ((hands.left !== null && hands.left.landmarks.length >= HAND_LANDMARK_COUNT) ||
      (hands.right !== null && hands.right.landmarks.length >= HAND_LANDMARK_COUNT));
  if ((!hasPose && !hasHands) || videoWidth <= 0 || videoHeight <= 0) return;

  const dpr = canvas.width / width;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const scale =
    fit === 'contain'
      ? Math.min(width / videoWidth, height / videoHeight)
      : Math.max(width / videoWidth, height / videoHeight);
  const drawWidth = videoWidth * scale;
  const drawHeight = videoHeight * scale;
  const offsetX = (width - drawWidth) / 2;
  const offsetY = (height - drawHeight) / 2;

  const mapPoint = (point: PosePoint) => ({
    x: offsetX + (1 - point.x) * drawWidth,
    y: offsetY + point.y * drawHeight,
    visibility: clamp01(point.visibility),
  });

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (hasPose && landmarks) {
    const points = landmarks.map(mapPoint);

    // Zuerst die dünnen Gesichtslinien, dann der Rumpf, dann Arme und Beine.
    for (const group of ['face', 'torso', 'arm', 'leg'] as const) {
      const bones = SKELETON_BONES.filter((bone) => bone.group === group);
      for (const bone of bones) {
        const a = points[bone.a];
        const b = points[bone.b];
        const visibility = (a.visibility + b.visibility) * 0.5;
        const alpha = 0.35 + visibility * 0.65;

        if (group === 'face') {
          ctx.globalAlpha = alpha * 0.9;
          ctx.strokeStyle = COLOR.dark;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          ctx.strokeStyle = COLOR.light;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          continue;
        }

        if (group === 'arm' || group === 'leg') {
          // Weicher Schein unter der Linie. Er kostet wenig und hebt das Skelett vom Bild ab.
          ctx.globalAlpha = alpha * 0.34;
          ctx.strokeStyle = COLOR.accent;
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }

        // Dunkle Kante für guten Kontrast auf hellen und dunklen Bildern.
        ctx.globalAlpha = alpha * 0.65;
        ctx.strokeStyle = COLOR.dark;
        ctx.lineWidth = group === 'torso' ? 7.5 : 6.5;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        ctx.globalAlpha = alpha;
        ctx.strokeStyle = group === 'torso' ? COLOR.light : COLOR.accent;
        ctx.lineWidth = group === 'torso' ? 4 : 3.2;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }

    // Alle 33 Punkte. Auch unsichere Punkte bleiben sichtbar, nur etwas blasser.
    for (let i = 0; i < points.length; i += 1) {
      const point = points[i];
      const alpha = 0.35 + point.visibility * 0.65;
      const radius = ACCENT_POINTS.has(i) ? 4.6 : MEDIUM_POINTS.has(i) ? 3.2 : 2.5;

      ctx.globalAlpha = alpha * 0.85;
      ctx.fillStyle = COLOR.dark;
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius + 1.9, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = alpha;
      ctx.fillStyle = ACCENT_POINTS.has(i) ? COLOR.accent : COLOR.light;
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Hände: echte Hände in Mint (durchgezogen), geschätzte Hände in bernsteinfarben (gestrichelt).
  if (hasHands && hands) {
    for (const hand of [hands.left, hands.right]) {
      if (!hand || hand.landmarks.length < HAND_LANDMARK_COUNT) continue;
      const handPoints = hand.landmarks.slice(0, HAND_LANDMARK_COUNT).map(mapPoint);
      const estimated = hand.status === 'estimated';

      const strokeHand = (): void => {
        ctx.beginPath();
        for (const [a, b] of HAND_BONES) {
          const from = handPoints[a];
          const to = handPoints[b];
          if (!from || !to) continue;
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(to.x, to.y);
        }
        ctx.stroke();
      };

      if (estimated) {
        // Blasse, gestrichelte Linien: klar getrennt von einer echt erkannten Hand.
        ctx.setLineDash([7, 6]);
        ctx.globalAlpha = 0.55;
        ctx.strokeStyle = COLOR.dark;
        ctx.lineWidth = 4;
        strokeHand();

        ctx.globalAlpha = 0.92;
        ctx.strokeStyle = COLOR.ghost;
        ctx.lineWidth = 2.2;
        strokeHand();
        ctx.setLineDash([]);

        for (let i = 0; i < handPoints.length; i += 1) {
          const point = handPoints[i];
          const isWrist = i === 0;
          const isTip = HAND_TIPS.has(i);
          const radius = isWrist ? 4.2 : isTip ? 3 : 2;

          ctx.globalAlpha = 0.9;
          ctx.fillStyle = COLOR.dark;
          ctx.beginPath();
          ctx.arc(point.x, point.y, radius + 1.3, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = 0.95;
          ctx.strokeStyle = COLOR.ghost;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
          ctx.stroke();
          if (isWrist) {
            ctx.fillStyle = COLOR.ghost;
            ctx.beginPath();
            ctx.arc(point.x, point.y, 1.8, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Kleine Vertrauensanzeige direkt an der geschätzten Hand.
        const percent = Math.round(clamp01(hand.confidence) * 100);
        const label = `Geschätzt · ${percent} %`;
        ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const textWidth = ctx.measureText(label).width;
        const anchor = handPoints[0];
        const boxX = Math.min(Math.max(anchor.x - textWidth / 2 - 6, 4), Math.max(4, width - textWidth - 16));
        const boxY = anchor.y + 12 > height - 22 ? anchor.y - 34 : anchor.y + 12;
        ctx.globalAlpha = 0.86;
        ctx.fillStyle = 'rgba(28, 22, 8, 0.82)';
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, textWidth + 12, 20, 6);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = COLOR.ghost;
        ctx.textBaseline = 'middle';
        ctx.fillText(label, boxX + 6, boxY + 10.5);
        continue;
      }

      // Echte Hand: weicher Schein, dunkle Kante, helle Linie.
      ctx.globalAlpha = 0.26;
      ctx.strokeStyle = COLOR.hand;
      ctx.lineWidth = 8;
      strokeHand();

      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = COLOR.dark;
      ctx.lineWidth = 4.6;
      strokeHand();

      ctx.globalAlpha = 1;
      ctx.strokeStyle = COLOR.hand;
      ctx.lineWidth = 2.4;
      strokeHand();

      for (let i = 0; i < handPoints.length; i += 1) {
        const point = handPoints[i];
        const isWrist = i === 0;
        const isTip = HAND_TIPS.has(i);
        const radius = isWrist ? 4.4 : isTip ? 3.2 : 2.2;

        ctx.globalAlpha = 0.85;
        ctx.fillStyle = COLOR.dark;
        ctx.beginPath();
        ctx.arc(point.x, point.y, radius + 1.7, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = 1;
        ctx.fillStyle = isTip || isWrist ? COLOR.hand : COLOR.light;
        ctx.beginPath();
        ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.globalAlpha = 1;
}
