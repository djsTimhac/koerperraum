import '@fontsource-variable/space-grotesk/index.css';
import '@fontsource-variable/figtree/index.css';
import './styles.css';

import {
  configsFromSettings,
  DEFAULT_FILTER_SETTINGS,
} from './tracking/oneEuroFilter';
import { drawSkeleton } from './tracking/skeleton';
import {
  createPoseTracker,
  DEFAULT_MODEL,
  MODEL_OPTIONS,
  type ModelKey,
  type PoseTracker,
  type RawPose,
} from './tracking/poseTracker';
import { Stage3D } from './stage/Stage3D';
import {
  downloadRecording,
  finalizeRecording,
  formatSeconds,
  isRecording as isValidRecording,
  loadRecordingFromStorage,
  packFrame,
  packHandFrame,
  sampleRecording,
  sampleRecordingHands,
  saveRecordingToStorage,
} from './recording';
import {
  HAND_INTERVAL_MS,
  applyFilterSettings,
  cameraBtn,
  cameraEmpty,
  cameraStage,
  classifyCameraError,
  clearNotice,
  countHands,
  durationField,
  emptyLoadingSub,
  emptyLoadingText,
  estimateToggle,
  figureCanvas,
  figureFallback,
  fileInput,
  filterResetBtn,
  handActivityText,
  handConfidenceText,
  handEstimator,
  handRows,
  handStateKey,
  handStateText,
  handStatus,
  hasAnyHand,
  loadBtn,
  modelSelect,
  onFilterInput,
  overlay,
  playBtn,
  playbackBar,
  playbackCaption,
  playbackFill,
  playbackTime,
  recBadge,
  recRemaining,
  recordBtn,
  registerFrame,
  resetCameraEmpty,
  resetHandState,
  resetPerformanceUi,
  responseRange,
  saveBtn,
  showCameraError,
  showCameraLoading,
  showNotice,
  smoother,
  smoothingRange,
  state as S,
  syncControls,
  syncEstimator,
  updateEngineUi,
  updateHands,
  updateIdleHint,
  updatePerfUi,
  updateTrackingUi,
  trackingChip,
  trackingChipText,
  video,
  type CameraErrorKind,
} from './appCore';
import { LANDMARK_COUNT, type PosePoint } from './types';

// ---------- 3D-Bühne ----------

let stage3d: Stage3D | null = null;
try {
  stage3d = new Stage3D(figureCanvas);
} catch (error) {
  console.warn('[Körperraum] Die 3D-Ansicht ist nicht verfügbar:', error);
  figureCanvas.hidden = true;
  figureFallback.hidden = false;
}


// Notausgang für Geräte, deren Grafik-Chip MediaPipe nicht mag: ?delegate=CPU
const forceCpuDelegate = new URLSearchParams(window.location.search).get('delegate')?.toLowerCase() === 'cpu';

const playbackSample: PosePoint[] = Array.from({ length: LANDMARK_COUNT }, () => ({
  x: 0,
  y: 0,
  z: 0,
  visibility: 1,
}));

// ---------- Modell laden ----------

async function switchModel(key: ModelKey): Promise<void> {
  const seq = ++S.loadSeq;
  const requestedLabel = MODEL_OPTIONS.find((option) => option.key === key)?.label ?? key;

  S.modelLoading = true;
  S.modelKey = key;
  syncControls();
  updateTrackingUi();
  updateIdleHint();

  const load = (async () => {
    try {
      const next = await createPoseTracker(key, forceCpuDelegate);
      if (seq !== S.loadSeq) {
        // Ein neuerer Wunsch hat diesen Ladevorgang überholt.
        next.close();
        return;
      }
      const old = S.tracker;
      S.tracker = next;
      updateEngineUi();
      resetHandState();
      old?.close();
      if (!next.hasHandTracker) {
        showNotice('Das Handmodell konnte nicht geladen werden. Das Körper-Tracking läuft weiter.', 'info');
      }
    } catch (error) {
      if (seq !== S.loadSeq) return;
      if (S.tracker) {
        // Das bisherige Modell bleibt benutzbar.
        S.modelKey = S.tracker.info.model;
        showNotice(`Das Modell „${requestedLabel}“ konnte nicht geladen werden. Das bisherige Modell bleibt aktiv.`, 'error');
      } else {
        showNotice('Das Bewegungsmodell konnte nicht geladen werden. Prüfe deine Internetverbindung. „Kamera starten“ versucht es erneut.', 'error');
        console.warn('[Körperraum] Modell konnte nicht geladen werden:', error);
      }
    } finally {
      if (seq === S.loadSeq) {
        S.modelLoading = false;
        S.activeModelLoad = null;
        syncControls();
        updateTrackingUi();
        updateIdleHint();
      }
    }
  })();

  S.activeModelLoad = load;
  await load;
}

