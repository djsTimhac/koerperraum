#!/usr/bin/env node
// Holt die MediaPipe-Dateien (WASM und Modelle) nach public/.
// Die großen Dateien liegen nicht im Git-Repo. Dieses Skript läuft vor
// `npm run dev` und vor `npm run build` und legt sie an ihren Platz.
//
// Quellen:
// - WASM: aus dem npm-Paket @mediapipe/tasks-vision (node_modules), sonst jsDelivr
// - Modelle: Google Storage (dieselben Dateien wie der CDN-Rückfall der App)
//
// Schon vorhandene Dateien werden nicht erneut geladen.

import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VISION_VERSION = '1.5.0';
const WASM_DIR = join(root, 'public', 'mediapipe', 'wasm');
const MODELS_DIR = join(root, 'public', 'models');
const PACKAGE_WASM_DIR = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const CDN_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VISION_VERSION}/wasm`;

const WASM_FILES = [
  'vision_wasm_internal.js',
  'vision_wasm_internal.wasm',
  'vision_wasm_module_internal.js',
  'vision_wasm_module_internal.wasm',
];

const MODELS = [
  {
    file: 'pose_landmarker_lite.task',
    minSize: 5_000_000,
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task',
  },
  {
    file: 'pose_landmarker_full.task',
    minSize: 9_000_000,
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task',
  },
  {
    file: 'pose_landmarker_heavy.task',
    minSize: 30_000_000,
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task',
  },
  {
    file: 'hand_landmarker.task',
    minSize: 7_000_000,
    url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task',
  },
];

async function sizeOf(path) {
  try {
    return (await stat(path)).size;
  } catch {
    return -1;
  }
}

async function download(url, target, minSize) {
  const temp = `${target}.download`;
  console.log(`[mediapipe] lade ${url}`);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) {
    throw new Error(`Download fehlgeschlagen (${response.status}): ${url}`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(temp));
  const size = await sizeOf(temp);
  if (size < minSize) {
    await rm(temp, { force: true });
    throw new Error(`Datei ist zu klein (${size} Bytes): ${url}`);
  }
  await rename(temp, target);
}

async function ensureWasm() {
  await mkdir(WASM_DIR, { recursive: true });
  for (const file of WASM_FILES) {
    const target = join(WASM_DIR, file);
    const expectedMin = file.endsWith('.wasm') ? 1_000_000 : 100_000;
    if ((await sizeOf(target)) >= expectedMin) continue;

    const fromPackage = join(PACKAGE_WASM_DIR, file);
    if ((await sizeOf(fromPackage)) >= expectedMin) {
      await copyFile(fromPackage, target);
      console.log(`[mediapipe] kopiert aus npm-Paket: ${file}`);
      continue;
    }
    await download(`${CDN_WASM}/${file}`, target, expectedMin);
  }
}

async function ensureModels() {
  await mkdir(MODELS_DIR, { recursive: true });
  for (const model of MODELS) {
    const target = join(MODELS_DIR, model.file);
    if ((await sizeOf(target)) >= model.minSize) continue;
    await download(model.url, target, model.minSize);
  }
}

try {
  // Erst npm-Paket kopieren (falls vorhanden), sonst CDN. Danach Modelle.
  await ensureWasm();
  await ensureModels();
  console.log('[mediapipe] Alle WASM-Dateien und Modelle sind in public/ bereit.');
} catch (error) {
  console.error('[mediapipe] Dateien konnten nicht bereitgestellt werden:', error instanceof Error ? error.message : error);
  process.exit(1);
}
