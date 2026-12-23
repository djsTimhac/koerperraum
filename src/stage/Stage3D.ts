import * as THREE from 'three';
import { HAND_LANDMARK_COUNT, LANDMARK_COUNT, type HandFrame, type HandSide, type PosePoint } from '../types';

/**
 * 3D-Bühne für die Figur.
 *
 * Die Figur besteht aus einfachen, weichen Körperteilen (Zylinder, Kugeln).
 * Jeder Körperteil verbindet zwei Körperschwerpunkte. Dadurch spiegelt die
 * Figur die MediaPipe-Weltpunkte direkt und ohne Knochenberechnung.
 *
 * MediaPipe-Weltpunkte: x nach rechts (im rohen Kamerabild), y nach unten,
 * z negativ = zur Kamera. Das Kamerabild wird wie ein Spiegel gezeigt.
 * Deshalb wird auch die Figur gespiegelt: Wenn Tim rechts den Arm hebt,
 * hebt die Figur den Arm auf der rechten Bildseite.
 *
 * Three.js: x nach rechts, y nach oben, z positiv = zur Kamera.
 * Umrechnung: (x, y, z) → (-x, -y, -z).
 */

const ACCENT = 0x5fe3ff;
const ACCENT_SOFT = 0x2aa6c9;
const GHOST = 0xffd166;
const SLOT_COUNT = 39;

// Zusätzliche berechnete Punkte. 0–32 sind die MediaPipe-Punkte.
const SLOT_SHOULDER_MID = 33;
const SLOT_HIP_MID = 34;
const SLOT_EAR_MID = 35;
const SLOT_NECK_TOP = 36;
const SLOT_HAND_L = 37;
const SLOT_HAND_R = 38;

// Hände: je 21 Punkte (0 = Handgelenk, 1–20 = Finger).
const HAND_POINT_COUNT = HAND_LANDMARK_COUNT;
const HAND_LEFT_START = SLOT_COUNT;
const HAND_RIGHT_START = HAND_LEFT_START + HAND_POINT_COUNT;
const HAND_SLOT_START: Record<HandSide, number> = { left: HAND_LEFT_START, right: HAND_RIGHT_START };
const TOTAL_SLOT_COUNT = HAND_RIGHT_START + HAND_POINT_COUNT;
const HAND_TIPS = new Set([4, 8, 12, 16, 20]);

// Fingerglieder: Punktfolge und Radien pro Glied.
const HAND_CHAINS: ReadonlyArray<{ points: readonly number[]; radii: readonly number[] }> = [
  { points: [1, 2, 3, 4], radii: [0.012, 0.011, 0.0095] }, // Daumen
  { points: [5, 6, 7, 8], radii: [0.011, 0.01, 0.0085] }, // Zeigefinger
  { points: [9, 10, 11, 12], radii: [0.011, 0.01, 0.0085] }, // Mittelfinger
  { points: [13, 14, 15, 16], radii: [0.0105, 0.0095, 0.008] }, // Ringfinger
  { points: [17, 18, 19, 20], radii: [0.0095, 0.0085, 0.0075] }, // kleiner Finger
];
const FOOT_POINTS = [27, 28, 29, 30, 31, 32];
const FOOT_CLEARANCE = 0.04;
const IDLE_AFTER_MS = 650;

const UP = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, 1);

interface SegmentPart {
  mesh: THREE.Mesh;
  realMaterial: THREE.Material;
  from: number;
  to: number;
  radiusX: number;
  radiusZ: number;
  /** Optional: feste Geometrie, z. B. der breitere Brustkorb. */
  torso?: boolean;
  /** Gehört zu einer getrackten Hand und wird nur bei erkannter Hand gezeigt. */
  handSide?: HandSide;
}

interface BlobPart {
  mesh: THREE.Mesh;
  realMaterial: THREE.Material;
  from: number;
  to: number;
  radiusX: number;
  radiusY: number;
  radiusZ: number;
  /** "y" = lokale Y-Achse zeigt entlang der Strecke, "z" = lokale Z-Achse. */
  align: 'y' | 'z';
  center: 'mid' | 'from';
  extend: number;
  /** Gehört zu einer getrackten Hand und wird nur bei erkannter Hand gezeigt. */
  handSide?: HandSide;
  /** Alte Handform aus den Körperpunkten: ausblenden, sobald die Hand getrackt wird. */
  fallbackHand?: HandSide;
}