// ---------- Kamera ----------

async function requestCameraStream(mediaDevices: MediaDevices): Promise<MediaStream> {
  const preferred: MediaStreamConstraints = {
    audio: false,
    video: {
      facingMode: { ideal: 'user' },
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 60, max: 60 },
    },
  };

  try {
    return await mediaDevices.getUserMedia(preferred);
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError' || name === 'TypeError') {
      // Manche iPads und ältere Browser mögen die genauen Wünsche nicht. Dann einfacher fragen.
      return mediaDevices.getUserMedia({ audio: false, video: true });
    }
    throw error;
  }
}

function waitForVideoReady(): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth > 0) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Die Kamera liefert kein Bild.'));
    }, 15000);

    const onReady = (): void => {
      if (video.readyState >= 2 && video.videoWidth > 0) {
        cleanup();
        resolve();
      }
    };

    const cleanup = (): void => {
      window.clearTimeout(timeout);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('playing', onReady);
      video.removeEventListener('resize', onReady);
    };

    video.addEventListener('loadeddata', onReady);
    video.addEventListener('playing', onReady);
    video.addEventListener('resize', onReady);
  });
}

function cleanupStream(): void {
  const stream = S.mediaStream;
  S.mediaStream = null;
  try {
    video.pause();
  } catch {
    // Video war noch nie gestartet.
  }
  video.srcObject = null;
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
  }
}

function onTrackEnded(): void {
  if (S.cameraStatus !== 'active') return;
  shutdownCamera('disconnected');
}

/** Kamera konnte nicht gestartet werden (Fehler vor dem aktiven Betrieb). */
function abortStart(kind: CameraErrorKind): void {
  cleanupStream();
  S.cameraStatus = 'idle';
  cameraStage.dataset.active = 'false';
  cameraEmpty.hidden = false;
  cameraEmpty.removeAttribute('aria-hidden');
  trackingChip.hidden = true;
  trackingChip.dataset.found = 'false';
  resetHandState();
  if (stage3d) {
    stage3d.setLive(false);
    if (!S.isPlaying) stage3d.showIdle();
  }
  showCameraError(kind);
  resetPerformanceUi();
  updatePerfUi(performance.now(), true);
  updateTrackingUi();
  syncControls();
}

async function startCamera(): Promise<void> {
  if (S.cameraStatus !== 'idle') return;

  clearNotice();
  S.cameraStatus = 'starting';
  resetPerformanceUi();
  S.processingMs = 0;
  S.frameTimes.length = 0;
  resetHandState();
  if (stage3d && !S.isPlaying) stage3d.showIdle();
  syncControls();
  updateTrackingUi();
  showCameraLoading();

  let candidateStream: MediaStream | null = null;

  try {
    if (!window.isSecureContext || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      abortStart('insecure');
      return;
    }

    candidateStream = await requestCameraStream(navigator.mediaDevices);
    if (S.cameraStatus !== 'starting') {
      candidateStream.getTracks().forEach((track) => track.stop());
      return;
    }

    S.mediaStream = candidateStream;
    video.muted = true;
    video.playsInline = true;
    video.srcObject = candidateStream;
    for (const track of candidateStream.getVideoTracks()) {
      track.addEventListener('ended', onTrackEnded, { once: true });
    }

    // play() und "Bild ist da" parallel abwarten. Ein blockiertes play() fällt beim Timeout auf.
    const playPromise = video.play().catch(() => undefined);
    await waitForVideoReady();
    await playPromise;

    if (!S.tracker || S.tracker.info.model !== S.modelKey) {
      emptyLoadingText.textContent = 'Bewegungsmodell wird geladen …';
      emptyLoadingSub.textContent = 'Das dauert nur einen Moment.';
    }

    // Warten, falls im Hintergrund noch ein Modell geladen wird.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (S.activeModelLoad) await S.activeModelLoad;
      if (S.tracker && S.tracker.info.model === S.modelKey) break;
      if (S.modelLoading) continue;
      await switchModel(S.modelKey);
      if (S.tracker && S.tracker.info.model === S.modelKey) break;
      if (!S.modelLoading) break;
    }

    if (!S.tracker || S.tracker.info.model !== S.modelKey) {
      abortStart('model');
      return;
    }

    if (!candidateStream.active || video.readyState < 2 || video.videoWidth === 0) {
      abortStart('disconnected');
      return;
    }

    smoother.reset();
    resetHandState();
    S.lastPose = null;
    S.lastVideoTime = -1;
    S.detectionWarned = false;
    S.frameTimes.length = 0;
    S.fps = 0;
    S.processingMs = 0;
    S.lastPerfUiAt = 0;

    S.cameraStatus = 'active';
    cameraStage.dataset.active = 'true';
    cameraEmpty.hidden = true;
    cameraEmpty.setAttribute('aria-hidden', 'true');
    trackingChip.hidden = false;
    trackingChip.dataset.found = 'false';
    trackingChip.dataset.hands = '0';
    trackingChipText.textContent = 'Suche Person …';
    drawSkeleton(overlay, null, 0, 0, 'cover', null);

    if (stage3d) stage3d.setLive(true);

    if (S.rafId) cancelAnimationFrame(S.rafId);
    S.rafId = requestAnimationFrame(cameraLoop);

    syncControls();
    updateTrackingUi();
    updatePerfUi(performance.now(), true);
  } catch (error) {
    if (candidateStream) {
      for (const track of candidateStream.getTracks()) track.stop();
    }
    cleanupStream();
    abortStart(classifyCameraError(error));
  }
}

