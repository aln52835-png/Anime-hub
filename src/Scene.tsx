import React, { useLayoutEffect, useMemo, useRef } from 'react';
import {
  Audio,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import * as THREE from 'three';
import { ThreeCanvas } from '@remotion/three';
import { Bloom, EffectComposer, Vignette } from '@react-three/postprocessing';

// =============================================================================
// 1. DETERMINISTIC MATH & INTERPOLATION HELPERS
// =============================================================================

const FPS = 30;

const seededRandom = (seed: number): number => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
};

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

const lerp = (a: number, b: number, t: number): number => a + (b - a) * clamp01(t);

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
};

const clampLerp = (
  value: number,
  inputRange: readonly number[],
  outputRange: readonly number[]
): number =>
  interpolate(value, inputRange as number[], outputRange as number[], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

const hexLerp = (a: string, b: string, t: number): string => {
  const ca = new THREE.Color(a);
  const cb = new THREE.Color(b);
  ca.lerp(cb, clamp01(t));
  return `#${ca.getHexString()}`;
};

const getStairY = (x: number): number => {
  if (x < 12.4) return 0;
  if (x >= 28.0) return 14.0;
  const idx = Math.min(19, Math.max(0, Math.floor((x - 12.4) / 0.78)));
  return (idx + 1) * 0.7;
};

const getStairSlopeY = (x: number): number => {
  if (x <= 12.4) return 0;
  if (x >= 28.0) return 14.0;
  return ((x - 12.4) / 15.6) * 14.0;
};

// =============================================================================
// 2. PURE TYPESCRIPT 16-BIT PCM 44.1kHz WAV DATA-URI SYNTHESIZER
// =============================================================================

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

const bytesToBase64 = (bytes: Uint8Array): string => {
  if (typeof btoa === 'function') {
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + chunk)));
    }
    return btoa(bin);
  }
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += B64[(n >> 18) & 63];
    out += B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
};