interface JointPart {
  mesh: THREE.Mesh;
  realMaterial: THREE.Material;
  slot: number;
  radius: number;
  handSide?: HandSide;
}

interface IdlePoint {
  x: number;
  y: number;
  z: number;
}

/** Ruhehaltung in MediaPipe-Richtung (y nach unten, in Metern, ungefähr 1,6 m groß). */
function createIdleWorld(): IdlePoint[] {
  const points: IdlePoint[] = [
    { x: 0, y: -0.72, z: -0.09 }, // 0 Nase
    { x: 0.03, y: -0.75, z: -0.08 }, // 1 linkes Auge innen
    { x: 0.055, y: -0.755, z: -0.075 }, // 2 linkes Auge
    { x: 0.075, y: -0.745, z: -0.06 }, // 3 linkes Auge außen
    { x: -0.03, y: -0.75, z: -0.08 }, // 4 rechtes Auge innen
    { x: -0.055, y: -0.755, z: -0.075 }, // 5 rechtes Auge
    { x: -0.075, y: -0.745, z: -0.06 }, // 6 rechtes Auge außen
    { x: 0.086, y: -0.715, z: -0.005 }, // 7 linkes Ohr
    { x: -0.086, y: -0.715, z: -0.005 }, // 8 rechtes Ohr
    { x: 0.025, y: -0.655, z: -0.085 }, // 9 Mund links
    { x: -0.025, y: -0.655, z: -0.085 }, // 10 Mund rechts
    { x: 0.2, y: -0.48, z: 0 }, // 11 linke Schulter
    { x: -0.2, y: -0.48, z: 0 }, // 12 rechte Schulter
    { x: 0.285, y: -0.25, z: 0.02 }, // 13 linker Ellenbogen
    { x: -0.285, y: -0.25, z: 0.02 }, // 14 rechter Ellenbogen
    { x: 0.315, y: -0.02, z: 0.06 }, // 15 linkes Handgelenk
    { x: -0.315, y: -0.02, z: 0.06 }, // 16 rechtes Handgelenk
    { x: 0.35, y: 0.035, z: 0.06 }, // 17 linker kleiner Finger
    { x: -0.35, y: 0.035, z: 0.06 }, // 18 rechter kleiner Finger
    { x: 0.31, y: 0.025, z: 0.08 }, // 19 linker Zeigefinger
    { x: -0.31, y: 0.025, z: 0.08 }, // 20 rechter Zeigefinger
    { x: 0.285, y: -0.005, z: 0.1 }, // 21 linker Daumen
    { x: -0.285, y: -0.005, z: 0.1 }, // 22 rechter Daumen
    { x: 0.1, y: 0, z: 0 }, // 23 linke Hüfte
    { x: -0.1, y: 0, z: 0 }, // 24 rechte Hüfte
    { x: 0.11, y: 0.43, z: 0.01 }, // 25 linkes Knie
    { x: -0.11, y: 0.43, z: 0.01 }, // 26 rechtes Knie
    { x: 0.11, y: 0.82, z: 0 }, // 27 linkes Fußgelenk
    { x: -0.11, y: 0.82, z: 0 }, // 28 rechtes Fußgelenk
    { x: 0.11, y: 0.86, z: 0.035 }, // 29 linke Ferse
    { x: -0.11, y: 0.86, z: 0.035 }, // 30 rechte Ferse
    { x: 0.11, y: 0.875, z: -0.12 }, // 31 linker Fußspitzenpunkt
    { x: -0.11, y: 0.875, z: -0.12 }, // 32 rechter Fußspitzenpunkt
  ];
  return points;
}

function finitePoints(points: PosePoint[]): boolean {
  if (points.length < LANDMARK_COUNT) return false;
  for (let i = 0; i < LANDMARK_COUNT; i += 1) {
    const p = points[i];
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) return false;
  }
  return true;
}

export class Stage3D {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
  private readonly figure = new THREE.Group();
  private readonly target: THREE.Vector3[] = [];
  private readonly current: THREE.Vector3[] = [];
  private readonly idleRaw: IdlePoint[] = createIdleWorld();
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpCenter = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();