/** Kamera sauber beenden. Optional mit einer Fehlermeldung (z. B. Kabel gezogen). */
function shutdownCamera(errorKind?: CameraErrorKind): void {
  if (S.cameraStatus === 'idle') return;

  if (S.rafId) {
    cancelAnimationFrame(S.rafId);
    S.rafId = 0;
  }

  if (S.isRecording) stopRecording('camera');

  S.cameraStatus = 'idle';
  cleanupStream();
  smoother.reset();
  resetHandState();
  S.lastPose = null;
  S.lastVideoTime = -1;
  drawSkeleton(overlay, null, 0, 0, 'cover', null);

  cameraStage.dataset.active = 'false';
  cameraEmpty.hidden = false;
  cameraEmpty.removeAttribute('aria-hidden');
  trackingChip.hidden = true;
  trackingChip.dataset.found = 'false';
  trackingChip.dataset.hands = '0';

  resetPerformanceUi();
  if (stage3d) {
    stage3d.setLive(false);
    if (!S.isPlaying) stage3d.showIdle();
  }

  if (errorKind) showCameraError(errorKind);
  else resetCameraEmpty();

  syncControls();
  updateTrackingUi();
}

function stopCamera(): void {
  if (S.cameraStatus !== 'active') return;
  clearNotice();
  shutdownCamera();
}

// ---------- Verarbeitungsschleife ----------

function cameraLoop(now: number): void {
  if (S.cameraStatus !== 'active') {
    S.rafId = 0;
    return;
  }
  S.rafId = requestAnimationFrame(cameraLoop);

  const activeTracker = S.tracker;
  if (!activeTracker || S.modelLoading) return;
  if (video.readyState < 2 || video.videoWidth === 0) return;
  if (video.currentTime === S.lastVideoTime) return;

  S.lastVideoTime = video.currentTime;
  processFrame(now, activeTracker);
}