const createWavDataUri = (
  durationSec: number,
  sampleFn: (t: number, i: number) => number,
  sampleRate = 44100
): string => {
  const numSamples = Math.max(256, Math.floor(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let off = 44;
  for (let i = 0; i < numSamples; i++) {
    const raw = sampleFn(i / sampleRate, i);
    const safe = Number.isFinite(raw) ? raw : 0;
    view.setInt16(off, Math.round(Math.max(-1, Math.min(1, safe)) * 32767), true);
    off += 2;
  }
  return `data:audio/wav;base64,${bytesToBase64(new Uint8Array(buffer))}`;
};

const synthNoise = (i: number): number => (((i * 1103515245 + 12345) & 0x7fffffff) / 0x3fffffff) - 1;

interface AudioCue {
  id: string;
  from: number;
  frames: number;
  volume: number;
  uri: string;
}

const buildEmbeddedAudioCues = (): AudioCue[] => {
  const cues: AudioCue[] = [];

  // 1a. Act 1 Dark Tension Build (Frames 0-270)
  cues.push({
    id: 'act1-music',
    from: 0,
    frames: 270,
    volume: 0.45,
    uri: createWavDataUri(9.0, (t, i) => {
      const beat = 128 / 60;
      const bp = (t * beat) % 1;
      const bf = t < 4.5 ? 55 : t < 7.0 ? 49 : 41.2;
      const kick = Math.sin(2 * Math.PI * (52 + 85 * Math.exp(-bp * 28)) * bp * 0.45) * Math.exp(-bp * 9.5) * (t < 8.5 ? 0.55 : 0.14);
      const sub = Math.sin(2 * Math.PI * bf * t) * 0.25 * (0.68 + 0.32 * Math.sin(2 * Math.PI * 1.1 * t));
      const pad = (Math.sin(2 * Math.PI * bf * 2 * t) * 0.08 + Math.sin(2 * Math.PI * bf * 3.0 * t) * 0.05) * clamp01(t / 1.2);
      const rT = clamp01((t - 6.4) / 2.55);
      const riser = Math.sin(2 * Math.PI * (140 + 520 * rT * rT) * t) * rT * 0.14 + synthNoise(i) * rT * rT * 0.11;
      const fade = t > 8.85 ? clamp01((9.0 - t) / 0.15) : 1;
      return Math.tanh((kick + sub + pad + riser) * 1.35) * 0.85 * fade;
    }),
  });

  // 1b. Act 2 Hard Phonk Bass & Cowbell (Frames 270-810)
  const cbNotes = [622.25, 622.25, 587.33, 466.16, 622.25, 523.25, 466.16, 415.3];
  const bsNotes = [55.0, 55.0, 49.0, 49.0, 41.2, 41.2, 46.25, 49.0];
  cues.push({
    id: 'act2-music',
    from: 270,
    frames: 540,
    volume: 0.46,
    uri: createWavDataUri(18.0, (t, i) => {
      const bps = 136 / 60;
      const bIdx = Math.floor(t * bps);
      const bp = (t * bps) % 1;
      const eighth = Math.floor(t * bps * 2);
      const ep = (t * bps * 2) % 1;
      const sp = (t * bps * 4) % 1;
      const kickEnv = Math.exp(-bp * 8.0);
      const kick = Math.sin(2 * Math.PI * (48 + 115 * Math.exp(-bp * 32)) * (bp / bps)) * kickEnv * 0.65;
      const bf = bsNotes[Math.floor(bIdx / 2) % bsNotes.length];
      const bass = Math.tanh(Math.sin(2 * Math.PI * bf * t) * 2.1) * 0.28 * (1 - 0.35 * kickEnv);
      const note = cbNotes[eighth % cbNotes.length];
      const cbEnv = eighth % 2 === 0 || eighth % 4 === 3 ? Math.exp(-ep * 11.0) : 0;
      const cowbell = (Math.sign(Math.sin(2 * Math.PI * note * t)) + Math.sign(Math.sin(2 * Math.PI * note * 1.498 * t))) * 0.5 * cbEnv * 0.11;
      const hat = synthNoise(i) * Math.exp(-sp * 34) * (eighth % 2 === 1 ? 0.08 : 0.05);
      const snare = (synthNoise(i + 17) * 0.65 + Math.sin(2 * Math.PI * 195 * t) * 0.35) * (bIdx % 2 === 1 ? Math.exp(-bp * 17) : 0) * 0.22;
      const fade = t > 17.2 ? clamp01((18.0 - t) / 0.8) : 1;
      const intro = t < 0.08 ? clamp01(t / 0.08) : 1;
      return Math.tanh((kick + bass + cowbell + hat + snare) * 1.25) * 0.88 * fade * intro;
    }),
  });

  // 1c. Act 3 Warm Uplifting Sunrise Pad & Arp (Frames 810-1050)
  const arpFreqs = [261.63, 329.63, 392.0, 493.88, 523.25, 493.88, 392.0, 329.63];
  cues.push({
    id: 'act3-music',
    from: 810,
    frames: 240,
    volume: 0.48,
    uri: createWavDataUri(8.0, (t) => {
      const fadeIn = smoothstep(0, 0.9, t);
      const fadeOut = t > 6.8 ? smoothstep(8.0, 6.8, t) : 1;
      const shift = t < 4.0 ? 1.0 : 1.12246;
      const pad =
        Math.sin(2 * Math.PI * 130.81 * shift * t) * 0.24 +
        Math.sin(2 * Math.PI * 196.0 * shift * t) * 0.16 +
        Math.sin(2 * Math.PI * 246.94 * shift * t) * 0.14 +
        Math.sin(2 * Math.PI * 293.66 * shift * t) * 0.11 +
        Math.sin(2 * Math.PI * 329.63 * shift * t) * 0.09;
      const st = t * 4;
      const arp = Math.sin(2 * Math.PI * arpFreqs[Math.floor(st) % arpFreqs.length] * shift * t) * Math.exp(-(st % 1) * 4.5) * 0.14;
      return Math.tanh((pad + arp) * 1.15) * 0.85 * fadeIn * fadeOut;
    }),
  });

  // 2. Crown Placement Metallic Shimmer & Settle (Frame 75)
  cues.push({
    id: 'sfx-crown',
    from: 75,
    frames: 33,
    volume: 0.55,
    uri: createWavDataUri(1.1, (t) => {
      const thud = Math.sin(2 * Math.PI * (82 + 45 * Math.exp(-t * 25)) * t) * Math.exp(-t * 9.5) * 0.52;
      const shimmer = (Math.sin(2 * Math.PI * 1320 * t) * 0.22 + Math.sin(2 * Math.PI * 1980 * t) * 0.18 + Math.sin(2 * Math.PI * 2640 * t) * 0.14) * Math.exp(-t * 3.8);
      return Math.tanh((thud + shimmer) * 1.2) * 0.9;
    }),
  });

  // 3. Hologram & Velvet Throne Whoosh-Pop Cues (Frames 135, 160, 195)
  const makePop = (f: number) =>
    createWavDataUri(0.55, (t, i) => {
      const pop = Math.sin(2 * Math.PI * (f + 420 * Math.exp(-t * 22)) * t) * Math.exp(-t * 14) * 0.42;
      const whoosh = synthNoise(i) * Math.sin(clamp01(t / 0.28) * Math.PI) * 0.24 * Math.exp(-t * 5);
      return Math.tanh((pop + whoosh) * 1.2) * 0.88;
    });
  cues.push({ id: 'sfx-holo1', from: 135, frames: 18, volume: 0.45, uri: makePop(480) });
  cues.push({ id: 'sfx-holo2', from: 160, frames: 18, volume: 0.48, uri: makePop(560) });
  cues.push({ id: 'sfx-mirror', from: 195, frames: 20, volume: 0.48, uri: makePop(640) });

  // 4. Frame 270 Hard Beat Drop + Glass Shatter
  cues.push({
    id: 'sfx-drop-shatter',
    from: 270,
    frames: 54,
    volume: 0.64,
    uri: createWavDataUri(1.8, (t, i) => {
      const sub = Math.sin(2 * Math.PI * (38 + 145 * Math.exp(-t * 14)) * t) * Math.exp(-t * 3.2) * 0.72;
      const glass = synthNoise(i) * Math.exp(-t * 6.5) * 0.56 + (Math.sin(2 * Math.PI * 2920 * t) * 0.16 + Math.sin(2 * Math.PI * 4120 * t) * 0.13) * Math.exp(-t * 4.2);
      const sp = t > 0.08 ? Math.sin(2 * Math.PI * (3400 + 1800 * Math.abs(Math.sin(t * 27))) * t) * Math.exp(-(t - 0.08) * 5.0) * 0.18 : 0;
      return Math.tanh((sub + glass + sp) * 1.35) * 0.92;
    }),
  });

  // 5. Rhythmic Stone Footstep Thuds & Chimes (Frames 340-405)
  [340, 353, 366, 379, 392, 405].forEach((f, idx) => {
    cues.push({
      id: `sfx-step-${idx}`,
      from: f,
      frames: 9,
      volume: 0.38,
      uri: createWavDataUri(0.28, (t, i) => {
        const thud = Math.sin(2 * Math.PI * (95 + 50 * Math.exp(-t * 40)) * t) * Math.exp(-t * 18) * 0.45;
        const grit = synthNoise(i + idx * 97) * Math.exp(-t * 24) * 0.18;
        const chime = Math.sin(2 * Math.PI * (523.25 * Math.pow(1.06, idx)) * t) * Math.exp(-t * 9.5) * 0.18;
        return Math.tanh(thud + grit + chime) * 0.85;
      }),
    });
  });

  // 6. Boulder Rumble & Whoosh Dodge (Frames 430, 465)
  const makeBoulder = (pitch: number) =>
    createWavDataUri(0.95, (t, i) => {
      const rumble = (Math.sin(2 * Math.PI * pitch * t) * 0.38 + synthNoise(i) * (0.28 + 0.12 * Math.sin(t * 24))) * Math.exp(-t * 2.4);
      const whoosh = synthNoise(i + 41) * Math.sin(clamp01((t - 0.12) / 0.45) * Math.PI) * 0.32;
      return Math.tanh((rumble + whoosh) * 1.25) * 0.88;
    });
  cues.push({ id: 'sfx-boulder-1', from: 430, frames: 28, volume: 0.56, uri: makeBoulder(54) });
  cues.push({ id: 'sfx-boulder-2', from: 465, frames: 28, volume: 0.58, uri: makeBoulder(48) });

  // 7. Crimson Chain Bind & Frame 540 Shockwave Snap
  cues.push({
    id: 'sfx-chain-bind',
    from: 495,
    frames: 21,
    volume: 0.54,
    uri: createWavDataUri(0.7, (t, i) => {
      const clank = (Math.sin(2 * Math.PI * 1120 * t) * 0.25 + Math.sin(2 * Math.PI * 1680 * t) * 0.22 + synthNoise(i) * 0.28) * Math.exp(-t * 9.0);
      const tighten = Math.sin(2 * Math.PI * (240 - 110 * t) * t) * Math.exp(-t * 3.8) * 0.28;
      return Math.tanh((clank + tighten) * 1.3) * 0.88;
    }),
  });
  cues.push({
    id: 'sfx-shockwave',
    from: 540,
    frames: 36,
    volume: 0.62,
    uri: createWavDataUri(1.2, (t, i) => {
      const boom = Math.sin(2 * Math.PI * (46 + 180 * Math.exp(-t * 18)) * t) * Math.exp(-t * 4.5) * 0.65;
      const snap = (synthNoise(i) * 0.48 + Math.sin(2 * Math.PI * 2400 * t) * 0.28) * Math.exp(-t * 11.0);
      const halo = (Math.sin(2 * Math.PI * 880 * t) * 0.14 + Math.sin(2 * Math.PI * 1320 * t) * 0.1) * Math.exp(-t * 2.8);
      return Math.tanh((boom + snap + halo) * 1.25) * 0.92;
    }),
  });

  // 8. Distant Thunder Crack & Ash Dissolve Whoosh
  cues.push({
    id: 'sfx-thunder',
    from: 705,
    frames: 48,
    volume: 0.58,
    uri: createWavDataUri(1.6, (t, i) => {
      const crack = synthNoise(i) * Math.exp(-t * 14) * 0.52;
      const roll = (synthNoise(i + 29) * 0.34 + Math.sin(2 * Math.PI * 44 * t) * 0.22) * Math.exp(-t * 1.9) * smoothstep(0, 0.08, t);
      return Math.tanh((crack + roll) * 1.3) * 0.88;
    }),
  });
  cues.push({
    id: 'sfx-dissolve',
    from: 765,
    frames: 45,
    volume: 0.52,
    uri: createWavDataUri(1.5, (t, i) => {
      const wind = synthNoise(i) * Math.sin(clamp01(t / 1.4) * Math.PI) * 0.38;
      const crumble = Math.sin(2 * Math.PI * (340 - 220 * clamp01(t / 1.5)) * t) * Math.exp(-t * 2.1) * 0.24;
      return Math.tanh((wind + crumble) * 1.15) * 0.85;
    }),
  });

  // 9. Sunrise Doorway Ethereal Chord Swell (Frame 810)
  cues.push({
    id: 'sfx-sunrise-swell',
    from: 810,
    frames: 66,
    volume: 0.56,
    uri: createWavDataUri(2.2, (t) => {
      const env = smoothstep(0, 0.45, t) * Math.exp(-Math.max(0, t - 0.45) * 1.35);
      const chord =
        Math.sin(2 * Math.PI * 261.63 * t) * 0.22 +
        Math.sin(2 * Math.PI * 329.63 * t) * 0.18 +
        Math.sin(2 * Math.PI * 392.0 * t) * 0.16 +
        Math.sin(2 * Math.PI * 523.25 * t) * 0.14 +
        Math.sin(2 * Math.PI * 783.99 * t) * 0.08;
      return Math.tanh(chord * 1.15) * env * 0.9;
    }),
  });

  return cues;
};

const AUDIO_CUES = buildEmbeddedAudioCues();

// =============================================================================
// 3. PROCEDURAL CANVAS TEXTURES & OFFLINE 3D WORLD LABELS
// =============================================================================

const traceRoundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) => {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
};

const createLabelTexture = (opts: {
  text: string;
  textColor?: string;
  strokeColor?: string;
  bgColor?: string;
  borderColor?: string;
  fontSize?: number;
  width?: number;
  height?: number;
  pill?: boolean;
}): THREE.CanvasTexture | null => {
  if (typeof document === 'undefined') return null;
  const {
    text,
    textColor = '#FFFFFF',
    strokeColor = '#08090D',
    bgColor,
    borderColor,
    fontSize = 68,
    width = 512,
    height = 144,
    pill = false,
  } = opts;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, width, height);
  if (pill && bgColor) {
    traceRoundedRect(ctx, 24, 18, width - 48, height - 36, (height - 36) * 0.45);
    ctx.fillStyle = bgColor;
    ctx.fill();
    if (borderColor) {
      ctx.lineWidth = 7;
      ctx.strokeStyle = borderColor;
      ctx.stroke();
    }
  }

  ctx.font = `900 ${fontSize}px "Arial Black", "Helvetica Neue", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(10, Math.round(fontSize * 0.22));
  ctx.strokeStyle = strokeColor;
  ctx.strokeText(text, width / 2, height / 2 + 2);
  ctx.fillStyle = textColor;
  ctx.fillText(text, width / 2, height / 2 + 2);

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
};

const createConcreteTexture = (): THREE.CanvasTexture | null => {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#181C26';
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 3600; i++) {
    const x = seededRandom(i * 3.1) * 512;
    const y = seededRandom(i * 5.7) * 512;
    const s = 1 + seededRandom(i * 9.3) * 3.2;
    ctx.fillStyle = seededRandom(i * 11.1) > 0.5 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(x, y, s, s);
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.22)';
  ctx.lineWidth = 2;
  for (let p = 0; p < 512; p += 128) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 1);
  tex.needsUpdate = true;
  return tex;
};

const createWoodTexture = (baseHex: string): THREE.CanvasTexture | null => {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 80; i++) {
    const y = seededRandom(i * 2.3) * 256;
    ctx.strokeStyle = i % 2 === 0 ? 'rgba(0,0,0,0.12)' : 'rgba(255,220,180,0.06)';
    ctx.lineWidth = 1 + seededRandom(i * 4.7) * 2.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(85, y + (seededRandom(i) - 0.5) * 8, 170, y + (seededRandom(i + 3) - 0.5) * 8, 256, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
};

const createSunriseSkyTexture = (): THREE.CanvasTexture | null => {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#1B8F93');
  grad.addColorStop(0.28, '#2EC4B6');
  grad.addColorStop(0.52, '#FFD28A');
  grad.addColorStop(0.68, '#FFBF69');
  grad.addColorStop(0.84, '#FF9F1C');
  grad.addColorStop(1.0, '#E8741E');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);
  const glow = ctx.createRadialGradient(290, 310, 12, 290, 310, 210);
  glow.addColorStop(0, 'rgba(255, 250, 214, 0.85)');
  glow.addColorStop(0.35, 'rgba(255, 214, 122, 0.42)');
  glow.addColorStop(1, 'rgba(255, 159, 28, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
};

const createBlueprintTexture = (): THREE.CanvasTexture | null => {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 160;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#0D47A1';
  ctx.fillRect(0, 0, 256, 160);
  ctx.strokeStyle = 'rgba(135, 224, 255, 0.42)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= 256; x += 16) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 160); ctx.stroke();
  }
  for (let y = 0; y <= 160; y += 16) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke();
  }
  ctx.strokeStyle = '#9CEEFF';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(36, 30, 88, 100);
  ctx.beginPath();
  ctx.arc(176, 80, 36, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
};

interface SharedAssets {
  concreteTex: THREE.CanvasTexture | null;
  woodDarkTex: THREE.CanvasTexture | null;
  woodWarmTex: THREE.CanvasTexture | null;
  sunriseSkyTex: THREE.CanvasTexture | null;
  blueprintTex: THREE.CanvasTexture | null;
  labelEgo: THREE.CanvasTexture | null;
  labelBest: THREE.CanvasTexture | null;
  labelLikes: THREE.CanvasTexture | null;
  labelPraise: THREE.CanvasTexture | null;
  label100: THREE.CanvasTexture | null;
  labelFear: THREE.CanvasTexture | null;
  labelDoubt: THREE.CanvasTexture | null;
}

const SpriteLabel: React.FC<{
  texture: THREE.CanvasTexture | null;
  position: [number, number, number];
  scale: [number, number];
  opacity?: number;
}> = ({ texture, position, scale, opacity = 1 }) => {
  if (!texture || opacity <= 0.01) return null;
  return (
    <sprite position={position} scale={[scale[0], scale[1], 1]} renderOrder={20}>
      <spriteMaterial
        map={texture}
        transparent
        opacity={opacity}
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
      />
    </sprite>
  );
};

// =============================================================================
// 4. SIMPLY ANIMATED CAPSULE STICKMAN RIG (WITH THREE.BackSide INK OUTLINES)
// =============================================================================

interface CharacterPose {
  torsoLean: number;
  headTilt: number;
  lShoulderX: number;
  lShoulderZ: number;
  lElbow: number;
  rShoulderX: number;
  rShoulderZ: number;
  rElbow: number;
  lHip: number;
  lKnee: number;
  rHip: number;
  rKnee: number;
  hipY: number;
  hipTwist: number;
}

const NEUTRAL_POSE: CharacterPose = {
  torsoLean: 0.02,
  headTilt: 0,
  lShoulderX: 0.06,
  lShoulderZ: 0.14,
  lElbow: -0.18,
  rShoulderX: -0.06,
  rShoulderZ: -0.14,
  rElbow: -0.18,
  lHip: 0,
  lKnee: 0,
  rHip: 0,
  rKnee: 0,
  hipY: 0.88,
  hipTwist: 0,
};

const blendPose = (a: CharacterPose, b: CharacterPose, t: number): CharacterPose => ({
  torsoLean: lerp(a.torsoLean, b.torsoLean, t),
  headTilt: lerp(a.headTilt, b.headTilt, t),
  lShoulderX: lerp(a.lShoulderX, b.lShoulderX, t),
  lShoulderZ: lerp(a.lShoulderZ, b.lShoulderZ, t),
  lElbow: lerp(a.lElbow, b.lElbow, t),
  rShoulderX: lerp(a.rShoulderX, b.rShoulderX, t),
  rShoulderZ: lerp(a.rShoulderZ, b.rShoulderZ, t),
  rElbow: lerp(a.rElbow, b.rElbow, t),
  lHip: lerp(a.lHip, b.lHip, t),
  lKnee: lerp(a.lKnee, b.lKnee, t),
  rHip: lerp(a.rHip, b.rHip, t),
  rKnee: lerp(a.rKnee, b.rKnee, t),
  hipY: lerp(a.hipY, b.hipY, t),
  hipTwist: lerp(a.hipTwist, b.hipTwist, t),
});

const getWalkPose = (phase: number, energy = 1): CharacterPose => {
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  return {
    torsoLean: 0.1 * energy,
    headTilt: -0.05 * energy,
    lShoulderX: s * 0.48 * energy,
    lShoulderZ: 0.15,
    lElbow: -0.45 - Math.max(0, -s) * 0.35 * energy,
    rShoulderX: -s * 0.48 * energy,
    rShoulderZ: -0.15,
    rElbow: -0.45 - Math.max(0, s) * 0.35 * energy,
    lHip: -s * 0.56 * energy,
    lKnee: Math.max(0, c) * 0.62 * energy,
    rHip: s * 0.56 * energy,
    rKnee: Math.max(0, -c) * 0.62 * energy,
    hipY: 0.86 + Math.abs(c) * 0.045 * energy,
    hipTwist: s * 0.08 * energy,
  };
};

const getClimbPose = (phase: number, vertical = false): CharacterPose => {
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  if (vertical) {
    return {
      torsoLean: 0.18,
      headTilt: -0.35,
      lShoulderX: -1.85 - s * 0.55,
      lShoulderZ: 0.25,
      lElbow: -0.55 - Math.max(0, s) * 0.6,
      rShoulderX: -1.85 + s * 0.55,
      rShoulderZ: -0.25,
      rElbow: -0.55 - Math.max(0, -s) * 0.6,
      lHip: -0.65 + s * 0.48,
      lKnee: 0.85 - s * 0.35,
      rHip: -0.65 - s * 0.48,
      rKnee: 0.85 + s * 0.35,
      hipY: 0.84 + Math.abs(c) * 0.04,
      hipTwist: s * 0.12,
    };
  }
  return {
    torsoLean: 0.32,
    headTilt: -0.18,
    lShoulderX: s * 0.72 - 0.15,
    lShoulderZ: 0.16,
    lElbow: -0.78 - Math.max(0, -s) * 0.35,
    rShoulderX: -s * 0.72 - 0.15,
    rShoulderZ: -0.16,
    rElbow: -0.78 - Math.max(0, s) * 0.35,
    lHip: -0.35 - s * 0.62,
    lKnee: 0.35 + Math.max(0, c) * 0.75,
    rHip: -0.35 + s * 0.62,
    rKnee: 0.35 + Math.max(0, -c) * 0.75,
    hipY: 0.82 + Math.abs(c) * 0.05,
    hipTwist: s * 0.1,
  };
};

const OutlinedCapsule: React.FC<{
  radius: number;
  length: number;
  color: string;
  outlineColor: string;
  emissive?: string;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  outlineScale?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  toneMapped?: boolean;
}> = ({
  radius,
  length,
  color,
  outlineColor,
  emissive = '#000000',
  emissiveIntensity = 0,
  roughness = 0.4,
  metalness = 0.08,
  outlineScale = 1.18,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  toneMapped = true,
}) => {
  const sy = 1 + (outlineScale - 1) * (radius / (radius + length * 0.5));
  return (
    <group position={position} rotation={rotation}>
      <mesh castShadow receiveShadow>
        <capsuleGeometry args={[radius, length, 6, 12]} />
        <meshStandardMaterial
          color={color}
          emissive={emissive}
          emissiveIntensity={emissiveIntensity}
          roughness={roughness}
          metalness={metalness}
          depthWrite={true}
          depthTest={true}
          toneMapped={toneMapped}
        />
      </mesh>
      <mesh scale={[outlineScale, sy, outlineScale]}>
        <capsuleGeometry args={[radius, length, 6, 12]} />
        <meshBasicMaterial color={outlineColor} side={THREE.BackSide} depthWrite={true} depthTest={true} />
      </mesh>
    </group>
  );
};

const GoldenCrown: React.FC<{
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number;
  glow?: number;
}> = ({ position = [0, 0, 0], rotation = [0, 0, 0], scale = 1, glow = 1.4 }) => (
  <group position={position} rotation={rotation} scale={[scale, scale, scale]}>
    <mesh castShadow>
      <cylinderGeometry args={[0.21, 0.19, 0.12, 12]} />
      <meshStandardMaterial
        color="#FFD166"
        emissive="#FFB703"
        emissiveIntensity={glow}
        roughness={0.22}
        metalness={0.85}
        depthWrite={true}
        depthTest={true}
        toneMapped={false}
      />
    </mesh>
    <mesh scale={[1.08, 1.12, 1.08]}>
      <cylinderGeometry args={[0.21, 0.19, 0.12, 12]} />
      <meshBasicMaterial color="#090A0E" side={THREE.BackSide} depthWrite={true} depthTest={true} />
    </mesh>
    {[0, 1, 2, 3, 4].map((idx) => {
      const a = (idx / 5) * Math.PI * 2;
      return (
        <group key={idx} position={[Math.cos(a) * 0.175, 0.12, Math.sin(a) * 0.175]}>
          <mesh>
            <coneGeometry args={[0.055, 0.16, 6]} />
            <meshStandardMaterial
              color="#FFE08A"
              emissive="#FFB703"
              emissiveIntensity={glow * 1.15}
              roughness={0.2}
              metalness={0.88}
              depthWrite={true}
              depthTest={true}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[0, 0.095, 0]}>
            <sphereGeometry args={[0.025, 8, 6]} />
            <meshStandardMaterial
              color="#FFFFFF"
              emissive={idx % 2 === 0 ? '#FF2A5F' : '#FFD166'}
              emissiveIntensity={2.0}
              depthWrite={true}
              depthTest={true}
              toneMapped={false}
            />
          </mesh>
        </group>
      );
    })}
  </group>
);

const StickCharacter: React.FC<{
  position: [number, number, number];
  facing?: number;
  scale?: number;
  pose: CharacterPose;
  bodyColor: string;
  outlineColor: string;
  emissive?: string;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  isEgo?: boolean;
  egoSpikeIntensity?: number;
  egoCrackIntensity?: number;
  egoAuraOpacity?: number;
  egoDissolveProgress?: number;
  showCrownOnHead?: boolean;
  showCrownInHand?: boolean;
  protagonistGlow?: number;
  labelTexture?: THREE.CanvasTexture | null;
  labelScale?: [number, number];
}> = ({
  position,
  facing = Math.PI / 2,
  scale = 1,
  pose,
  bodyColor,
  outlineColor,
  emissive = '#000000',
  emissiveIntensity = 0,
  roughness = 0.4,
  metalness = 0.08,
  isEgo = false,
  egoSpikeIntensity = 0,
  egoCrackIntensity = 0,
  egoAuraOpacity = 0,
  egoDissolveProgress = 0,
  showCrownOnHead = false,
  showCrownInHand = false,
  protagonistGlow = 0,
  labelTexture = null,
  labelScale = [1.5, 0.42],
}) => {
  if (egoDissolveProgress >= 0.98) return null;
  const effEm = protagonistGlow > 0 ? '#FFD166' : emissive;
  const effInt = protagonistGlow > 0 ? protagonistGlow : emissiveIntensity;
  const effTone = effInt <= 1.0;
  const jointColor = isEgo ? '#FF2A5F' : '#181B22';
  const ds = egoDissolveProgress > 0 ? Math.max(0.01, 1 - egoDissolveProgress * 0.92) : 1;

  return (
    <group
      position={position}
      rotation={[0, facing, 0]}
      scale={[scale * ds, scale * (1 - egoDissolveProgress * 0.25), scale * ds]}
    >
      {labelTexture && egoDissolveProgress < 0.7 && (
        <SpriteLabel
          texture={labelTexture}
          position={[0, 2.32, 0]}
          scale={labelScale}
          opacity={clamp01(1 - egoDissolveProgress * 1.4)}
        />
      )}

      <group position={[0, pose.hipY, 0]} rotation={[0, pose.hipTwist, 0]}>
        <mesh castShadow>
          <sphereGeometry args={[0.11, 10, 8]} />
          <meshStandardMaterial color={bodyColor} emissive={effEm} emissiveIntensity={effInt} roughness={roughness} depthWrite={true} depthTest={true} toneMapped={effTone} />
        </mesh>
        <mesh position={[0, 0.02, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.112, 0.012, 6, 12]} />
          <meshBasicMaterial color={jointColor} depthWrite={true} depthTest={true} />
        </mesh>

        {isEgo && egoAuraOpacity > 0.01 && (
          <mesh position={[0, 0.45, -0.05]}>
            <sphereGeometry args={[0.68, 12, 10]} />
            <meshBasicMaterial color="#FF2A5F" transparent opacity={egoAuraOpacity * 0.22} depthWrite={false} depthTest={true} toneMapped={false} />
          </mesh>
        )}

        {/* RIGHT & LEFT LEGS */}
        {[
          { side: -1, x: -0.085, z: 0.06, hip: pose.rHip, knee: pose.rKnee },
          { side: 1, x: 0.085, z: -0.06, hip: pose.lHip, knee: pose.lKnee },
        ].map((leg) => (
          <group key={leg.side} position={[leg.x, -0.02, leg.z]} rotation={[leg.hip, 0, 0]}>
            <OutlinedCapsule radius={0.074} length={0.32} position={[0, -0.21, 0]} color={bodyColor} outlineColor={outlineColor} emissive={effEm} emissiveIntensity={effInt} roughness={roughness} metalness={metalness} toneMapped={effTone} />
            <group position={[0, -0.42, 0]} rotation={[leg.knee, 0, 0]}>
              <mesh>
                <sphereGeometry args={[0.068, 8, 6]} />
                <meshBasicMaterial color={jointColor} depthWrite={true} depthTest={true} />
              </mesh>
              <OutlinedCapsule radius={0.066} length={0.31} position={[0, -0.2, 0]} color={bodyColor} outlineColor={outlineColor} emissive={effEm} emissiveIntensity={effInt} roughness={roughness} metalness={metalness} toneMapped={effTone} />
              <OutlinedCapsule radius={0.052} length={0.14} position={[0, -0.41, 0.065]} rotation={[Math.PI / 2, 0, 0]} color={bodyColor} outlineColor={outlineColor} emissive={effEm} emissiveIntensity={effInt} roughness={roughness} metalness={metalness} toneMapped={effTone} />
            </group>
          </group>
        ))}

        {/* TORSO, ARMS & HEAD */}
        <group rotation={[pose.torsoLean, 0, 0]}>
          <OutlinedCapsule radius={isEgo ? 0.148 : 0.125} length={0.44} position={[0, 0.31, 0]} color={bodyColor} outlineColor={outlineColor} emissive={effEm} emissiveIntensity={effInt} roughness={roughness} metalness={metalness} outlineScale={1.14} toneMapped={effTone} />

          {isEgo && (
            <>
              <mesh position={[0, 0.38, 0.14]} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.055, 0.04, 0.05, 6]} />
                <meshStandardMaterial color="#FF2A5F" emissive="#FF2A5F" emissiveIntensity={2.6} depthWrite={true} depthTest={true} toneMapped={false} />
              </mesh>
              <mesh position={[0, 0.38, 0.148]}>
                <torusGeometry args={[0.075, 0.014, 6, 12]} />
                <meshStandardMaterial color="#FFB703" emissive="#FFB703" emissiveIntensity={1.8} depthWrite={true} depthTest={true} toneMapped={false} />
              </mesh>
            </>
          )}

          {isEgo && egoSpikeIntensity > 0.05 && (
            <group>
              {[
                { pos: [-0.21, 0.56, -0.04] as [number, number, number], rot: [0.2, 0, 0.72] as [number, number, number], len: 0.48 },
                { pos: [0.21, 0.56, -0.04] as [number, number, number], rot: [0.2, 0, -0.72] as [number, number, number], len: 0.48 },
                { pos: [-0.14, 0.46, -0.17] as [number, number, number], rot: [-0.65, 0, 0.42] as [number, number, number], len: 0.56 },
                { pos: [0.14, 0.46, -0.17] as [number, number, number], rot: [-0.65, 0, -0.42] as [number, number, number], len: 0.56 },
                { pos: [0, 0.62, -0.16] as [number, number, number], rot: [-0.85, 0, 0] as [number, number, number], len: 0.52 },
              ].map((sp, i) => (
                <mesh key={i} position={sp.pos} rotation={sp.rot} scale={[egoSpikeIntensity, egoSpikeIntensity, egoSpikeIntensity]}>
                  <coneGeometry args={[0.058, sp.len, 5]} />
                  <meshStandardMaterial color="#FF003C" emissive="#FF003C" emissiveIntensity={2.5} depthWrite={true} depthTest={true} toneMapped={false} />
                </mesh>
              ))}
            </group>
          )}

          {isEgo && egoCrackIntensity > 0.05 && (
            <group>
              {[
                { pos: [0, 0.34, 0.145] as [number, number, number], rot: [0, 0, 0.55] as [number, number, number], h: 0.42 },
                { pos: [0.05, 0.42, 0.142] as [number, number, number], rot: [0, 0, -0.68] as [number, number, number], h: 0.36 },
                { pos: [-0.04, 0.22, 0.135] as [number, number, number], rot: [0, 0, -0.35] as [number, number, number], h: 0.3 },
                { pos: [0.02, 0.86, 0.21] as [number, number, number], rot: [0, 0, 0.38] as [number, number, number], h: 0.34 },
              ].map((ck, i) => (
                <mesh key={i} position={ck.pos} rotation={ck.rot}>
                  <boxGeometry args={[0.022 * egoCrackIntensity, ck.h * egoCrackIntensity, 0.025]} />
                  <meshStandardMaterial color="#FFFFFF" emissive="#FF7A00" emissiveIntensity={3.0 * egoCrackIntensity} depthWrite={true} depthTest={true} toneMapped={false} />
                </mesh>
              ))}
            </group>
          )}

          {/* RIGHT & LEFT ARMS */}
          {[
            { side: -1, x: -0.18, z: 0.05, sx: pose.rShoulderX, sz: pose.rShoulderZ, el: pose.rElbow, crown: showCrownInHand },
            { side: 1, x: 0.18, z: -0.05, sx: pose.lShoulderX, sz: pose.lShoulderZ, el: pose.lElbow, crown: false },
          ].map((arm) => (
            <group key={arm.side} position={[arm.x, 0.52, arm.z]} rotation={[arm.sx, 0, arm.sz]}>
              <OutlinedCapsule radius={0.056} length={0.25} position={[0, -0.15, 0]} color={bodyColor} outlineColor={outlineColor} emissive={effEm} emissiveIntensity={effInt} roughness={roughness} metalness={metalness} toneMapped={effTone} />
              <group position={[0, -0.31, 0]} rotation={[arm.el, 0, 0]}>
                <mesh>
                  <sphereGeometry args={[0.05, 8, 6]} />
                  <meshBasicMaterial color={jointColor} depthWrite={true} depthTest={true} />
                </mesh>
                <OutlinedCapsule radius={0.05} length={0.24} position={[0, -0.145, 0]} color={bodyColor} outlineColor={outlineColor} emissive={effEm} emissiveIntensity={effInt} roughness={roughness} metalness={metalness} toneMapped={effTone} />
                <mesh position={[0, -0.29, 0]}>
                  <sphereGeometry args={[0.055, 8, 6]} />
                  <meshStandardMaterial color={bodyColor} emissive={effEm} emissiveIntensity={effInt} roughness={roughness} depthWrite={true} depthTest={true} toneMapped={effTone} />
                </mesh>
                {arm.crown && <GoldenCrown position={[0, -0.38, 0.1]} rotation={[0.5, 0, 0.2]} scale={0.95} glow={2.0} />}
              </group>
            </group>
          ))}

          {/* NECK & HEAD */}
          <group position={[0, 0.62, 0]} rotation={[pose.headTilt, 0, 0]}>
            <OutlinedCapsule radius={0.052} length={0.09} position={[0, 0.04, 0]} color={bodyColor} outlineColor={outlineColor} emissive={effEm} emissiveIntensity={effInt} roughness={roughness} metalness={metalness} toneMapped={effTone} />
            <group position={[0, 0.25, 0.02]}>
              <mesh castShadow receiveShadow>
                <sphereGeometry args={[0.215, 16, 12]} />
                <meshStandardMaterial color={bodyColor} emissive={effEm} emissiveIntensity={effInt} roughness={roughness} metalness={metalness} depthWrite={true} depthTest={true} toneMapped={effTone} />
              </mesh>
              <mesh scale={[1.08, 1.08, 1.08]}>
                <sphereGeometry args={[0.215, 16, 12]} />
                <meshBasicMaterial color={outlineColor} side={THREE.BackSide} depthWrite={true} depthTest={true} />
              </mesh>
              {isEgo && (
                <>
                  <mesh position={[-0.075, 0.03, 0.195]}>
                    <sphereGeometry args={[0.024, 8, 6]} />
                    <meshStandardMaterial color="#FFB703" emissive="#FFB703" emissiveIntensity={2.8} depthWrite={true} depthTest={true} toneMapped={false} />
                  </mesh>
                  <mesh position={[0.075, 0.03, 0.195]}>
                    <sphereGeometry args={[0.024, 8, 6]} />
                    <meshStandardMaterial color="#FFB703" emissive="#FFB703" emissiveIntensity={2.8} depthWrite={true} depthTest={true} toneMapped={false} />
                  </mesh>
                </>
              )}
              {showCrownOnHead && <GoldenCrown position={[0, 0.215, 0]} scale={0.96} glow={1.65} />}
            </group>
          </group>
        </group>
      </group>
    </group>
  );
};

// =============================================================================
// 5. INSTANCED PARTICLE SYSTEMS
// =============================================================================

const ShatterShards: React.FC<{ frame: number }> = ({ frame }) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  const count = 96;
  const elapsed = frame - 270;
  const data = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const type = i % 4;
        const ox = type === 0 ? 7.85 : type === 1 ? 7.5 + (seededRandom(i * 1.9) - 0.5) * 2.8 : type === 2 ? 5.45 : 11.95;
        const oy = type === 0 ? 0.22 : type === 1 ? 3.1 + (seededRandom(i * 2.7) - 0.5) * 0.9 : type === 2 ? 1.95 + (seededRandom(i * 3.3) - 0.5) * 1.7 : 2.3 + (seededRandom(i * 4.1) - 0.5) * 3.6;
        const ang = seededRandom(i * 6.7) * Math.PI * 2;
        const spd = 2.6 + seededRandom(i * 7.9) * 7.2;
        return {
          ox,
          oy,
          oz: (seededRandom(i * 5.3) - 0.5) * 1.8,
          vx: Math.cos(ang) * spd + (type === 3 ? 2.4 : 0.4),
          vy: Math.abs(Math.sin(ang)) * spd * 0.85 + 2.2,
          vz: (seededRandom(i * 8.1) - 0.5) * 4.5,
          rx: seededRandom(i * 9.3) * 12,
          ry: seededRandom(i * 10.7) * 12,
          s: 0.08 + seededRandom(i * 11.9) * 0.16,
          color: new THREE.Color(type === 0 ? '#FFD166' : type === 1 ? (i % 2 === 0 ? '#00E5FF' : '#FF2A5F') : '#A8E6FF'),
        };
      }),
    []
  );

  useLayoutEffect(() => {
    const m = ref.current;
    if (!m || elapsed < 0 || elapsed > 120) return;
    const t = elapsed / FPS;
    const dObj = new THREE.Object3D();
    const fade = elapsed > 60 ? clamp01(1 - (elapsed - 60) / 60) : 1;
    for (let i = 0; i < count; i++) {
      const d = data[i];
      const ry = d.oy + d.vy * t - 4.9 * t * t;
      const y = ry < 0.06 ? 0.06 + Math.abs(ry - 0.06) * 0.28 * Math.exp(-t * 2) : ry;
      dObj.position.set(d.ox + d.vx * t * (ry < 0.06 ? 0.55 : 1), y, d.oz + d.vz * t);
      dObj.rotation.set(d.rx * t, d.ry * t, (d.rx + d.ry) * 0.5 * t);
      const sc = d.s * fade;
      dObj.scale.set(sc * 1.4, sc * 0.9, sc * 0.28);
      dObj.updateMatrix();
      m.setMatrixAt(i, dObj.matrix);
      m.setColorAt(i, d.color);
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [data, elapsed]);

  if (elapsed < 0 || elapsed > 120) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
      <octahedronGeometry args={[1, 0]} />
      <meshStandardMaterial color="#FFFFFF" emissive="#5577AA" emissiveIntensity={1.2} roughness={0.18} metalness={0.7} depthWrite={true} depthTest={true} toneMapped={false} />
    </instancedMesh>
  );
};

const StormRain: React.FC<{ frame: number }> = ({ frame }) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  const count = 140;
  const active = frame >= 255 && frame <= 812;
  const drops = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        bx: 11 + seededRandom(i * 2.1) * 26,
        by: seededRandom(i * 4.3) * 32,
        bz: -3.5 + seededRandom(i * 6.9) * 8.5,
        speed: 18 + seededRandom(i * 8.7) * 14,
        len: 0.55 + seededRandom(i * 10.1) * 0.65,
      })),
    []
  );

  useLayoutEffect(() => {
    const m = ref.current;
    if (!m || !active) return;
    const t = frame / FPS;
    const dObj = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const d = drops[i];
      dObj.position.set(d.bx - ((t * d.speed * 0.24) % 8), (((d.by - t * d.speed) % 34) + 34) % 34 - 2, d.bz);
      dObj.rotation.set(0, 0, -0.24);
      dObj.scale.set(0.022, d.len, 0.022);
      dObj.updateMatrix();
      m.setMatrixAt(i, dObj.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  }, [drops, frame, active]);

  if (!active) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial color="#A8CFFF" transparent opacity={frame > 790 ? clamp01((812 - frame) / 22) * 0.42 : 0.42} depthWrite={false} depthTest={true} />
    </instancedMesh>
  );
};

const AmbientMotes: React.FC<{ frame: number }> = ({ frame }) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  const count = 80;
  const isSunrise = frame >= 800;
  const motes = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        x: seededRandom(i * 3.7),
        y: seededRandom(i * 5.9),
        z: (seededRandom(i * 8.3) - 0.5) * 4.5,
        spd: 0.4 + seededRandom(i * 11.7) * 0.9,
        size: 0.025 + seededRandom(i * 13.3) * 0.035,
      })),
    []
  );

  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const t = frame / FPS;
    const dObj = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const p = motes[i];
      const baseX = isSunrise ? 38.0 : -3.5;
      const spanX = isSunrise ? 14.0 : 15.0;
      const baseY = isSunrise ? 28.2 : 0.4;
      const spanY = isSunrise ? 7.5 : 4.2;
      const dy = isSunrise
        ? ((p.y * spanY + t * p.spd * 0.45) % spanY) + baseY
        : (((p.y * spanY - t * p.spd * 0.35) % spanY) + spanY) % spanY + baseY;
      dObj.position.set(baseX + ((p.x * spanX + Math.sin(t * p.spd + i) * 0.5) % spanX), dy, p.z);
      dObj.scale.setScalar(p.size * (isSunrise ? 1.5 : 1.0));
      dObj.updateMatrix();
      m.setMatrixAt(i, dObj.matrix);
    }
    m.instanceMatrix.needsUpdate = true;
  }, [frame, isSunrise, motes]);

  if (frame > 270 && frame < 795) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
      <sphereGeometry args={[1, 6, 4]} />
      <meshBasicMaterial color={isSunrise ? '#FFF0A8' : '#C8D0E0'} transparent opacity={isSunrise ? 0.65 : 0.38} depthWrite={false} depthTest={true} toneMapped={false} />
    </instancedMesh>
  );
};

const AshDissolve: React.FC<{ frame: number; origin: [number, number, number] }> = ({ frame, origin }) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  const count = 110;
  const elapsed = frame - 760;
  const particles = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        ox: (seededRandom(i * 1.7) - 0.5) * 0.9,
        oy: seededRandom(i * 3.1) * 2.7,
        oz: (seededRandom(i * 4.9) - 0.5) * 0.7,
        vx: (seededRandom(i * 7.3) - 0.32) * 1.8,
        vy: 1.4 + seededRandom(i * 9.1) * 3.6,
        vz: (seededRandom(i * 11.3) - 0.5) * 1.4,
        s: 0.045 + seededRandom(i * 13.7) * 0.095,
        color: new THREE.Color(i % 3 === 0 ? '#FF5A1F' : i % 3 === 1 ? '#2A2228' : '#FFB703'),
      })),
    []
  );

  useLayoutEffect(() => {
    const m = ref.current;
    if (!m || elapsed < 0 || elapsed > 90) return;
    const t = elapsed / FPS;
    const dObj = new THREE.Object3D();
    const fade = clamp01(1 - elapsed / 82);
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      dObj.position.set(origin[0] + p.ox + p.vx * t + Math.sin(t * 4 + i) * 0.14, origin[1] + p.oy + p.vy * t, origin[2] + p.oz + p.vz * t);
      dObj.rotation.set(t * 3 + i, t * 2 + i, 0);
      dObj.scale.setScalar(p.s * fade);
      dObj.updateMatrix();
      m.setMatrixAt(i, dObj.matrix);
      m.setColorAt(i, p.color);
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [elapsed, origin, particles]);

  if (elapsed < 0 || elapsed > 90) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color="#FFFFFF" emissive="#FF5500" emissiveIntensity={1.4} depthWrite={true} depthTest={true} toneMapped={false} />
    </instancedMesh>
  );
};

const ChainSparks: React.FC<{ frame: number; origin: [number, number, number] }> = ({ frame, origin }) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  const count = 48;
  const elapsed = frame - 540;
  const sparks = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const ang = (i / count) * Math.PI * 2 + seededRandom(i) * 0.4;
        const spd = 3.2 + seededRandom(i * 4.3) * 5.8;
        return {
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd + 1.8,
          vz: (seededRandom(i * 8.1) - 0.5) * 3.8,
          s: 0.05 + seededRandom(i * 5.5) * 0.08,
          gold: i % 3 === 0,
        };
      }),
    []
  );

  useLayoutEffect(() => {
    const m = ref.current;
    if (!m || elapsed < 0 || elapsed > 45) return;
    const t = elapsed / FPS;
    const dObj = new THREE.Object3D();
    const fade = clamp01(1 - elapsed / 42);
    for (let i = 0; i < count; i++) {
      const s = sparks[i];
      dObj.position.set(origin[0] + s.vx * t, origin[1] + s.vy * t - 4.2 * t * t, origin[2] + s.vz * t);
      dObj.rotation.set(t * 9 + i, t * 6 + i, 0);
      dObj.scale.set(s.s * 2.2 * fade, s.s * 0.7 * fade, s.s * 0.7 * fade);
      dObj.updateMatrix();
      m.setMatrixAt(i, dObj.matrix);
      m.setColorAt(i, new THREE.Color(s.gold ? '#FFE066' : '#FF003C'));
    }
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [elapsed, origin, sparks]);

  if (elapsed < 0 || elapsed > 45) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color="#FFFFFF" emissive="#FF2A5F" emissiveIntensity={2.4} depthWrite={true} depthTest={true} toneMapped={false} />
    </instancedMesh>
  );
};

// =============================================================================
// 6. WORLD ARCHITECTURE & PROPS (SCENES 1-6)
// =============================================================================

const DarkDioramaRooms: React.FC<{ frame: number; assets: SharedAssets }> = ({ frame, assets }) => {
  const glassOpacity = frame < 255 ? 1.0 : frame < 270 ? clampLerp(frame, [255, 270], [1.0, 0.22]) : 0.0;
  const bestOpacity = frame >= 90 && frame < 270 ? spring({ frame: frame - 90, fps: FPS, config: { damping: 14, stiffness: 130 } }) : 0;
  const likesPop = frame >= 135 && frame < 270 ? spring({ frame: frame - 135, fps: FPS, config: { damping: 12 } }) : 0;
  const praisePop = frame >= 160 && frame < 270 ? spring({ frame: frame - 160, fps: FPS, config: { damping: 12 } }) : 0;
  const pctPop = frame >= 175 && frame < 270 ? spring({ frame: frame - 175, fps: FPS, config: { damping: 12 } }) : 0;
  const throneScale = frame < 142 ? 0 : spring({ frame: frame - 142, fps: FPS, config: { damping: 15, stiffness: 120 } });
  const mirrorScale = frame >= 195 && frame < 270 ? spring({ frame: frame - 195, fps: FPS, config: { damping: 14 } }) : 0;
  const dropRingT = frame >= 270 && frame <= 315 ? (frame - 270) / 45 : -1;
  const hover = Math.sin(frame * 0.09) * 0.07;

  return (
    <group>
      <mesh position={[3.8, -0.22, 0]} receiveShadow>
        <boxGeometry args={[17.2, 0.44, 4.6]} />
        <meshStandardMaterial map={assets.concreteTex ?? undefined} color="#232836" roughness={0.8} metalness={0.12} depthWrite={true} depthTest={true} />
      </mesh>
      <mesh position={[3.8, -0.06, 2.31]}>
        <boxGeometry args={[17.25, 0.14, 0.08]} />
        <meshStandardMaterial color="#3A4154" roughness={0.65} depthWrite={true} depthTest={true} />
      </mesh>
      <mesh position={[3.8, 2.75, -1.9]} receiveShadow>
        <boxGeometry args={[17.2, 5.5, 0.25]} />
        <meshStandardMaterial map={assets.concreteTex ?? undefined} color="#1E2332" roughness={0.82} metalness={0.1} depthWrite={true} depthTest={true} />
      </mesh>
      <mesh position={[-4.65, 2.75, 0.1]} receiveShadow>
        <boxGeometry args={[0.3, 5.5, 4.4]} />
        <meshStandardMaterial color="#151822" roughness={0.85} depthWrite={true} depthTest={true} />
      </mesh>
      <mesh position={[3.8, 0.14, -1.75]}>
        <boxGeometry args={[17.1, 0.28, 0.08]} />
        <meshStandardMaterial color="#12151E" roughness={0.7} depthWrite={true} depthTest={true} />
      </mesh>
      <mesh position={[3.2, 2.75, -1.72]}>
        <boxGeometry args={[0.42, 5.5, 0.26]} />
        <meshStandardMaterial color="#2D3344" roughness={0.75} depthWrite={true} depthTest={true} />
      </mesh>

      {/* Ceiling & Truss Beams */}
      <mesh position={[3.8, 5.55, 0.05]}>
        <boxGeometry args={[17.4, 0.24, 4.7]} />
        <meshStandardMaterial color="#12151C" roughness={0.85} depthWrite={true} depthTest={true} />
      </mesh>
      <mesh position={[3.8, 7.15, 0.05]}>
        <boxGeometry args={[17.4, 0.22, 4.7]} />
        <meshStandardMaterial color="#0D1016" roughness={0.9} depthWrite={true} depthTest={true} />
      </mesh>
      {[-2.2, 0.8, 3.8, 6.8, 9.8].map((tx, i) => (
        <group key={i} position={[tx, 6.35, -1.2]}>
          <mesh rotation={[0, 0, 0.56]}><boxGeometry args={[0.16, 1.85, 0.18]} /><meshStandardMaterial color="#262C3A" roughness={0.8} depthWrite={true} depthTest={true} /></mesh>
          <mesh rotation={[0, 0, -0.56]}><boxGeometry args={[0.16, 1.85, 0.18]} /><meshStandardMaterial color="#262C3A" roughness={0.8} depthWrite={true} depthTest={true} /></mesh>
        </group>
      ))}

      {/* Back Framed Window */}
      <group position={[-2.2, 2.8, -1.74]}>
        <mesh><boxGeometry args={[1.65, 1.85, 0.08]} /><meshStandardMaterial color="#111827" emissive="#1F3B63" emissiveIntensity={0.45} depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0, 0.94, 0.04]}><boxGeometry args={[1.82, 0.1, 0.1]} /><meshStandardMaterial color="#3B4254" depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0, -0.94, 0.04]}><boxGeometry args={[1.82, 0.1, 0.1]} /><meshStandardMaterial color="#3B4254" depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[-0.86, 0, 0.04]}><boxGeometry args={[0.1, 1.98, 0.1]} /><meshStandardMaterial color="#3B4254" depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0.86, 0, 0.04]}><boxGeometry args={[0.1, 1.98, 0.1]} /><meshStandardMaterial color="#3B4254" depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0, 0, 0.045]}><boxGeometry args={[0.07, 1.85, 0.08]} /><meshStandardMaterial color="#3B4254" depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0, 0, 0.045]}><boxGeometry args={[1.68, 0.07, 0.08]} /><meshStandardMaterial color="#3B4254" depthWrite={true} depthTest={true} /></mesh>
      </group>

      {/* Wooden Door */}
      <group position={[4.55, 0, -1.72]}>
        <mesh position={[0, 1.38, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.28, 2.76, 0.12]} />
          <meshStandardMaterial map={assets.woodDarkTex ?? undefined} color="#6E4E3B" roughness={0.78} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[0, 1.38, -0.02]}>
          <boxGeometry args={[1.44, 2.9, 0.1]} />
          <meshStandardMaterial color="#3B291F" roughness={0.85} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[0.42, 1.28, 0.09]}>
          <sphereGeometry args={[0.055, 8, 6]} />
          <meshStandardMaterial color="#FFD166" roughness={0.3} metalness={0.8} depthWrite={true} depthTest={true} />
        </mesh>
      </group>

      {/* Left Wooden Workbench */}
      <group position={[-2.05, 0, -0.7]}>
        {[-0.86, 0.86].map((lx) =>
          [-0.34, 0.34].map((lz) => (
            <mesh key={`${lx}-${lz}`} position={[lx, 0.47, lz]} castShadow receiveShadow>
              <boxGeometry args={[0.1, 0.94, 0.1]} />
              <meshStandardMaterial color="#3A281D" roughness={0.8} depthWrite={true} depthTest={true} />
            </mesh>
          ))
        )}
        <mesh position={[0, 0.96, 0]} castShadow receiveShadow>
          <boxGeometry args={[2.05, 0.08, 0.9]} />
          <meshStandardMaterial map={assets.woodDarkTex ?? undefined} color="#73503A" roughness={0.7} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[0.12, 1.008, 0.04]} rotation={[-Math.PI / 2, 0, -0.05]}>
          <planeGeometry args={[1.05, 0.62]} />
          <meshStandardMaterial map={assets.blueprintTex ?? undefined} color="#38BDF8" emissive="#0EA5E9" emissiveIntensity={frame < 120 ? 1.45 : 0.45} depthWrite={true} depthTest={true} toneMapped={false} />
        </mesh>
        <mesh position={[-0.45, 1.055, 0.08]} rotation={[0, 0.4, Math.PI / 2]}>
          <cylinderGeometry args={[0.025, 0.025, 0.48, 8]} />
          <meshStandardMaterial color="#7DD3FC" emissive="#38BDF8" emissiveIntensity={frame < 120 ? 1.8 : 0.4} depthWrite={true} depthTest={true} toneMapped={false} />
        </mesh>
        <mesh position={[0.68, 1.12, -0.15]}>
          <octahedronGeometry args={[0.11, 0]} />
          <meshStandardMaterial color="#BAE6FD" emissive="#00E5FF" emissiveIntensity={frame < 120 ? 2.0 : 0.35} depthWrite={true} depthTest={true} toneMapped={false} />
        </mesh>
      </group>

      {bestOpacity > 0.02 && (
        <group position={[-0.65, 2.75 + hover, -0.25]} scale={[bestOpacity, bestOpacity, bestOpacity]}>
          <mesh position={[0, -0.28, 0]}>
            <cylinderGeometry args={[0.56, 0.42, 0.06, 16]} />
            <meshStandardMaterial color="#FFD166" emissive="#FFB703" emissiveIntensity={1.6} transparent opacity={0.75} depthWrite={false} toneMapped={false} />
          </mesh>
          <SpriteLabel texture={assets.labelBest} position={[0, 0.06, 0]} scale={[2.35, 0.56]} opacity={bestOpacity} />
        </group>
      )}

      {throneScale > 0.01 && (
        <group position={[7.4, 0, -0.22]} scale={[throneScale, throneScale, throneScale]}>
          <mesh position={[0, 0.08, 0]} castShadow receiveShadow><boxGeometry args={[1.48, 0.16, 1.1]} /><meshStandardMaterial color="#B5892E" roughness={0.32} metalness={0.75} depthWrite={true} depthTest={true} /></mesh>
          <mesh position={[0, 0.39, 0.04]} castShadow receiveShadow><boxGeometry args={[1.22, 0.46, 0.88]} /><meshStandardMaterial color="#9B1D30" roughness={0.55} metalness={0.12} depthWrite={true} depthTest={true} /></mesh>
          <mesh position={[0, 1.48, -0.34]} castShadow receiveShadow><boxGeometry args={[1.18, 1.88, 0.22]} /><meshStandardMaterial color="#871427" roughness={0.58} metalness={0.1} depthWrite={true} depthTest={true} /></mesh>
          <mesh position={[-0.62, 1.48, -0.34]}><boxGeometry args={[0.1, 1.98, 0.26]} /><meshStandardMaterial color="#FFD166" roughness={0.28} metalness={0.82} depthWrite={true} depthTest={true} /></mesh>
          <mesh position={[0.62, 1.48, -0.34]}><boxGeometry args={[0.1, 1.98, 0.26]} /><meshStandardMaterial color="#FFD166" roughness={0.28} metalness={0.82} depthWrite={true} depthTest={true} /></mesh>
          <mesh position={[0, 2.48, -0.34]}><boxGeometry args={[1.34, 0.12, 0.26]} /><meshStandardMaterial color="#FFD166" roughness={0.28} metalness={0.82} depthWrite={true} depthTest={true} /></mesh>
          {[-0.64, 0.64].map((ax) => (
            <mesh key={ax} position={[ax, 0.82, 0.04]} castShadow><boxGeometry args={[0.16, 0.34, 0.88]} /><meshStandardMaterial color="#FFD166" roughness={0.32} metalness={0.78} depthWrite={true} depthTest={true} /></mesh>
          ))}
        </group>
      )}

      {likesPop > 0.01 && <group position={[6.15, 3.05 + hover, -0.45]} scale={[likesPop, likesPop, likesPop]}><SpriteLabel texture={assets.labelLikes} position={[0, 0, 0]} scale={[1.65, 0.56]} /></group>}
      {praisePop > 0.01 && <group position={[7.65, 3.55 - hover * 0.8, -0.55]} scale={[praisePop, praisePop, praisePop]}><SpriteLabel texture={assets.labelPraise} position={[0, 0, 0]} scale={[1.75, 0.58]} /></group>}
      {pctPop > 0.01 && <group position={[9.05, 3.0 + hover * 1.1, -0.4]} scale={[pctPop, pctPop, pctPop]}><SpriteLabel texture={assets.label100} position={[0, 0, 0]} scale={[1.45, 0.56]} /></group>}

      {mirrorScale > 0.01 && (
        <group position={[5.35, 0, 0.1]} rotation={[0, 0.38, 0]} scale={[mirrorScale, mirrorScale, mirrorScale]}>
          <mesh position={[0, 1.55, 0]}><boxGeometry args={[1.38, 3.06, 0.14]} /><meshStandardMaterial color="#FFD166" emissive="#FFB703" emissiveIntensity={0.95} roughness={0.28} metalness={0.85} depthWrite={true} depthTest={true} /></mesh>
          <mesh position={[0, 1.55, 0.08]}><planeGeometry args={[1.14, 2.78]} /><meshStandardMaterial color="#1A263A" emissive="#38BDF8" emissiveIntensity={1.15} roughness={0.1} metalness={0.9} depthWrite={true} depthTest={true} toneMapped={false} /></mesh>
          <mesh position={[0, 1.4, 0.095]}><coneGeometry args={[0.42, 1.45, 6]} /><meshBasicMaterial color="#FFD166" transparent opacity={0.78} depthWrite={false} toneMapped={false} /></mesh>
          <mesh position={[0, 2.1, 0.1]}><sphereGeometry args={[0.18, 10, 8]} /><meshBasicMaterial color="#FFFFFF" transparent opacity={0.9} depthWrite={false} toneMapped={false} /></mesh>
          <mesh position={[0, 1.62, 0.1]}><capsuleGeometry args={[0.12, 0.44, 6, 8]} /><meshBasicMaterial color="#FFFFFF" transparent opacity={0.85} depthWrite={false} toneMapped={false} /></mesh>
        </group>
      )}

      {glassOpacity > 0.02 && (
        <mesh position={[12.25, 2.75, 0.1]}>
          <boxGeometry args={[0.24, 5.5, 4.5]} />
          <meshStandardMaterial color={frame < 255 ? '#1B2030' : '#7DD3FC'} emissive={frame < 255 ? '#000000' : '#0284C7'} emissiveIntensity={frame < 255 ? 0 : 0.75} transparent={glassOpacity < 0.99} opacity={glassOpacity} roughness={frame < 255 ? 0.8 : 0.12} metalness={frame < 255 ? 0.1 : 0.65} depthWrite={glassOpacity > 0.5} depthTest={true} />
        </mesh>
      )}

      {dropRingT >= 0 && (
        <mesh position={[7.85, 0.05, 0.45]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.3 + dropRingT * 4.8, 0.55 + dropRingT * 5.2, 24]} />
          <meshBasicMaterial color="#FFD166" transparent opacity={(1 - dropRingT) * 0.9} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
};

const StaircaseAndCliff: React.FC<{ frame: number; protagonistX: number }> = ({ frame, protagonistX }) => {
  const climbers = useMemo(
    () =>
      Array.from({ length: 16 }, (_, i) => ({
        baseIdx: i * 1.15,
        speed: 0.025 + seededRandom(i * 4.1) * 0.022,
        z: -1.15 + (seededRandom(i * 7.3) - 0.5) * 0.55,
      })),
    []
  );
  const mainHolds = useMemo(
    () => Array.from({ length: 14 }, (_, i) => ({ x: 28.35 + (i / 13) * 3.15, y: 14.6 + (i / 13) * 12.6, z: -0.08 + (i % 2 === 0 ? -0.18 : 0.18) })),
    []
  );
  const bypassHolds = useMemo(
    () => Array.from({ length: 5 }, (_, i) => ({ x: 31.1 + i * 0.62, y: 25.0 + i * 0.78, z: 1.05 })),
    []
  );

  return (
    <group>
      {Array.from({ length: 20 }, (_, i) => {
        const cx = 12.4 + i * 0.78 + 0.39;
        const topY = (i + 1) * 0.7;
        const stepH = topY + 2.4;
        const lit = frame >= 330 && protagonistX >= cx - 0.45 && protagonistX <= cx + 0.95;
        const trail = frame >= 330 && protagonistX > cx - 0.25 ? clamp01(1 - (protagonistX - cx) / 5.5) * 0.85 : 0;
        const pulse = lit ? 1.8 : trail;
        return (
          <group key={i}>
            <mesh position={[cx, topY - stepH * 0.5, 0]} receiveShadow>
              <boxGeometry args={[0.8, stepH, 3.6]} />
              <meshStandardMaterial color="#1B1F2B" roughness={0.82} metalness={0.14} depthWrite={true} depthTest={true} />
            </mesh>
            <mesh position={[cx, topY + 0.015, 0]}>
              <boxGeometry args={[0.72, 0.03, 2.2]} />
              <meshStandardMaterial color={pulse > 0.1 ? '#FFE599' : '#2C3346'} emissive={pulse > 0.1 ? '#FFB703' : '#111622'} emissiveIntensity={pulse} roughness={0.4} depthWrite={true} depthTest={true} toneMapped={pulse <= 1.0} />
            </mesh>
          </group>
        );
      })}

      {frame >= 250 && frame <= 640 && climbers.map((c, i) => {
        const x = 12.6 + (((c.baseIdx + frame * c.speed) % 19.2) / 19.2) * 15.2;
        return <StickCharacter key={i} position={[x, getStairY(x), c.z]} facing={Math.PI / 2} scale={0.56} pose={getClimbPose(frame * 0.22 + i * 1.4, false)} bodyColor="#DCE2EC" outlineColor="#080A10" roughness={0.5} />;
      })}

      <mesh position={[33.0, 20.0, 0]} receiveShadow><boxGeometry args={[10.0, 16.0, 3.8]} /><meshStandardMaterial color="#131620" roughness={0.86} metalness={0.18} depthWrite={true} depthTest={true} /></mesh>
      <mesh position={[30.2, 20.8, 0]} rotation={[0, 0, -0.22]}><boxGeometry args={[4.4, 14.6, 3.7]} /><meshStandardMaterial color="#1A1F2C" roughness={0.84} metalness={0.15} depthWrite={true} depthTest={true} /></mesh>
      <mesh position={[35.4, 27.6, 0]} receiveShadow><boxGeometry args={[6.4, 0.8, 4.2]} /><meshStandardMaterial color="#232837" roughness={0.78} metalness={0.16} depthWrite={true} depthTest={true} /></mesh>

      {mainHolds.map((h, i) => (
        <mesh key={i} position={[h.x, h.y, h.z]}><boxGeometry args={[0.38, 0.14, 0.65]} /><meshStandardMaterial color="#9EA8BA" emissive="#FFD166" emissiveIntensity={frame >= 565 ? 1.1 : 0.35} roughness={0.55} depthWrite={true} depthTest={true} toneMapped={frame < 565} /></mesh>
      ))}
      {bypassHolds.map((h, i) => (
        <mesh key={`bp-${i}`} position={[h.x, h.y, h.z]}><boxGeometry args={[0.42, 0.14, 0.48]} /><meshStandardMaterial color="#FFE699" emissive="#5EEAD4" emissiveIntensity={frame >= 675 ? 1.9 : 0.65} roughness={0.35} depthWrite={true} depthTest={true} toneMapped={false} /></mesh>
      ))}

      {[
        { x: 18, y: 8, z: -12, h: 24, r: 9 },
        { x: 27, y: 12, z: -14, h: 30, r: 10 },
        { x: 35, y: 14, z: -11, h: 28, r: 8 },
      ].map((m, i) => (
        <mesh key={i} position={[m.x, m.y, m.z]}><coneGeometry args={[m.r, m.h, 5]} /><meshStandardMaterial color="#0E121B" roughness={0.95} depthWrite={true} depthTest={true} /></mesh>
      ))}
    </group>
  );
};

const SunriseWorld: React.FC<{ frame: number; assets: SharedAssets }> = ({ frame, assets }) => {
  const portalGlow = clampLerp(frame, [740, 815, 890], [0.8, 3.2, 1.5]);
  return (
    <group>
      <group position={[37.8, 28.0, 0]}>
        <mesh position={[0, 1.95, -1.2]}><boxGeometry args={[0.7, 3.9, 0.72]} /><meshStandardMaterial color="#2D313D" roughness={0.75} depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0, 1.95, 1.2]}><boxGeometry args={[0.7, 3.9, 0.72]} /><meshStandardMaterial color="#2D313D" roughness={0.75} depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0, 3.85, 0]} rotation={[0, Math.PI / 2, 0]}><torusGeometry args={[1.2, 0.34, 8, 16, Math.PI]} /><meshStandardMaterial color="#3A3F4D" roughness={0.7} depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0, 2.3, 0]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[2.1, 4.4]} />
          <meshBasicMaterial color="#FFF3C4" transparent opacity={frame >= 810 ? clampLerp(frame, [810, 875], [0.92, 0.32]) : clampLerp(frame, [740, 810], [0.35, 0.92])} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
        </mesh>
        <mesh position={[0.04, 2.3, 0]} rotation={[0, Math.PI / 2, 0]}>
          <planeGeometry args={[2.6, 5.1]} />
          <meshBasicMaterial color="#FFBF69" transparent opacity={clamp01(portalGlow * 0.16)} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
        </mesh>
      </group>

      {frame >= 740 && (
        <>
          <mesh position={[46, 30, 0]} scale={[-1, 1, 1]}>
            <sphereGeometry args={[52, 20, 14]} />
            <meshBasicMaterial map={assets.sunriseSkyTex ?? undefined} side={THREE.BackSide} fog={false} depthWrite={false} />
          </mesh>
          <mesh position={[50, 33.8, -28]}>
            <circleGeometry args={[6.2, 24]} />
            <meshBasicMaterial color="#FFF6CC" fog={false} depthWrite={false} toneMapped={false} />
          </mesh>
        </>
      )}

      <mesh position={[46.8, 27.55, 0]} receiveShadow><boxGeometry args={[18.2, 0.9, 6.2]} /><meshStandardMaterial color="#7BA66D" roughness={0.82} metalness={0.05} depthWrite={true} depthTest={true} /></mesh>
      {[39.2, 40.5, 41.8, 43.1, 44.4].map((tx, i) => (
        <mesh key={i} position={[tx, 28.015, 0.12]} receiveShadow><boxGeometry args={[0.92, 0.04, 1.45]} /><meshStandardMaterial color="#D8CBB8" roughness={0.72} depthWrite={true} depthTest={true} /></mesh>
      ))}
      {[
        { x: 43, y: 23.0, z: -12, r: 9.5, sx: 1.8, sy: 0.78, col: '#5E8C61' },
        { x: 52, y: 22.6, z: -15, r: 11.0, sx: 2.0, sy: 0.85, col: '#487556' },
        { x: 47, y: 21.8, z: -22, r: 14.5, sx: 2.4, sy: 0.95, col: '#3B6F71' },
        { x: 60, y: 22.2, z: -19, r: 13.0, sx: 2.1, sy: 0.88, col: '#698F66' },
      ].map((h, i) => (
        <mesh key={i} position={[h.x, h.y, h.z]} scale={[h.sx, h.sy, 0.8]}><sphereGeometry args={[h.r, 16, 12]} /><meshStandardMaterial color={h.col} roughness={0.9} depthWrite={true} depthTest={true} /></mesh>
      ))}

      <group position={[46.6, 28.0, -0.22]}>
        {[-0.82, 0.82].map((lx) =>
          [-0.36, 0.36].map((lz) => (
            <mesh key={`${lx}-${lz}`} position={[lx, 0.47, lz]} castShadow receiveShadow><boxGeometry args={[0.09, 0.94, 0.09]} /><meshStandardMaterial color="#8A5E3B" roughness={0.68} depthWrite={true} depthTest={true} /></mesh>
          ))
        )}
        <mesh position={[0, 0.96, 0]} castShadow receiveShadow><boxGeometry args={[1.95, 0.08, 0.94]} /><meshStandardMaterial map={assets.woodWarmTex ?? undefined} color="#C99768" roughness={0.58} depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[-0.28, 1.01, 0.08]} rotation={[-Math.PI / 2, 0, 0.06]}><planeGeometry args={[0.68, 0.46]} /><meshStandardMaterial color="#FFFDF7" roughness={0.85} depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0.42, 1.075, -0.08]} castShadow><cylinderGeometry args={[0.068, 0.06, 0.15, 10]} /><meshStandardMaterial color="#F4A261" roughness={0.42} depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0.68, 1.02, -0.24]}><cylinderGeometry args={[0.11, 0.13, 0.04, 10]} /><meshStandardMaterial color="#2D313D" roughness={0.5} depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0.68, 1.28, -0.26]} rotation={[0.12, 0, 0.15]}><cylinderGeometry args={[0.02, 0.02, 0.56, 8]} /><meshStandardMaterial color="#2D313D" roughness={0.5} depthWrite={true} depthTest={true} /></mesh>
        <mesh position={[0.56, 1.54, -0.18]} rotation={[0.25, 0, 0.55]}><coneGeometry args={[0.16, 0.22, 10]} /><meshStandardMaterial color="#FFE599" emissive="#FFBF69" emissiveIntensity={1.5} roughness={0.35} depthWrite={true} depthTest={true} toneMapped={false} /></mesh>
      </group>

      <group position={[45.28, 28.0, 0.05]}>
        <mesh position={[0, 0.54, 0]} castShadow receiveShadow><boxGeometry args={[0.62, 0.07, 0.52]} /><meshStandardMaterial color="#B58354" roughness={0.62} depthWrite={true} depthTest={true} /></mesh>
        {[-0.24, 0.24].map((lx) =>
          [-0.19, 0.19].map((lz) => (
            <mesh key={`${lx}-${lz}`} position={[lx, 0.26, lz]} castShadow><boxGeometry args={[0.065, 0.52, 0.065]} /><meshStandardMaterial color="#7C5232" roughness={0.72} depthWrite={true} depthTest={true} /></mesh>
          ))
        )}
      </group>
    </group>
  );
};

// =============================================================================
// 7. SCENE 4 HAZARDS & FX
// =============================================================================

const SabotageFX: React.FC<{
  frame: number;
  assets: SharedAssets;
  protagPos: [number, number, number];
  egoPos: [number, number, number];
}> = ({ frame, assets, protagPos, egoPos }) => {
  const b1T = clamp01((frame - 426) / 36);
  const b1X = lerp(24.8, 16.5, b1T);
  const b1Y = getStairSlopeY(b1X) + 0.58 + Math.abs(Math.sin(b1T * Math.PI * 5)) * 0.28;

  const b2T = clamp01((frame - 460) / 36);
  const b2X = lerp(25.8, 17.8, b2T);
  const b2Y = getStairSlopeY(b2X) + 1.55 + Math.sin(b2T * Math.PI) * 1.1;

  const chainTight = clampLerp(frame, [495, 508], [0, 1]);
  const shockT = frame >= 540 && frame <= 566 ? (frame - 540) / 26 : -1;

  return (
    <group>
      {frame >= 426 && frame <= 462 && (
        <group position={[b1X, b1Y, 0.22]}>
          <mesh rotation={[0, 0, frame * 0.35]} castShadow><dodecahedronGeometry args={[0.56, 0]} /><meshStandardMaterial color="#1A151D" emissive="#FF003C" emissiveIntensity={0.42} roughness={0.85} depthWrite={true} depthTest={true} /></mesh>
          <SpriteLabel texture={assets.labelFear} position={[0, 0.92, 0]} scale={[1.45, 0.44]} />
        </group>
      )}
      {frame >= 460 && frame <= 496 && (
        <group position={[b2X, b2Y, 0.28]}>
          <mesh rotation={[0, frame * 0.25, -frame * 0.4]} castShadow><dodecahedronGeometry args={[0.62, 0]} /><meshStandardMaterial color="#1A151D" emissive="#FF003C" emissiveIntensity={0.5} roughness={0.85} depthWrite={true} depthTest={true} /></mesh>
          <SpriteLabel texture={assets.labelFear} position={[0, 0.98, 0]} scale={[1.45, 0.44]} />
        </group>
      )}

      {frame >= 495 && frame < 540 && (
        <group>
          {[-0.22, 0.0, 0.22, 0.42].map((offY, idx) => {
            const p0 = new THREE.Vector3(protagPos[0], protagPos[1] + 0.95 + offY, protagPos[2]);
            const p1 = new THREE.Vector3(egoPos[0], egoPos[1] + 1.45 + (idx - 1.5) * 0.25, egoPos[2]);
            const target = p0.clone().lerp(p1, chainTight);
            const mid = p0.clone().add(target).multiplyScalar(0.5);
            const dir = target.clone().sub(p0);
            const len = Math.max(0.05, dir.length());
            const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
            return (
              <mesh key={idx} position={[mid.x, mid.y, mid.z]} quaternion={[q.x, q.y, q.z, q.w]}>
                <cylinderGeometry args={[0.04, 0.04, len, 6]} />
                <meshStandardMaterial color="#FF003C" emissive="#FF003C" emissiveIntensity={2.4} depthWrite={true} depthTest={true} toneMapped={false} />
              </mesh>
            );
          })}
          <mesh position={[protagPos[0], protagPos[1] + 1.05, protagPos[2]]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.29, 0.038, 6, 14]} />
            <meshStandardMaterial color="#FF003C" emissive="#FF003C" emissiveIntensity={2.6} depthWrite={true} depthTest={true} toneMapped={false} />
          </mesh>
          <SpriteLabel texture={assets.labelDoubt} position={[(protagPos[0] + egoPos[0]) * 0.5, (protagPos[1] + egoPos[1]) * 0.5 + 1.75, 0.2]} scale={[1.55, 0.46]} />
        </group>
      )}

      {shockT >= 0 && (
        <group position={[protagPos[0], protagPos[1] + 1.0, protagPos[2]]}>
          <mesh><sphereGeometry args={[0.4 + shockT * 4.2, 16, 12]} /><meshBasicMaterial color="#FFF3B0" transparent opacity={(1 - shockT) * 0.45} depthWrite={false} toneMapped={false} /></mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}><ringGeometry args={[0.4 + shockT * 5.0, 0.72 + shockT * 5.4, 24]} /><meshBasicMaterial color="#FFD166" transparent opacity={(1 - shockT) * 0.88} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} /></mesh>
        </group>
      )}

      {frame >= 685 && frame <= 762 && (
        <group position={[egoPos[0], egoPos[1] + 1.65, egoPos[2] + 0.15]}>
          {[0, 1, 2, 3].map((idx) => {
            if (Math.sin(frame * 1.9 + idx * 2.1) < -0.25) return null;
            const ang = (idx / 4) * Math.PI * 2 + frame * 0.18;
            return (
              <mesh key={idx} position={[Math.cos(ang) * 0.95, Math.sin(ang) * 1.05, 0]} rotation={[0, 0, ang + Math.PI / 3]}>
                <boxGeometry args={[0.045, 1.1, 0.045]} />
                <meshBasicMaterial color="#FF003C" toneMapped={false} />
              </mesh>
            );
          })}
        </group>
      )}

      <ChainSparks frame={frame} origin={[23.2, 11.1, 0.25]} />
    </group>
  );
};

// =============================================================================
// 8. MAIN WORLD TIMELINE & CAMERA
// =============================================================================

const MainWorld: React.FC<{ frame: number }> = ({ frame }) => {
  const assets = useMemo<SharedAssets>(
    () => ({
      concreteTex: createConcreteTexture(),
      woodDarkTex: createWoodTexture('#6E4E3B'),
      woodWarmTex: createWoodTexture('#C89262'),
      sunriseSkyTex: createSunriseSkyTexture(),
      blueprintTex: createBlueprintTexture(),
      labelEgo: createLabelTexture({ text: 'EGO', textColor: '#FF8FA3', strokeColor: '#09070D', fontSize: 82, width: 384, height: 128 }),
      labelBest: createLabelTexture({ text: 'ALREADY THE BEST', textColor: '#FFE599', strokeColor: '#120C04', bgColor: 'rgba(18,22,34,0.85)', borderColor: '#FFB703', fontSize: 44, width: 560, height: 128, pill: true }),
      labelLikes: createLabelTexture({ text: 'LIKES', textColor: '#7DD3FC', strokeColor: '#08121E', bgColor: 'rgba(14,28,48,0.82)', borderColor: '#00E5FF', fontSize: 58, width: 380, height: 128, pill: true }),
      labelPraise: createLabelTexture({ text: 'PRAISE', textColor: '#FFE599', strokeColor: '#1A1104', bgColor: 'rgba(38,24,14,0.82)', borderColor: '#FFB703', fontSize: 58, width: 380, height: 128, pill: true }),
      label100: createLabelTexture({ text: '100%', textColor: '#FF758F', strokeColor: '#1A060B', bgColor: 'rgba(42,12,22,0.82)', borderColor: '#FF2A5F', fontSize: 64, width: 320, height: 128, pill: true }),
      labelFear: createLabelTexture({ text: 'FEAR', textColor: '#FF4D6D', strokeColor: '#090609', bgColor: 'rgba(32,6,12,0.86)', borderColor: '#FF003C', fontSize: 66, width: 320, height: 118, pill: true }),
      labelDoubt: createLabelTexture({ text: 'DOUBT', textColor: '#FF8FA3', strokeColor: '#0A060B', bgColor: 'rgba(40,8,16,0.88)', borderColor: '#FF003C', fontSize: 62, width: 360, height: 118, pill: true }),
    }),
    []
  );

  let pX = -0.5, pY = 0, pZ = 0.38, pFacing = Math.PI / 2, pCrownHead = false, pCrownHand = false, pGlow = 0;
  let pPose: CharacterPose = NEUTRAL_POSE;

  if (frame < 120) {
    if (frame < 45) {
      pX = lerp(0.45, -1.15, frame / 45);
      pFacing = -Math.PI / 2;
      pPose = getWalkPose(frame * 0.28, 0.9);
    } else if (frame < 88) {
      pX = -1.15;
      pFacing = frame < 60 ? -Math.PI / 2 : Math.PI / 2;
      const w = Math.sin(frame * 0.25) * 0.14;
      pPose = frame < 62 ? { ...NEUTRAL_POSE, torsoLean: 0.22, lShoulderX: -0.95 + w, lElbow: -0.65, rShoulderX: -1.0 - w, rElbow: -0.65 } : { ...NEUTRAL_POSE, headTilt: -0.1, lShoulderX: -0.18, rShoulderX: -0.18 };
      pCrownHead = frame >= 75;
    } else {
      const st = clampLerp(frame, [88, 118], [0, 1]);
      pX = lerp(-1.15, -0.25, st);
      const proud: CharacterPose = { ...NEUTRAL_POSE, torsoLean: -0.12, headTilt: -0.16, lShoulderX: -0.95, lShoulderZ: -0.25, lElbow: -1.55, rShoulderX: -0.95, rShoulderZ: 0.25, rElbow: -1.55 };
      pPose = st < 0.7 ? blendPose(getWalkPose(frame * 0.25, 0.7), proud, st) : proud;
      pCrownHead = true;
    }
  } else if (frame < 255) {
    pCrownHead = true;
    if (frame < 165) {
      pX = lerp(-0.25, 7.4, (frame - 120) / 45);
      pPose = getWalkPose(frame * 0.34, 1.0);
    } else {
      const st = clampLerp(frame, [165, 180], [0, 1]);
      pX = 7.4;
      pZ = lerp(0.38, 0.08, st);
      pFacing = frame > 198 ? -Math.PI / 2 + 0.35 : Math.PI / 2;
      pPose = blendPose(NEUTRAL_POSE, { torsoLean: -0.1, headTilt: Math.sin(frame * 0.08) * 0.06 - 0.05, lShoulderX: -0.65, lShoulderZ: 0.32, lElbow: -0.85, rShoulderX: -0.65, rShoulderZ: -0.32, rElbow: -0.85, lHip: -1.45, lKnee: 1.48, rHip: -1.45, rKnee: 1.48, hipY: 0.68, hipTwist: 0 }, st);
    }
  } else if (frame < 330) {
    if (frame < 270) {
      const st = clampLerp(frame, [255, 267], [0, 1]);
      pX = lerp(7.4, 7.72, st);
      pZ = lerp(0.08, 0.42, st);
      pCrownHead = frame < 263;
      pCrownHand = frame >= 263;
      pPose = blendPose(NEUTRAL_POSE, { ...NEUTRAL_POSE, torsoLean: -0.18, rShoulderX: -2.45, rElbow: -0.25, lShoulderX: -0.6, lElbow: -0.6 }, clampLerp(frame, [261, 269], [0, 1]));
    } else if (frame < 292) {
      pX = 7.78;
      pZ = 0.42;
      pCrownHand = frame < 272;
      const slamT = clampLerp(frame, [270, 275], [0, 1]);
      const slam: CharacterPose = { ...NEUTRAL_POSE, torsoLean: 0.68, headTilt: 0.25, hipY: 0.72, lHip: -0.65, lKnee: 0.85, rHip: -0.45, rKnee: 0.65, rShoulderX: -0.55, rElbow: -0.2, lShoulderX: 0.45, lElbow: -0.5 };
      const riseT = clampLerp(frame, [280, 292], [0, 1]);
      pPose = riseT > 0 ? blendPose(slam, NEUTRAL_POSE, riseT) : blendPose(NEUTRAL_POSE, slam, slamT);
      pGlow = frame < 284 ? 1.8 * (1 - (frame - 270) / 14) : 0;
    } else {
      pX = lerp(7.78, 12.6, (frame - 292) / 38);
      pY = getStairY(pX);
      pZ = 0.32;
      pPose = getWalkPose(frame * 0.44, 1.25);
    }
  } else if (frame < 570) {
    pZ = 0.24;
    if (frame < 410) {
      pX = lerp(12.6, 18.8, (frame - 330) / 80);
      pY = getStairY(pX);
      pPose = getClimbPose(frame * 0.36, false);
    } else if (frame < 490) {
      pX = lerp(18.8, 22.8, (frame - 410) / 80);
      const jump = frame >= 432 && frame <= 450 ? Math.sin(((frame - 432) / 18) * Math.PI) * 1.65 : 0;
      pY = getStairY(pX) + jump;
      pPose = frame >= 432 && frame <= 450
        ? { ...NEUTRAL_POSE, torsoLean: 0.42, lHip: -1.15, lKnee: 1.4, rHip: -0.75, rKnee: 1.15, lShoulderX: -1.1, rShoulderX: 0.65 }
        : frame >= 468 && frame <= 484
        ? { ...NEUTRAL_POSE, torsoLean: 0.72, headTilt: 0.28, hipY: 0.56, lHip: -1.25, lKnee: 1.55, rHip: -1.05, rKnee: 1.4, lShoulderX: -1.35, lElbow: -1.1, rShoulderX: -1.35, rElbow: -1.1 }
        : getClimbPose(frame * 0.34, false);
    } else if (frame < 540) {
      pX = lerp(22.8, 23.2, clampLerp(frame, [490, 502], [0, 1]));
      pY = getStairY(pX);
      pPose = blendPose(getClimbPose(frame * 0.2, false), { ...NEUTRAL_POSE, torsoLean: 0.58, headTilt: 0.25, hipY: 0.54, lHip: -1.1, lKnee: 1.45, rHip: -0.35, rKnee: 1.65, lShoulderX: -0.7, lElbow: -0.8, rShoulderX: -0.7, rElbow: -0.8 }, clampLerp(frame, [498, 514], [0, 1]));
    } else {
      pX = lerp(23.2, 28.0, (frame - 540) / 30);
      pY = getStairY(pX);
      pPose = frame < 550 ? { ...NEUTRAL_POSE, torsoLean: -0.25, lShoulderX: -1.8, rShoulderX: -1.8, lShoulderZ: 0.65, rShoulderZ: -0.65 } : getClimbPose(frame * 0.44, false);
      pGlow = clampLerp(frame, [540, 548, 566], [3.2, 2.2, 0]);
    }
  } else if (frame < 810) {
    if (frame < 690) {
      const t = (frame - 570) / 120;
      pX = lerp(28.25, 31.3, t);
      pY = lerp(14.0, 25.0, t);
      pZ = 0.25;
      pPose = getClimbPose(frame * 0.34, true);
    } else if (frame < 760) {
      const t = (frame - 690) / 70;
      pX = lerp(31.3, 34.4, t);
      pY = lerp(25.0, 28.0, smoothstep(0, 0.85, t)) + (t > 0.35 && t < 0.72 ? Math.sin(((t - 0.35) / 0.37) * Math.PI) * 0.85 : 0);
      pZ = lerp(0.25, 1.15, smoothstep(0.0, 0.25, t)) - lerp(0, 0.85, smoothstep(0.75, 1.0, t));
      pPose = t < 0.85 ? getClimbPose(frame * 0.38, true) : NEUTRAL_POSE;
    } else {
      const wt = clampLerp(frame, [760, 810], [0, 1]);
      pX = lerp(34.4, 35.8, wt);
      pY = 28.0;
      pZ = 0.3;
      pPose = wt < 0.85 ? getWalkPose(frame * 0.24, 0.8) : NEUTRAL_POSE;
    }
  } else {
    pY = 28.0;
    if (frame < 870) {
      pX = lerp(35.8, 40.8, (frame - 810) / 60);
      pZ = 0.2;
      pPose = getWalkPose(frame * 0.25, 0.85);
    } else if (frame < 935) {
      const t = (frame - 870) / 65;
      pX = lerp(40.8, 45.28, t);
      pZ = lerp(0.2, 0.05, t);
      pPose = getWalkPose(frame * 0.23, 0.78);
    } else if (frame < 960) {
      pX = 45.28;
      pZ = 0.05;
      pPose = blendPose(NEUTRAL_POSE, { torsoLean: 0.2, headTilt: 0.22, lShoulderX: -0.78, lShoulderZ: 0.14, lElbow: -0.75, rShoulderX: -0.82, rShoulderZ: -0.14, rElbow: -0.78, lHip: -1.42, lKnee: 1.46, rHip: -1.42, rKnee: 1.46, hipY: 0.62, hipTwist: 0 }, clampLerp(frame, [935, 960], [0, 1]));
    } else {
      pX = 45.28;
      pZ = 0.05;
      const w = Math.sin(frame * 0.22) * 0.08;
      pPose = { torsoLean: 0.22, headTilt: 0.25 + Math.sin(frame * 0.07) * 0.04, lShoulderX: -0.78, lShoulderZ: 0.14, lElbow: -0.78, rShoulderX: -0.84 + w, rShoulderZ: -0.12 + w * 0.5, rElbow: -0.82 - w, lHip: -1.42, lKnee: 1.46, rHip: -1.42, rKnee: 1.46, hipY: 0.62, hipTwist: 0 };
    }
  }

  // EGO Choreography
  const eVisible = frame < 810;
  let eX = 4.2, eY = 0, eZ = 0.12, eScale = 1.15, eSpikes = 0, eCracks = 0, eAura = 0.45, eDissolve = 0, eCrownInHand = false;
  let ePose: CharacterPose = NEUTRAL_POSE;

  if (frame < 120) {
    if (frame < 75) {
      const t = clampLerp(frame, [35, 70], [0, 1]);
      eX = lerp(3.4, -0.02, t);
      ePose = t < 0.92 ? getWalkPose(frame * 0.28, 0.85) : { ...NEUTRAL_POSE, torsoLean: 0.15, rShoulderX: -1.42, rElbow: -0.45 };
      eCrownInHand = frame >= 38;
    } else {
      eX = lerp(-0.02, 0.85, clampLerp(frame, [78, 118], [0, 1]));
      ePose = { ...NEUTRAL_POSE, torsoLean: -0.08, lShoulderX: -0.35, rShoulderX: -0.35 };
    }
  } else if (frame < 270) {
    const t = clampLerp(frame, [120, 160], [0, 1]);
    eX = lerp(0.85, 9.2, t);
    const w = Math.sin(frame * 0.18) * 0.35;
    ePose = t < 0.95 ? getWalkPose(frame * 0.32, 0.95) : { ...NEUTRAL_POSE, torsoLean: -0.08, lShoulderX: -1.45 + w, lElbow: -0.35, rShoulderX: -1.3 - w, rElbow: -0.35 };
    eAura = 0.72;
  } else if (frame < 330) {
    const rt = clampLerp(frame, [270, 290], [0, 1]);
    eX = lerp(9.2, 11.2, rt);
    ePose = { ...NEUTRAL_POSE, torsoLean: -0.35 * rt, lShoulderX: -1.8, lElbow: -0.95, rShoulderX: -1.8, rElbow: -0.95 };
    eAura = 0.9;
  } else if (frame < 570) {
    eX = lerp(24.0, 26.8, clampLerp(frame, [330, 540], [0, 1]));
    eY = getStairY(eX);
    eZ = 0.1;
    eScale = 1.24;
    eSpikes = clampLerp(frame, [395, 425], [0, 1.15]);
    eAura = 1.0;
    const sw = (frame >= 420 && frame <= 434) || (frame >= 454 && frame <= 468) ? -1.9 + Math.sin(frame * 0.5) * 0.65 : -1.1;
    ePose = frame >= 540 ? { ...NEUTRAL_POSE, torsoLean: -0.42, lShoulderX: -1.5, rShoulderX: -1.5 } : { ...NEUTRAL_POSE, torsoLean: 0.22, lShoulderX: sw, lElbow: -0.45, rShoulderX: sw * 0.85, rElbow: -0.45 };
  } else if (frame < 810) {
    eX = 32.75 + (frame > 755 && frame < 775 ? Math.sin(frame * 2.8) * 0.08 : 0);
    eY = 28.0;
    eZ = 0.05;
    eScale = clampLerp(frame, [620, 690], [1.28, 1.5]);
    eSpikes = frame < 760 ? 1.25 : 1.25 * clamp01(1 - (frame - 760) / 30);
    eAura = frame < 760 ? 1.1 : clamp01(1 - (frame - 760) / 40);
    eCracks = clampLerp(frame, [752, 775], [0, 1.2]);
    eDissolve = clampLerp(frame, [762, 808], [0, 1]);
    ePose = { ...NEUTRAL_POSE, torsoLean: frame > 755 ? 0.28 : 0.1, lShoulderX: frame > 755 ? -0.9 : -1.25, lShoulderZ: 0.45, rShoulderX: frame > 755 ? -0.9 : -1.25, rShoulderZ: -0.45 };
  }

  // 9:16 Portrait Camera Path (via deterministic world inverse transform)
  let camX = -0.35, camY = 1.95, camZ = 10.6, tgtX = -0.35, tgtY = 1.65;
  if (frame < 120) {
    camX = clampLerp(frame, [0, 120], [-0.55, -0.15]);
    camY = clampLerp(frame, [0, 120], [2.05, 1.85]);
    camZ = clampLerp(frame, [0, 120], [10.8, 9.2]);
    tgtX = camX;
  } else if (frame < 255) {
    camX = clampLerp(frame, [120, 175, 255], [-0.15, 7.2, 7.6]);
    camY = clampLerp(frame, [120, 255], [1.85, 2.05]);
    camZ = clampLerp(frame, [120, 180, 255], [9.2, 10.8, 10.4]);
    tgtX = camX;
    tgtY = 1.85;
  } else if (frame < 330) {
    camX = clampLerp(frame, [255, 270, 296, 330], [7.6, 9.2, 9.0, 14.2]);
    camY = clampLerp(frame, [255, 296, 330], [2.05, 2.15, 3.2]);
    camZ = clampLerp(frame, [255, 270, 300, 330], [10.4, 12.6, 12.2, 12.4]);
    tgtX = clampLerp(frame, [255, 270, 296, 330], [7.6, 9.4, 9.2, 14.0]);
    tgtY = clampLerp(frame, [255, 296, 330], [1.85, 1.9, 2.4]);
  } else if (frame < 570) {
    camX = clampLerp(frame, [330, 410, 490, 540, 570], [14.2, 19.6, 23.6, 24.4, 28.2]);
    camY = clampLerp(frame, [330, 410, 490, 540, 570], [3.2, 7.8, 11.4, 11.8, 15.2]);
    camZ = clampLerp(frame, [330, 450, 500, 540, 570], [12.4, 14.0, 12.8, 13.6, 13.2]);
    tgtX = camX + 0.4;
    tgtY = camY - 0.6;
  } else if (frame < 810) {
    camX = clampLerp(frame, [570, 690, 745, 810], [28.2, 31.4, 33.4, 36.2]);
    camY = clampLerp(frame, [570, 690, 745, 810], [15.2, 26.8, 29.8, 29.8]);
    camZ = clampLerp(frame, [570, 690, 745, 810], [13.2, 13.8, 12.8, 11.8]);
    tgtX = camX + 0.35;
    tgtY = camY - 0.35;
  } else {
    camX = clampLerp(frame, [810, 875, 955, 1050], [36.2, 41.2, 45.6, 46.8]);
    camY = clampLerp(frame, [810, 875, 955, 1050], [29.8, 29.8, 29.7, 32.8]);
    camZ = clampLerp(frame, [810, 880, 955, 1050], [11.8, 11.4, 10.6, 21.0]);
    tgtX = clampLerp(frame, [810, 875, 955, 1050], [37.5, 41.5, 45.9, 46.6]);
    tgtY = clampLerp(frame, [810, 955, 1050], [29.4, 29.2, 29.6]);
  }

  if (frame >= 270 && frame < 285) {
    const dt = frame - 270;
    const mag = 0.58 * Math.exp(-dt * 0.24);
    camX += Math.sin(dt * 2.9) * mag;
    camY += Math.cos(dt * 3.7) * mag * 0.8;
    tgtX += Math.sin(dt * 2.9) * mag * 0.5;
  }
  if (frame >= 540 && frame < 550) {
    const dt = frame - 540;
    const mag = 0.28 * Math.exp(-dt * 0.32);
    camX += Math.sin(dt * 3.4) * mag;
    camY += Math.cos(dt * 4.1) * mag;
  }

  const { worldPos, worldQuat } = useMemo(() => {
    const eye = new THREE.Vector3(camX, camY, camZ);
    const target = new THREE.Vector3(tgtX, tgtY, 0);
    const mat = new THREE.Matrix4().lookAt(eye, target, new THREE.Vector3(0, 1, 0));
    mat.setPosition(eye);
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scl = new THREE.Vector3();
    mat.clone().invert().decompose(pos, quat, scl);
    return {
      worldPos: [pos.x, pos.y, pos.z] as [number, number, number],
      worldQuat: [quat.x, quat.y, quat.z, quat.w] as [number, number, number, number],
    };
  }, [camX, camY, camZ, tgtX, tgtY]);

  const sunMix = clampLerp(frame, [795, 845], [0, 1]);
  const bgHex = hexLerp('#0D0F14', '#FFBF69', sunMix);
  const fogHex = hexLerp('#0D0F14', '#FFD18A', sunMix);
  const lightning = [610, 665, 705, 745].reduce((acc, f) => (frame >= f && frame <= f + 8 ? Math.max(acc, Math.exp(-(frame - f) * 0.48)) : acc), 0);

  return (
    <>
      <color attach="background" args={[bgHex]} />
      <fogExp2 attach="fog" args={[fogHex, lerp(0.022, 0.0085, sunMix)]} />

      <group position={worldPos} quaternion={worldQuat}>
        <ambientLight color={hexLerp('#4C5D82', '#FFE8C2', sunMix)} intensity={lerp(0.62, 0.95, sunMix) + lightning * 1.4} />
        <hemisphereLight args={[hexLerp('#5D79A8', '#2EC4B6', sunMix), hexLerp('#141720', '#C98A4B', sunMix), lerp(0.55, 0.8, sunMix)]} />
        <directionalLight
          position={[sunMix > 0.5 ? 56 : 16, sunMix > 0.5 ? 42 : 28, 18]}
          color={hexLerp('#B6D0FF', '#FFD796', sunMix)}
          intensity={lerp(1.45, 2.55, sunMix) + lightning * 2.6}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
        />

        {frame < 840 && (
          <>
            <pointLight position={[pX - 1.2, pY + 2.4, 2.2]} color="#7DD3FC" intensity={frame < 120 ? 10 : 5} distance={14} decay={2} />
            {eVisible && <pointLight position={[eX + 0.6, eY + 2.2, 2.0]} color="#FF2A5F" intensity={14 * (1 - eDissolve)} distance={14} decay={2} />}
            <pointLight position={[37.8, 30.2, 0]} color="#FFB703" intensity={frame >= 720 ? 28 : 4} distance={18} decay={2} />
          </>
        )}
        {frame >= 780 && <pointLight position={[46.5, 31.8, 4.5]} color="#FFBF69" intensity={18 * sunMix} distance={26} decay={2} />}

        <DarkDioramaRooms frame={frame} assets={assets} />
        <StaircaseAndCliff frame={frame} protagonistX={pX} />
        <SunriseWorld frame={frame} assets={assets} />

        <StickCharacter
          position={[pX, pY, pZ]}
          facing={pFacing}
          scale={1.0}
          pose={pPose}
          bodyColor="#F8F9FA"
          outlineColor="#08090D"
          roughness={0.38}
          metalness={0.05}
          showCrownOnHead={pCrownHead}
          showCrownInHand={pCrownHand}
          protagonistGlow={pGlow}
        />

        {eVisible && (
          <StickCharacter
            position={[eX, eY, eZ]}
            facing={-Math.PI / 2}
            scale={eScale}
            pose={ePose}
            bodyColor="#241126"
            outlineColor="#09060A"
            emissive="#8F1034"
            emissiveIntensity={0.42}
            roughness={0.32}
            metalness={0.45}
            isEgo={true}
            egoSpikeIntensity={eSpikes}
            egoCrackIntensity={eCracks}
            egoAuraOpacity={eAura}
            egoDissolveProgress={eDissolve}
            showCrownInHand={eCrownInHand}
            labelTexture={assets.labelEgo}
            labelScale={[1.45, 0.48]}
          />
        )}

        <SabotageFX frame={frame} assets={assets} protagPos={[pX, pY, pZ]} egoPos={[eX, eY, eZ]} />
        <ShatterShards frame={frame} />
        <StormRain frame={frame} />
        <AmbientMotes frame={frame} />
        <AshDissolve frame={frame} origin={[32.75, 28.0, 0.05]} />
      </group>

      <EffectComposer multisampling={0}>
        <Bloom luminanceThreshold={0.85} intensity={0.65} />
        <Vignette eskil={false} offset={0.2} darkness={0.45} />
      </EffectComposer>
    </>
  );
};

// =============================================================================
// 9. ROOT EXPORTED REMOTION SCENE
// =============================================================================

export const Scene: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height, durationInFrames } = useVideoConfig();

  return (
    <div style={{ width, height, position: 'relative', overflow: 'hidden', backgroundColor: '#0D0F14' }}>
      <ThreeCanvas width={width} height={height} shadows camera={{ fov: 52, near: 0.2, far: 180, position: [0, 0, 0] }}>
        <MainWorld frame={frame} />
      </ThreeCanvas>

      {AUDIO_CUES.map((cue) => {
        const len = Math.min(cue.frames, durationInFrames - cue.from);
        if (cue.from >= durationInFrames || len < 5) return null;
        return (
          <Sequence key={cue.id} from={cue.from} durationInFrames={len} layout="none">
            <Audio src={cue.uri} volume={cue.volume} />
          </Sequence>
        );
      })}
    </div>
  );
};