  private readonly segments: SegmentPart[] = [];
  private readonly blobs: BlobPart[] = [];
  private readonly joints: JointPart[] = [];
  private readonly handPresence: Record<HandSide, boolean> = { left: false, right: false };
  private readonly handMode: Record<HandSide, 'real' | 'estimated' | false> = { left: false, right: false };
  private readonly tmpAnchor = new THREE.Vector3();
  private ghostMat!: THREE.MeshStandardMaterial;
  private groundShift = 0;
  private head!: THREE.Mesh;
  private coreGroup!: THREE.Group;
  private ring!: THREE.Mesh;
  private outerRing!: THREE.Mesh;

  private readonly resizeObserver: ResizeObserver;
  private raf = 0;
  private lastFrameTime = 0;
  private lastPoseAt = -Infinity;
  private live = false;
  private reducedMotion = false;
  private disposed = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    for (let i = 0; i < TOTAL_SLOT_COUNT; i += 1) {
      this.target.push(new THREE.Vector3());
      this.current.push(new THREE.Vector3());
    }

    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.buildScene();
    this.buildFigure();

    // Ruhehaltung sofort setzen.
    this.fillTarget(this.idleRaw.map((p) => ({ ...p, visibility: 1 })), null);
    for (let i = 0; i < TOTAL_SLOT_COUNT; i += 1) this.current[i].copy(this.target[i]);
    this.updateFigure();

    this.camera.position.set(0, 1.08, 3.8);
    this.camera.lookAt(0, 0.96, 0);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();