function processFrame(now: number, activeTracker: PoseTracker): void {
  const startedAt = performance.now();
  let raw: RawPose | null;

  try {
    raw = activeTracker.detect(video, now);
  } catch (error) {
    if (!S.detectionWarned) {
      S.detectionWarned = true;
      console.warn('[Körperraum] Ein Kamerabild konnte nicht verarbeitet werden:', error);
    }
    return;
  }

  let pose: { landmarks: PosePoint[]; worldLandmarks: PosePoint[] } | null = null;
  if (raw) {
    pose = smoother.filter(raw.landmarks, raw.worldLandmarks, performance.now());
    S.lastPose = pose;
  } else {
    S.lastPose = null;
  }

  // Hände laufen unabhängig vom Körper, aber nicht in jedem Bild.
  // Auf langsamen Geräten (CPU) und bei teuren Bildern wird der Abstand größer.
  // Während der Wiedergabe werden die Hände nicht gebraucht.
  const poseDoneAt = performance.now();
  let handDetectionRan = false;
  if (!S.isPlaying && activeTracker.hasHandTracker) {
    const handCpu = activeTracker.info.handDelegate === 'CPU';
    const baseInterval = HAND_INTERVAL_MS[S.modelKey] * (handCpu ? 1.5 : 1);
    // Bei wenigen Bildern pro Sekunde darf die Handerkennung höchstens alle
    // zwei bis drei Bilder laufen. Auf schnellen Geräten gilt der Mindestabstand.
    const frameBudget = S.fps > 0 ? 1000 / S.fps : S.processingMs;
    const adaptiveInterval = frameBudget * (handCpu ? 2.6 : 1.4);
    const handInterval = Math.max(baseInterval, adaptiveInterval);
    if (poseDoneAt - S.lastHandDetectAt >= handInterval) {
      S.lastHandDetectAt = poseDoneAt;
      const rawHands = activeTracker.detectHands(video, poseDoneAt);
      updateHands(rawHands, pose?.landmarks ?? null, performance.now());
      S.handDetectionHasRun = true;
      handDetectionRan = true;
    }
  } else if (!S.isPlaying && !activeTracker.hasHandTracker) {
    // Ohne Handmodell darf die Schätzung trotzdem aus der Körperpose arbeiten.
    S.handDetectionHasRun = true;
  }

  // Geschätzte Hände ergänzen, weich halten und beim Auftauchen überblenden.
  if (!S.isPlaying) syncEstimator(performance.now(), pose, handDetectionRan);

  const doneAt = performance.now();
  const duration = Math.max(0, doneAt - startedAt);
  S.processingMs = S.processingMs === 0 ? duration : S.processingMs * 0.85 + duration * 0.15;
  registerFrame(now);

  drawSkeleton(overlay, pose?.landmarks ?? null, video.videoWidth, video.videoHeight, overlayFit(), S.currentHands);

  if (!S.isPlaying && stage3d) {
    if (pose) {
      stage3d.setWorldLandmarks(pose.worldLandmarks, doneAt, S.currentHands);
    } else {
      // Ohne Körper bleiben die Hände trotzdem in Bewegung.
      stage3d.setHands(S.currentHands, doneAt);
    }
  }

  if (S.isRecording) {
    if (pose) {
      S.recordBuffer.push(packFrame(doneAt - S.recordStartPerf, pose.landmarks, pose.worldLandmarks));
    }
    updateRecordingBadge(doneAt);
  }

  if (S.isRecording && doneAt - S.recordStartPerf >= S.recordDurationMs) {
    stopRecording('auto');
  }

  updatePerfUi(doneAt);
  updateTrackingUi();
}

/**
 * Breite Kameraflächen (iPad hoch, Handy quer) zeigen das ganze Kamerabild mit
 * "contain", damit keine Füße abgeschnitten werden. Hohe Flächen nutzen "cover",
 * damit die Person groß bleibt. Der Wert wird auch als data-fit für das CSS gesetzt.
 */
function overlayFit(): 'cover' | 'contain' {
  const width = cameraStage.clientWidth;
  const height = Math.max(1, cameraStage.clientHeight);
  const fit = width / height > 1.38 ? 'contain' : 'cover';
  if (cameraStage.dataset.fit !== fit) cameraStage.dataset.fit = fit;
  return fit;
}

function redrawOverlay(): void {
  const rect = overlay.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(rect.width * dpr));
  const height = Math.max(1, Math.round(rect.height * dpr));

  if (overlay.width !== width || overlay.height !== height) {
    overlay.width = width;
    overlay.height = height;
  }

  const fit = overlayFit();
  if (S.cameraStatus === 'active' && (S.lastPose || hasAnyHand(S.currentHands))) {
    drawSkeleton(overlay, S.lastPose?.landmarks ?? null, video.videoWidth, video.videoHeight, fit, S.currentHands);
  } else {
    drawSkeleton(overlay, null, 0, 0, fit, null);
  }
}

// ---------- Aufnahme ----------

function updateRecordingBadge(now: number): void {
  const remaining = Math.max(0, Math.ceil((S.recordDurationMs - (now - S.recordStartPerf)) / 1000));
  if (remaining !== S.lastRecSeconds) {
    S.lastRecSeconds = remaining;
    recRemaining.textContent = `${remaining} s`;
  }
}

function startRecording(): void {
  if (S.cameraStatus !== 'active' || !S.tracker || S.modelLoading || S.isRecording) return;

  if (S.isPlaying) stopPlayback(false);

  if (stage3d) {
    stage3d.setLive(true);
    if (S.lastPose) stage3d.setWorldLandmarks(S.lastPose.worldLandmarks, performance.now(), S.currentHands);
    else stage3d.setHands(S.currentHands, performance.now());
  }

  S.isRecording = true;
  S.recordBuffer = [];
  S.recordHandBuffer = [];
  S.recordHandsSeen = hasAnyHand(S.currentHands);
  S.lastRecordHandKey = handStateKey(S.currentHands);
  S.lastRecordHandPushAt = performance.now();
  if (S.recordHandsSeen) S.recordHandBuffer.push(packHandFrame(0, S.currentHands));
  S.recordStartPerf = performance.now();
  S.lastRecSeconds = -1;
  updateRecordingBadge(S.recordStartPerf);

  clearNotice();
  syncControls();
  updateTrackingUi();

  window.clearTimeout(S.recordTimer);
  // Sicherheitsnetz: Auch wenn kein Bild mehr kommt, endet die Aufnahme rechtzeitig.
  S.recordTimer = window.setTimeout(() => {
    if (S.isRecording) stopRecording('auto');
  }, S.recordDurationMs + 40);
}

function stopRecording(reason: 'auto' | 'manual' | 'camera' = 'manual'): void {
  if (!S.isRecording) return;

  S.isRecording = false;
  window.clearTimeout(S.recordTimer);
  S.recordTimer = 0;
  recBadge.hidden = true;

  const finished = finalizeRecording(S.recordBuffer, new Date(), S.recordHandBuffer);
  S.recordBuffer = [];
  S.recordHandBuffer = [];
  S.recordHandsSeen = false;
  S.lastRecordHandKey = '';
  S.lastRecordHandPushAt = -Infinity;

  if (!finished) {
    syncControls();
    updateTrackingUi();
    showNotice('Es wurde keine Bewegung erkannt. Stell dich mit dem ganzen Körper ins Bild und versuche es noch einmal.', 'error');
    return;
  }

  S.savedRecording = finished;
  const stored = saveRecordingToStorage(finished);

  if (!stored) {
    showNotice(
      'Aufnahme fertig. Der Speicher des Browsers ist voll. Speichere die Aufnahme als JSON, sonst ist sie nach dem Neuladen weg.',
      'info',
    );
  } else if (reason === 'manual') {
    showNotice(
      `Aufnahme fertig: ${formatSeconds(finished.durationMs / 1000)} s. Sie wird jetzt auf der 3D-Figur abgespielt.`,
      'success',
    );
  }

  syncControls();
  startPlayback();
}

// ---------- Wiedergabe ----------

function stopPlayback(resumeLive = true): void {
  if (S.playbackRaf) {
    cancelAnimationFrame(S.playbackRaf);
    S.playbackRaf = 0;
  }

  const wasPlaying = S.isPlaying;
  S.isPlaying = false;
  playbackBar.hidden = true;

  if (resumeLive) {
    if (S.cameraStatus === 'active' && stage3d) {
      stage3d.setLive(true);
      if (S.lastPose) {
        stage3d.setWorldLandmarks(S.lastPose.worldLandmarks, performance.now(), S.currentHands);
      } else {
        stage3d.setHands(S.currentHands, performance.now());
      }
    } else if (wasPlaying && stage3d) {
      stage3d.showIdle();
    }
  }

  syncControls();
  updateTrackingUi();
}