    this.raf = requestAnimationFrame(this.renderFrame);
  }

  // ---------- Aufbau ----------

  private buildScene(): void {
    const hemi = new THREE.HemisphereLight(0xd4e6ff, 0x0a1224, 1.25);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 3.1);
    keyLight.position.set(2.4, 4.2, 3.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 12;
    keyLight.shadow.camera.left = -2.4;
    keyLight.shadow.camera.right = 2.4;
    keyLight.shadow.camera.top = 2.8;
    keyLight.shadow.camera.bottom = -0.6;
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.normalBias = 0.025;
    keyLight.shadow.radius = 3;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(ACCENT, 2.4);
    rimLight.position.set(-2.8, 2.2, -2.4);
    this.scene.add(rimLight);

    const fillLight = new THREE.PointLight(0x78a8ff, 7, 7, 2);
    fillLight.position.set(0.8, 1.6, 2.2);
    this.scene.add(fillLight);

    // Boden: nur Schatten und zwei ruhige Ringe.
    const shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(8, 8),
      new THREE.ShadowMaterial({ opacity: 0.3 }),
    );
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.position.y = 0.001;
    shadowFloor.receiveShadow = true;
    this.scene.add(shadowFloor);

    const ringMaterial = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.18 });
    this.outerRing = new THREE.Mesh(new THREE.RingGeometry(0.92, 0.928, 96), ringMaterial);
    this.outerRing.rotation.x = -Math.PI / 2;
    this.outerRing.position.y = 0.008;
    this.scene.add(this.outerRing);

    const glowRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.68, 0.007, 8, 120),
      new THREE.MeshStandardMaterial({
        color: ACCENT,
        emissive: ACCENT,
        emissiveIntensity: 1.7,
        roughness: 0.3,
        metalness: 0.1,
        transparent: true,
        opacity: 0.85,
      }),
    );
    glowRing.rotation.x = Math.PI / 2;
    glowRing.position.y = 0.012;
    this.scene.add(glowRing);
    this.ring = glowRing;

    this.scene.add(this.figure);
  }

  private buildFigure(): void {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe9eefb, roughness: 0.36, metalness: 0.16 });
    const torsoMat = new THREE.MeshStandardMaterial({ color: 0x8faee2, roughness: 0.3, metalness: 0.28 });
    const accentMat = new THREE.MeshStandardMaterial({
      color: ACCENT,
      emissive: ACCENT,
      emissiveIntensity: 1.25,
      roughness: 0.24,
      metalness: 0.15,
    });
    const softAccentMat = new THREE.MeshStandardMaterial({
      color: ACCENT_SOFT,
      emissive: ACCENT_SOFT,
      emissiveIntensity: 0.6,
      roughness: 0.3,
      metalness: 0.2,
    });

    // Geisterhand: gedämpft, halbtransparent und bernsteinfarben. Sie schreibt keine Tiefe.
    this.ghostMat = new THREE.MeshStandardMaterial({
      color: GHOST,
      emissive: GHOST,
      emissiveIntensity: 0.5,
      roughness: 0.42,
      metalness: 0.05,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });

    const unitCylinder = new THREE.CylinderGeometry(1, 1, 1, 16, 1, false);
    const torsoGeometry = new THREE.CylinderGeometry(1, 0.78, 1, 24, 4, false);
    const unitSphere = new THREE.SphereGeometry(1, 20, 14);
    const coarseSphere = new THREE.SphereGeometry(1, 16, 12);

    const addSegment = (
      from: number,
      to: number,
      radiusX: number,
      radiusZ: number,
      material: THREE.Material,
      torso = false,
      handSide?: HandSide,
    ): void => {
      const mesh = new THREE.Mesh(torso ? torsoGeometry : unitCylinder, material);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      this.figure.add(mesh);
      this.segments.push({ mesh, realMaterial: material, from, to, radiusX, radiusZ, torso, handSide });
    };

    const addBlob = (
      from: number,
      to: number,
      radiusX: number,
      radiusY: number,
      radiusZ: number,
      material: THREE.Material,
      align: 'y' | 'z',
      center: 'mid' | 'from',
      extend: number,
      handSide?: HandSide,
      fallbackHand?: HandSide,
    ): void => {
      const mesh = new THREE.Mesh(coarseSphere, material);
      mesh.castShadow = true;
      this.figure.add(mesh);
      this.blobs.push({ mesh, realMaterial: material, from, to, radiusX, radiusY, radiusZ, align, center, extend, handSide, fallbackHand });
    };

    const addJoint = (slot: number, radius: number, material: THREE.Material, handSide?: HandSide): void => {
      const mesh = new THREE.Mesh(coarseSphere, material);
      mesh.castShadow = true;
      mesh.scale.setScalar(radius);
      this.figure.add(mesh);
      this.joints.push({ mesh, realMaterial: material, slot, radius, handSide });
    };

    // Rumpf: Brustkorb, Schulterlinie, Becken.
    addSegment(SLOT_HIP_MID, SLOT_SHOULDER_MID, 0.235, 0.155, torsoMat, true);
    addSegment(11, 12, 0.074, 0.074, torsoMat);
    addBlob(SLOT_HIP_MID, SLOT_HIP_MID, 0.2, 0.132, 0.148, torsoMat, 'y', 'from', 0);
    // Hals
    addSegment(SLOT_NECK_TOP, SLOT_EAR_MID, 0.05, 0.05, bodyMat);

    // Arme
    addSegment(11, 13, 0.06, 0.06, bodyMat);
    addSegment(13, 15, 0.048, 0.048, bodyMat);
    addSegment(12, 14, 0.06, 0.06, bodyMat);
    addSegment(14, 16, 0.048, 0.048, bodyMat);

    // Hände ohne Handtracking: weiche, leicht verlängerte Form vom Handgelenk zum Zeigefinger.
    // Sobald die Hand erkannt ist, werden diese Formen ausgeblendet.
    addBlob(15, SLOT_HAND_L, 0.037, 0.03, 0.037, bodyMat, 'y', 'mid', 0, undefined, 'left');
    addBlob(16, SLOT_HAND_R, 0.037, 0.03, 0.037, bodyMat, 'y', 'mid', 0, undefined, 'right');

    // Beine
    addSegment(23, 25, 0.092, 0.092, bodyMat);
    addSegment(25, 27, 0.064, 0.064, bodyMat);
    addSegment(24, 26, 0.092, 0.092, bodyMat);
    addSegment(26, 28, 0.064, 0.064, bodyMat);

    // Füße: flache Ellipsoide von der Ferse bis zu den Zehen.
    addBlob(29, 31, 0.056, 0.039, 0.06, bodyMat, 'z', 'mid', 0.05);
    addBlob(30, 32, 0.056, 0.039, 0.06, bodyMat, 'z', 'mid', 0.05);

    // Gelenke
    addJoint(11, 0.083, bodyMat);
    addJoint(12, 0.083, bodyMat);
    addJoint(13, 0.057, bodyMat);
    addJoint(14, 0.057, bodyMat);
    addJoint(15, 0.049, accentMat);
    addJoint(16, 0.049, accentMat);
    addJoint(23, 0.098, torsoMat);
    addJoint(24, 0.098, torsoMat);
    addJoint(25, 0.075, bodyMat);
    addJoint(26, 0.075, bodyMat);
    addJoint(27, 0.054, accentMat);
    addJoint(28, 0.054, accentMat);

    // Echte Hände: Handfläche, Fingerglieder und Gelenke aus je 21 Punkten.
    // Die Finger folgen direkt den Hand-Weltpunkten. Dadurch werden Spreizen,
    // Faust, Greifen und Drehen der Hand sichtbar.
    for (const side of ['left', 'right'] as const) {
      const start = HAND_SLOT_START[side];
      // Handfläche als weiche Form vom Handgelenk zum Mittelfingeransatz.
      addBlob(start, start + 9, 0.034, 0.03, 0.019, bodyMat, 'y', 'mid', 0.006, side);
      // Verbindungen vom Handgelenk zu den Fingeransätzen zeigen die Spreizung.
      for (const mcp of [1, 5, 9, 13, 17]) {
        addSegment(start, start + mcp, 0.011, 0.01, bodyMat, false, side);
      }
      for (const chain of HAND_CHAINS) {
        for (let i = 0; i < chain.points.length - 1; i += 1) {
          addSegment(
            start + chain.points[i],
            start + chain.points[i + 1],
            chain.radii[i],
            chain.radii[i] * 0.92,
            bodyMat,
            false,
            side,
          );
        }
      }
      for (let i = 0; i < HAND_POINT_COUNT; i += 1) {
        const highlight = i === 0 || HAND_TIPS.has(i);
        addJoint(start + i, i === 0 ? 0.026 : HAND_TIPS.has(i) ? 0.011 : 0.012, highlight ? accentMat : bodyMat, side);
      }
    }

    // Kopf: Ellipsoid, das zum Gesicht (Nase) schaut.
    this.head = new THREE.Mesh(unitSphere, bodyMat);
    this.head.castShadow = true;
    this.head.scale.set(0.103, 0.127, 0.114);
    this.figure.add(this.head);

    // Leuchtender Kern auf der Brust.
    this.coreGroup = new THREE.Group();
    const core = new THREE.Mesh(unitSphere, accentMat);
    core.scale.setScalar(0.028);
    const coreRing = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.0075, 8, 36), softAccentMat);
    coreRing.position.z = 0.004;
    this.coreGroup.add(core, coreRing);
    this.figure.add(this.coreGroup);
  }

  // ---------- Öffentliche Steuerung ----------

  /** Live-Modus: Nach kurzer Zeit ohne erkannte Person kehrt die Figur in die Ruhehaltung zurück. */
  setLive(enabled: boolean): void {
    this.live = enabled;
    this.lastPoseAt = enabled ? performance.now() : -Infinity;
  }

  /**
   * Neue Weltpunkte von MediaPipe oder aus einer Aufnahme, optional mit Händen.
   * Die Hand-Weltpunkte sind relativ zum Handgelenk und werden am Handgelenk
   * der Körperpunkte angehängt. So bleiben Arme und Hände verbunden.
   */
  setWorldLandmarks(world: PosePoint[], timeMs = performance.now(), hands: HandFrame | null = null): void {
    if (!finitePoints(world)) return;
    this.fillTarget(world, hands);
    this.lastPoseAt = timeMs;
  }

  /**
   * Nur die Hände aktualisieren. Der Körper bleibt an seiner letzten Stelle.
   * Das hilft, wenn Hände erkannt werden, der Körper aber gerade nicht.
   */
  setHands(hands: HandFrame | null, timeMs = performance.now()): void {
    this.fillHandTargets(hands);
    if (hands && (hands.left !== null || hands.right !== null)) {
      this.lastPoseAt = timeMs;
    }
  }

  /** Sofort die ruhige Standardhaltung zeigen. */
  showIdle(): void {
    this.live = false;
    this.lastPoseAt = -Infinity;
    this.fillTarget(this.idleRaw.map((p) => ({ ...p, visibility: 1 })), null);
    for (let i = 0; i < TOTAL_SLOT_COUNT; i += 1) this.current[i].copy(this.target[i]);
    this.updateFigure();
  }

  /** Kleine Positionshilfe für Tests: zeigt, wo Figur-Punkte im 3D-Raum stehen. */
  getDebugPositions(): Record<string, unknown> {
    const point = (slot: number): number[] => this.current[slot].toArray();
    return {
      leftWrist: point(15),
      rightWrist: point(16),
      leftIndexTip: point(HAND_LEFT_START + 8),
      rightIndexTip: point(HAND_RIGHT_START + 8),
      leftFingers: this.handPresence.left,
      rightFingers: this.handPresence.right,
      handModes: { left: this.handMode.left, right: this.handMode.right },
      leftHandWristSlot: point(HAND_LEFT_START),
      rightHandWristSlot: point(HAND_RIGHT_START),
    };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(material)) material.forEach((entry) => entry.dispose());
      else material?.dispose();
    });
    this.renderer.dispose();
  }

  // ---------- Koordinaten ----------

  private fillTarget(points: IdlePoint[], hands: HandFrame | null): void {
    const t = this.target;

    // 1. Umrechnen in Three.js-Richtung. x, y und z werden gespiegelt,
    // damit die Figur wie im Spiegel zur gespiegelten Kameraansicht läuft.
    for (let i = 0; i < LANDMARK_COUNT; i += 1) {
      const p = points[i];
      t[i].set(-p.x, -p.y, -p.z);
    }

    // 2. Füße auf den Boden setzen. Der tiefste Fußpunkt bestimmt die Höhe.
    let lowest = Infinity;
    for (const index of FOOT_POINTS) lowest = Math.min(lowest, t[index].y);
    const shift = -lowest + FOOT_CLEARANCE;
    this.groundShift = shift;
    for (let i = 0; i < LANDMARK_COUNT; i += 1) t[i].y += shift;

    // 3. Hilfspunkte berechnen.
    const shoulderMid = t[SLOT_SHOULDER_MID].copy(t[11]).add(t[12]).multiplyScalar(0.5);
    t[SLOT_HIP_MID].copy(t[23]).add(t[24]).multiplyScalar(0.5);
    const earMid = t[SLOT_EAR_MID].copy(t[7]).add(t[8]).multiplyScalar(0.5);

    // Halsansatz: etwas über der Schulterlinie in Richtung Kopf.
    this.tmpDir.copy(earMid).sub(shoulderMid);
    if (this.tmpDir.lengthSq() < 1e-6) this.tmpDir.set(0, 0.3, 0);
    this.tmpDir.normalize();
    t[SLOT_NECK_TOP].copy(shoulderMid).addScaledVector(this.tmpDir, 0.025);

    // Handspitzen: vom Handgelenk durch den Zeigefinger hindurch, ein Stück verlängert.
    this.computeHandTip(15, 19, SLOT_HAND_L, t);
    this.computeHandTip(16, 20, SLOT_HAND_R, t);

    // 4. Echte Hände anhängen.
    this.fillHandTargets(hands);
  }

  /**
   * Setzt die 21 Punkte beider Hände in den Zielpuffer.
   * Echte und geschätzte Hände hängen am Anker (Handgelenk in Weltkoordinaten).
   * Fehlt der Anker, hängt die Hand am Handgelenk der Pose (Platz 15 links, 16 rechts).
   */
  private fillHandTargets(hands: HandFrame | null): void {
    const sides: HandSide[] = ['left', 'right'];

    for (const side of sides) {
      const hand = hands?.[side] ?? null;
      const start = HAND_SLOT_START[side];
      const poseAnchor = this.target[side === 'left' ? 15 : 16];
      const anchor = this.tmpAnchor.copy(poseAnchor);
      const wasPresent = this.handMode[side] !== false;

      if (hand && hand.anchor && Number.isFinite(hand.anchor.x) && Number.isFinite(hand.anchor.y) && Number.isFinite(hand.anchor.z)) {
        // Gleiche Umrechnung wie beim Körper: (-x, -y, -z), dazu die Bodenhöhe auf y.
        anchor.set(-hand.anchor.x, -hand.anchor.y + this.groundShift, -hand.anchor.z);
      }

      if (!hand || hand.worldLandmarks.length < HAND_POINT_COUNT) {
        this.handPresence[side] = false;
        this.handMode[side] = false;
        for (let i = 0; i < HAND_POINT_COUNT; i += 1) this.target[start + i].copy(poseAnchor);
        continue;
      }

      this.handPresence[side] = true;
      this.handMode[side] = hand.status === 'estimated' ? 'estimated' : 'real';
      for (let i = 0; i < HAND_POINT_COUNT; i += 1) {
        const w = hand.worldLandmarks[i];
        // Gleiche Spiegelung wie der Körper: (-x, -y, -z), dazu der Handanker.
        this.target[start + i].set(anchor.x - w.x, anchor.y - w.y, anchor.z - w.z);
      }

      if (!wasPresent) {
        // Neue Hand sofort an die richtige Stelle setzen, nicht aus der Mitte einfliegen.
        for (let i = 0; i < HAND_POINT_COUNT; i += 1) {
          this.current[start + i].copy(this.target[start + i]);
        }
      }
    }
  }

  private computeHandTip(wrist: number, indexFinger: number, targetSlot: number, t: THREE.Vector3[]): void {
    this.tmpDir.copy(t[indexFinger]).sub(t[wrist]);
    const length = this.tmpDir.length();
    if (length < 0.015) {
      this.tmpDir.set(0, -1, 0);
    } else {
      this.tmpDir.multiplyScalar(1 / length);
    }
    // Etwas länger als bis zum Fingergrundgelenk, damit die Hand nicht zu kurz wirkt.
    t[targetSlot].copy(t[wrist]).addScaledVector(this.tmpDir, Math.max(length, 0.06) + 0.06);
  }

  // ---------- Animation ----------

  private renderFrame = (time: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.renderFrame);

    const dt = this.lastFrameTime === 0 ? 0.016 : Math.min(0.05, Math.max(0.001, (time - this.lastFrameTime) / 1000));
    this.lastFrameTime = time;

    if (this.live && time - this.lastPoseAt > IDLE_AFTER_MS) {
      // Person ist aus dem Bild: langsam in die ruhige Haltung zurück.
      this.fillTarget(this.idleRaw.map((p) => ({ ...p, visibility: 1 })), null);
      this.lastPoseAt = time;
    }

    // Nur eine kurze Beruhigung zwischen den Bildern. Die Hauptglättung macht
    // der One-Euro-Filter; so folgt die Figur schnellen Bewegungen direkter.
    const factor = 1 - Math.exp(-dt * 30);
    for (let i = 0; i < TOTAL_SLOT_COUNT; i += 1) {
      this.current[i].lerp(this.target[i], factor);
    }
    this.updateFigure();

    if (!this.reducedMotion) {
      this.ring.rotation.z += dt * 0.06;
      this.outerRing.rotation.z -= dt * 0.025;
    }

    this.renderer.render(this.scene, this.camera);
  };

  private updateFigure(): void {
    const p = this.current;

    for (const part of this.segments) {
      const mode = part.handSide ? this.handMode[part.handSide] : 'real';
      if (part.handSide && mode === false) {
        part.mesh.visible = false;
        continue;
      }
      part.mesh.material = mode === 'estimated' ? this.ghostMat : part.realMaterial;
      this.orientSegment(part.mesh, p[part.from], p[part.to], part.radiusX, part.radiusZ, part.torso === true);
    }

    for (const part of this.blobs) {
      const mode = part.handSide ? this.handMode[part.handSide] : 'real';
      const handActive = !part.handSide || mode !== false;
      const fallbackHidden = part.fallbackHand !== undefined && this.handPresence[part.fallbackHand];
      if (!handActive || fallbackHidden) {
        part.mesh.visible = false;
        continue;
      }
      if (part.handSide) part.mesh.material = mode === 'estimated' ? this.ghostMat : part.realMaterial;
      this.orientBlob(part, p);
    }

    for (const part of this.joints) {
      const mode = part.handSide ? this.handMode[part.handSide] : 'real';
      if (part.handSide && mode === false) {
        part.mesh.visible = false;
        continue;
      }
      if (part.handSide) part.mesh.material = mode === 'estimated' ? this.ghostMat : part.realMaterial;
      part.mesh.visible = true;
      part.mesh.position.copy(p[part.slot]);
    }

    // Kopf: Mitte etwas über den Ohren, Blick zur Nase.
    const earMid = p[SLOT_EAR_MID];
    const shoulderMid = p[SLOT_SHOULDER_MID];
    this.tmpDir.copy(earMid).sub(shoulderMid);
    if (this.tmpDir.lengthSq() < 1e-6) this.tmpDir.set(0, 1, 0);
    this.tmpDir.normalize();
    this.head.position.copy(earMid).addScaledVector(this.tmpDir, 0.068);
    this.head.quaternion.identity();
    this.head.lookAt(p[0]);

    // Brustkern: auf der Vorderseite des Rumpfes. Die Blickrichtung kommt aus der
    // Schulterlinie und der Wirbelsäule, damit der Kopf sich frei drehen kann.
    // tmpDir = von rechter zu linker Schulter (gespiegelt), tmpA = Becken zu Schultern.
    // Deshalb tmpA × tmpDir, damit der Kern trotz Spiegeln nach vorne zeigt.
    this.tmpDir.copy(p[11]).sub(p[12]);
    this.tmpA.copy(p[SLOT_SHOULDER_MID]).sub(p[SLOT_HIP_MID]);
    this.tmpForward.crossVectors(this.tmpA, this.tmpDir);
    if (this.tmpForward.lengthSq() < 1e-4) this.tmpForward.copy(FORWARD);
    else this.tmpForward.normalize();

    this.tmpCenter.copy(p[SLOT_HIP_MID]).lerp(p[SLOT_SHOULDER_MID], 0.64);
    this.tmpCenter.addScaledVector(this.tmpForward, 0.16);
    this.coreGroup.position.copy(this.tmpCenter);
    this.coreGroup.quaternion.setFromUnitVectors(FORWARD, this.tmpForward);
  }

  private orientSegment(
    mesh: THREE.Mesh,
    from: THREE.Vector3,
    to: THREE.Vector3,
    radiusX: number,
    radiusZ: number,
    _torso: boolean,
  ): void {
    this.tmpA.copy(to).sub(from);
    const length = this.tmpA.length();
    if (length < 1e-5) {
      mesh.visible = false;
      return;
    }
    mesh.visible = true;
    this.tmpA.multiplyScalar(1 / length);
    this.quaternion.setFromUnitVectors(UP, this.tmpA);
    mesh.quaternion.copy(this.quaternion);
    mesh.position.copy(from).add(to).multiplyScalar(0.5);
    mesh.scale.set(radiusX, length, radiusZ);
    // Bei der Rumpfgeometrie ist der obere Radius 1 und der untere 0.78.
    // "from" ist die Hüfte, "to" die Schulter. Die Orientierung zeigt von unten nach oben.
  }

  private orientBlob(part: BlobPart, p: THREE.Vector3[]): void {
    const from = p[part.from];
    const to = p[part.to];

    // Einzelne Kugel (z. B. Becken): beide Punkte sind gleich.
    if (part.from === part.to) {
      part.mesh.visible = true;
      part.mesh.position.copy(from);
      part.mesh.quaternion.identity();
      part.mesh.scale.set(part.radiusX, part.radiusY, part.radiusZ);
      return;
    }

    this.tmpA.copy(to).sub(from);
    const length = this.tmpA.length();
    if (length < 1e-5) {
      part.mesh.visible = false;
      return;
    }
    part.mesh.visible = true;
    this.tmpA.multiplyScalar(1 / length);

    if (part.align === 'y') {
      this.quaternion.setFromUnitVectors(UP, this.tmpA);
      part.mesh.position.copy(from).add(to).multiplyScalar(0.5);
      part.mesh.scale.set(part.radiusX, length * 0.5 + part.extend, part.radiusZ);
    } else {
      this.quaternion.setFromUnitVectors(FORWARD, this.tmpA);
      part.mesh.position.copy(from).add(to).multiplyScalar(0.5);
      part.mesh.scale.set(part.radiusX, part.radiusY, length * 0.5 + part.extend);
    }
    part.mesh.quaternion.copy(this.quaternion);
  }

  // ---------- Größe ----------

  private resize(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width === 0 || height === 0) return;

    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(pixelRatio);
    this.renderer.setSize(width, height, false);

    const aspect = width / height;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    // Die Figur soll immer ganz ins Bild passen: etwa 2,05 m hoch und breit.
    const halfFov = THREE.MathUtils.degToRad(this.camera.fov * 0.5);
    const distanceForHeight = (2.05 * 0.5) / Math.tan(halfFov);
    const distanceForWidth = (2.05 * 0.5) / (Math.tan(halfFov) * Math.max(aspect, 0.35));
    const distance = Math.max(distanceForHeight, distanceForWidth) + 0.28;

    // Leichte Aufsicht für eine wertige, ruhige Darstellung.
    this.camera.position.set(0, 1.22 + distance * 0.045, distance);
    this.camera.lookAt(0, 0.94, 0);
  }
}