function startPlayback(): void {
  const recording = S.savedRecording;
  if (!recording || S.isRecording) return;

  if (S.playbackRaf) cancelAnimationFrame(S.playbackRaf);
  S.playbackRaf = 0;

  S.isPlaying = true;
  S.playbackStart = performance.now();
  playbackBar.hidden = false;
  playbackFill.style.width = '0%';
  playbackCaption.textContent = `Wiedergabe · ${recording.fps} Bilder/s`;
  playbackTime.textContent = `0,0 / ${formatSeconds(recording.durationMs / 1000)} s`;

  if (stage3d) stage3d.setLive(false);

  syncControls();
  updateTrackingUi();

  const step = (now: number): void => {
    if (!S.isPlaying) return;
    const activeRecording = S.savedRecording;
    if (!activeRecording) return;

    const elapsed = Math.max(0, now - S.playbackStart);
    const t = Math.min(elapsed, activeRecording.durationMs);
    const world = sampleRecording(activeRecording, t, playbackSample);
    sampleRecordingHands(activeRecording, t, S.playbackHands, world);

    if (stage3d) stage3d.setWorldLandmarks(world, now, S.playbackHands);

    const ratio = Math.min(1, Math.max(0, t / activeRecording.durationMs));
    playbackFill.style.width = `${(ratio * 100).toFixed(2)}%`;
    playbackTime.textContent = `${formatSeconds(t / 1000)} / ${formatSeconds(activeRecording.durationMs / 1000)} s`;

    if (elapsed >= activeRecording.durationMs) {
      playbackFill.style.width = '100%';
      stopPlayback(true);
      return;
    }

    S.playbackRaf = requestAnimationFrame(step);
  };

  S.playbackRaf = requestAnimationFrame(step);
}

// ---------- JSON ----------

function initSavedRecording(): void {
  S.savedRecording = loadRecordingFromStorage();
}

async function importRecordingFile(file: File): Promise<void> {
  if (file.size > 8_000_000) {
    showNotice('Die Datei ist zu groß für eine Aufnahme. Sie darf höchstens 8 MB groß sein.', 'error');
    return;
  }

  try {
    const parsed: unknown = JSON.parse(await file.text());
    if (!isValidRecording(parsed)) {
      showNotice('Diese Datei ist keine gültige Körperraum-Aufnahme.', 'error');
      return;
    }

    S.savedRecording = parsed;
    saveRecordingToStorage(parsed);
    showNotice(`Aufnahme geladen: ${formatSeconds(parsed.durationMs / 1000)} s. Sie wird jetzt auf der 3D-Figur abgespielt.`, 'success');
    syncControls();
    startPlayback();
  } catch {
    showNotice('Diese Datei konnte nicht gelesen werden. Ist es eine JSON-Aufnahme von Körperraum?', 'error');
  }
}

// ---------- Ereignisse ----------

cameraBtn.addEventListener('click', () => {
  if (S.cameraStatus === 'active') stopCamera();
  else if (S.cameraStatus === 'idle') void startCamera();
});

recordBtn.addEventListener('click', () => {
  if (S.isRecording) stopRecording('manual');
  else startRecording();
});

playBtn.addEventListener('click', () => {
  if (S.isPlaying) stopPlayback(true);
  else startPlayback();
});

durationField.addEventListener('change', () => {
  const checked = durationField.querySelector<HTMLInputElement>('input[name="record-duration"]:checked');
  const value = Number(checked?.value);
  S.recordDurationMs = value === 3000 || value === 5000 || value === 8000 ? value : 5000;
});

modelSelect.addEventListener('change', () => {
  const key = modelSelect.value as ModelKey;
  if (!MODEL_OPTIONS.some((option) => option.key === key)) {
    modelSelect.value = S.modelKey;
    return;
  }
  void switchModel(key);
});

saveBtn.addEventListener('click', () => {
  if (!S.savedRecording) return;
  downloadRecording(S.savedRecording);
  showNotice('Aufnahme als JSON gespeichert. Du findest die Datei in deinem Download-Ordner.', 'success');
});

loadBtn.addEventListener('click', () => {
  if (S.isRecording || S.modelLoading) return;
  fileInput.value = '';
  fileInput.click();
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  void importRecordingFile(file);
});

responseRange.addEventListener('input', onFilterInput);
smoothingRange.addEventListener('input', onFilterInput);
filterResetBtn.addEventListener('click', () => applyFilterSettings(DEFAULT_FILTER_SETTINGS));

// Schätzung ein- und ausschalten. Wirkt sofort auf Kamera und 3D-Figur.
estimateToggle.addEventListener('change', () => {
  handEstimator.setEnabled(estimateToggle.checked);
  const now = performance.now();
  syncEstimator(now, S.lastPose, false);
  if (S.cameraStatus === 'active') {
    drawSkeleton(overlay, S.lastPose?.landmarks ?? null, video.videoWidth, video.videoHeight, overlayFit(), S.currentHands);
    if (stage3d && !S.isPlaying) {
      if (S.lastPose) stage3d.setWorldLandmarks(S.lastPose.worldLandmarks, now, S.currentHands);
      else stage3d.setHands(S.currentHands, now);
    }
  }
  updateTrackingUi();
});

// Overlay-Größe folgt der Kamerafläche (Fenster ändern, iPad drehen, Meldung erscheint).
const overlayResizeObserver = new ResizeObserver(() => redrawOverlay());
overlayResizeObserver.observe(cameraStage);
redrawOverlay();

// ---------- Start ----------

updateEngineUi();
applyFilterSettings(DEFAULT_FILTER_SETTINGS);
initSavedRecording();
syncControls();
redrawOverlay();

void switchModel(DEFAULT_MODEL);
resetCameraEmpty();

window.addEventListener('pagehide', () => {
  window.clearTimeout(S.recordTimer);
  window.clearTimeout(S.noticeTimer);
  if (S.rafId) cancelAnimationFrame(S.rafId);
  if (S.playbackRaf) cancelAnimationFrame(S.playbackRaf);
  S.rafId = 0;
  S.playbackRaf = 0;
  if (S.mediaStream) {
    for (const track of S.mediaStream.getTracks()) track.stop();
  }
});

window.addEventListener('pageshow', (event) => {
  // Wenn der Browser die Seite aus dem Zwischenspeicher holt, ist die Kamera nicht mehr verbunden.
  if (event.persisted) window.location.reload();
});

// Kleine Hilfe für Automatik-Tests im Entwicklungsmodus. Wird im fertigen Build nicht eingebaut.
if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__KOERPERRAUM__ = {
    getState: () => ({
      cameraStatus: S.cameraStatus,
      modelKey: S.modelKey,
      activeModel: S.tracker?.info.model ?? null,
      delegate: S.tracker?.info.delegate ?? null,
      source: S.tracker?.info.source ?? null,
      handTracker: S.tracker?.hasHandTracker ?? null,
      handDelegate: S.tracker?.info.handDelegate ?? null,
      handSource: S.tracker?.info.handSource ?? null,
      handIntervalMs: HAND_INTERVAL_MS[S.modelKey],
      modelLoading: S.modelLoading,
      isRecording: S.isRecording,
      isPlaying: S.isPlaying,
      fps: S.fps,
      processingMs: S.processingMs,
      poseFound: S.lastPose !== null,
      handCount: countHands(S.currentHands),
      realHandCount: countHands(S.realHands),
      estimatedHandCount: Math.max(0, countHands(S.currentHands) - countHands(S.realHands)),
      hands: { left: S.currentHands.left !== null, right: S.currentHands.right !== null },
      realHands: { left: S.realHands.left !== null, right: S.realHands.right !== null },
      estimateEnabled: handEstimator.isEnabled(),
      handReport: S.handReport,
      handState: {
        left: S.currentHands.left
          ? { status: S.currentHands.left.status, confidence: S.currentHands.left.confidence, activity: S.currentHands.left.activity, anchor: S.currentHands.left.anchor ?? null }
          : null,
        right: S.currentHands.right
          ? { status: S.currentHands.right.status, confidence: S.currentHands.right.confidence, activity: S.currentHands.right.activity, anchor: S.currentHands.right.anchor ?? null }
          : null,
      },
      handStatusPanel: {
        hidden: handStatus.hidden,
        left: handRows.left.dataset.status,
        right: handRows.right.dataset.status,
        leftText: `${handStateText.left.textContent} ${handConfidenceText.left.textContent} ${handActivityText.left.textContent}`,
        rightText: `${handStateText.right.textContent} ${handConfidenceText.right.textContent} ${handActivityText.right.textContent}`,
      },
      handWrist: {
        left: S.currentHands.left?.landmarks[0] ?? null,
        right: S.currentHands.right?.landmarks[0] ?? null,
      },
      poseWrist: {
        left: S.lastPose?.landmarks[15] ?? null,
        right: S.lastPose?.landmarks[16] ?? null,
      },
      figure: stage3d?.getDebugPositions() ?? null,
      filter: { ...S.filterSettings },
      filterConfig: configsFromSettings(S.filterSettings).world,
      recordedFrames: S.recordBuffer.length,
      recordedHandFrames: S.recordHandBuffer.length,
      savedFrames: S.savedRecording?.frames.length ?? 0,
      savedHandFrames: S.savedRecording?.hands?.length ?? 0,
      savedDurationMs: S.savedRecording?.durationMs ?? 0,
      videoSize: { width: video.videoWidth, height: video.videoHeight },
      overlaySize: { width: overlay.width, height: overlay.height },
    }),
  };
}
