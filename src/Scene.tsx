import React, {Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {AbsoluteFill, Audio, Sequence, continueRender, delayRender, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion';
import {ThreeCanvas} from '@remotion/three';
import * as THREE from 'three';
import {advance, useThree} from '@react-three/fiber';
import {Billboard, Text} from '@react-three/drei';
import {Bloom, EffectComposer, Vignette} from '@react-three/postprocessing';

/* =========================================================
   DEFEATING EGO  |  1080x1920  |  30 fps  |  1050 frames
   Flat unlit 2.5D look, fully deterministic, no assets
   ========================================================= */

const SUPERSAMPLE = 1.5; // set to 1 if the CI render is too slow

/* ---------------- math ---------------- */
type V3 = [number, number, number];
type P2 = [number, number];
const PI = Math.PI;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const ease = (f: number, a: number, b: number) => smooth(clamp((f - a) / (b - a)));
const win = (f: number, a: number, b: number, c: number, d: number) => ease(f, a, b) * (1 - ease(f, c, d));
const kf = (f: number, xs: number[], ys: number[]) =>
  interpolate(f, xs, ys, {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
const track = (f: number, xs: number[], ys: number[]) => {
  if (f <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) {
    if (f <= xs[i]) return lerp(ys[i - 1], ys[i], ease(f, xs[i - 1], xs[i]));
  }
  return ys[ys.length - 1];
};
const rnd = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vlen = (a: V3) => Math.sqrt(dot(a, a));
const norm = (a: V3): V3 => {
  const l = vlen(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const mix3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const dirOf = (yaw: number): V3 => [Math.sin(yaw), 0, Math.cos(yaw)];
const rightOf = (yaw: number): V3 => [Math.cos(yaw), 0, -Math.sin(yaw)];
const UP: V3 = [0, 1, 0];

/* ---------------- sound effects (no music) ---------------- */
const SR = 44100;
type Synth = (t: number, n: number, lp: number) => number;
const encodeWav = (sec: number, fn: Synth, seed: number) => {
  const len = Math.floor(sec * SR);
  const buf = new Uint8Array(44 + len * 2);
  const dv = new DataView(buf.buffer);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  dv.setUint32(4, 36 + len * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, SR, true);
  dv.setUint32(28, SR * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  str(36, 'data');
  dv.setUint32(40, len * 2, true);
  let st = seed * 7919 + 1;
  let lp = 0;
  for (let i = 0; i < len; i++) {
    st = (st * 48271) % 2147483647;
    const n = st / 1073741823.5 - 1;
    lp += 0.06 * (n - lp);
    const fade = Math.min(1, i / 200, (len - i) / 200);
    dv.setInt16(44 + i * 2, clamp(fn(i / SR, n, lp) * fade, -1, 1) * 32767, true);
  }
  let bin = '';
  for (let i = 0; i < buf.length; i += 8192) {
    bin += String.fromCharCode.apply(null, Array.from(buf.subarray(i, i + 8192)));
  }
  return 'data:audio/wav;base64,' + btoa(bin);
};

const sine = (f: number, t: number) => Math.sin(2 * PI * f * t);
const decay = (t: number, k: number) => Math.exp(-t * k);
const SOUNDS: Record<string, [number, Synth]> = {
  step: [0.16, (t, n, lp) => sine(85, t) * decay(t, 32) * 0.7 + lp * decay(t, 40) * 1.6],
  whoosh: [0.55, (t, n, lp) => lp * 3.2 * Math.pow(Math.sin((PI * t) / 0.55), 2)],
  holo: [0.5, (t) => (sine(700 + 1300 * t, t) * 0.3 + sine(1760, t) * 0.12 * Math.sin(60 * t)) * decay(t, 6)],
  chime: [1.3, (t) => (sine(1046, t) + sine(1318, t) * 0.7 + sine(1568, t) * 0.5) * 0.22 * decay(t, 3.2)],
  thump: [0.45, (t, n, lp) => sine(110 - 90 * t, t) * decay(t, 11) * 0.9 + lp * decay(t, 25)],
  pop: [0.14, (t) => sine(380 + 2600 * t, t) * decay(t, 28) * 0.6],
  riser: [1.2, (t, n, lp) => (lp * 2 + sine(180 + 420 * t, t) * 0.18) * Math.pow(t / 1.2, 2)],
  slam: [1.0, (t, n, lp) => sine(75 - 35 * t, t) * decay(t, 4.5) * 0.95 + n * decay(t, 22) * 0.5 + lp * decay(t, 7) * 1.5],
  shatter: [
    1.2,
    (t, n) => {
      let v = n * decay(t, 14) * 0.45;
      for (let i = 0; i < 14; i++) {
        const s = i * 0.045;
        if (t > s) v += sine(2200 + rnd(i) * 5200, t - s) * decay(t - s, 22) * 0.13;
      }
      return v;
    },
  ],
  thunder: [2.4, (t, n, lp) => lp * 4.5 * decay(t, 1.6) * (0.65 + 0.35 * Math.sin(t * 23)) + n * decay(t, 18) * 0.35],
  rumble: [0.9, (t, n, lp) => (lp * 3.4 + sine(48, t) * 0.4) * Math.sin((PI * t) / 0.9) * (0.7 + 0.3 * Math.sin(t * 60))],
  chains: [
    0.65,
    (t, n) => {
      let v = 0;
      for (let i = 0; i < 9; i++) {
        const s = i * 0.065;
        if (t > s) v += (sine(1700 + rnd(i + 3) * 1900, t - s) * 0.18 + n * 0.12) * decay(t - s, 40);
      }
      return v;
    },
  ],
  snap: [0.6, (t, n) => n * decay(t, 30) * 0.9 + sine(2400, t) * decay(t, 9) * 0.25],
  dissolve: [1.7, (t, n, lp) => (n - lp) * 0.22 * decay(t, 2) * (0.6 + 0.4 * Math.sin(t * 90))],
  swell: [1.8, (t, n, lp) => lp * 2.6 * Math.sin((PI * t) / 1.8)],
  bird: [
    0.6,
    (t) => {
      const u = (t % 0.2) / 0.2;
      return sine(2600 + 1400 * Math.sin(PI * u), t) * Math.pow(Math.sin(PI * u), 2) * 0.18;
    },
  ],
  tick: [0.05, (t, n) => n * decay(t, 140) * 0.5],
  rain: [2.0, (t, n, lp) => (n - lp) * 0.13 + lp * 0.45],
  wind: [4.0, (t, n, lp) => lp * 0.9 * (0.6 + 0.4 * Math.sin((2 * PI * t) / 4))],
};
const wavCache = new Map<string, string>();
const sfxSrc = (name: string) => {
  let v = wavCache.get(name);
  if (!v) {
    const [sec, fn] = SOUNDS[name];
    v = encodeWav(sec, fn, name.length + name.charCodeAt(0));
    wavCache.set(name, v);
  }
  return v;
};

type Cue = [number, string, number];
const CUES: Cue[] = [
  [5, 'step', 0.5], [18, 'step', 0.5], [31, 'step', 0.5], [50, 'whoosh', 0.45], [60, 'holo', 0.35],
  [90, 'chime', 0.6], [92, 'thump', 0.5], [98, 'pop', 0.6], [120, 'step', 0.5], [134, 'whoosh', 0.4],
  [142, 'holo', 0.55], [150, 'thump', 0.45], [160, 'holo', 0.55], [176, 'holo', 0.55], [190, 'chime', 0.45],
  [232, 'riser', 0.55], [266, 'whoosh', 0.7], [275, 'slam', 0.95], [277, 'shatter', 0.85], [304, 'step', 0.5],
  [316, 'whoosh', 0.8], [338, 'step', 0.45], [348, 'step', 0.45], [351, 'thunder', 0.75], [358, 'step', 0.45],
  [368, 'step', 0.45], [378, 'step', 0.45], [388, 'step', 0.45], [397, 'whoosh', 0.7], [419, 'thump', 0.8],
  [424, 'rumble', 0.65], [428, 'whoosh', 0.55], [454, 'thump', 0.55], [461, 'rumble', 0.65], [474, 'whoosh', 0.7],
  [491, 'chains', 0.7], [503, 'riser', 0.6], [505, 'chains', 0.6], [540, 'snap', 0.95], [541, 'chime', 0.6],
  [567, 'thunder', 0.55], [586, 'step', 0.45], [606, 'thunder', 0.6], [608, 'step', 0.45], [630, 'step', 0.45],
  [652, 'step', 0.45], [674, 'thump', 0.7], [692, 'riser', 0.65], [700, 'thunder', 0.85], [712, 'whoosh', 0.55],
  [734, 'step', 0.5], [754, 'whoosh', 0.55], [766, 'dissolve', 0.75], [820, 'swell', 0.6], [866, 'chime', 0.55],
  [878, 'bird', 0.55], [900, 'step', 0.3], [914, 'step', 0.3], [928, 'step', 0.3], [942, 'step', 0.3],
  [962, 'thump', 0.3], [984, 'bird', 0.45], [992, 'tick', 0.5], [1004, 'chime', 0.35], [1018, 'tick', 0.5], [1032, 'tick', 0.5],
];

const Clip: React.FC<{from: number; dur: number; name: string; vol: number; total: number}> = ({from, dur, name, vol, total}) => {
  if (from >= total) return null;
  return (
    <Sequence layout="none" from={from} durationInFrames={Math.max(1, Math.min(dur, total - from))}>
      <Audio src={sfxSrc(name)} volume={vol} />
    </Sequence>
  );
};
const SoundFX: React.FC<{total: number}> = ({total}) => (
  <>
    {CUES.map(([from, name, vol], i) => (
      <Clip key={i} from={from} dur={Math.ceil(SOUNDS[name][0] * 30) + 1} name={name} vol={vol} total={total} />
    ))}
    {Array.from({length: 6}).map((_, i) => (
      <Clip key={'h' + i} from={i * 55} dur={55} name="rain" vol={0.1} total={total} />
    ))}
    {Array.from({length: 8}).map((_, i) => (
      <Clip key={'r' + i} from={330 + i * 60} dur={60} name="rain" vol={0.42} total={total} />
    ))}
    <Clip from={866} dur={120} name="wind" vol={0.18} total={total} />
    <Clip from={986} dur={64} name="wind" vol={0.14} total={total} />
  </>
);

/* ---------------- geometry, textures, materials ---------------- */
const BOX = new THREE.BoxGeometry(1, 1, 1);
const SPHERE = new THREE.SphereGeometry(1, 28, 20);
const PLANE = new THREE.PlaneGeometry(1, 1);
const CIRCLE = new THREE.CircleGeometry(1, 40);
const HALF_CIRCLE = new THREE.CircleGeometry(1, 40, 0, PI);
const CONE = new THREE.ConeGeometry(1, 1, 14);
const TETRA = new THREE.TetrahedronGeometry(1, 0);
const LINK = new THREE.TorusGeometry(1, 0.28, 8, 16);
const CROWN_RING = new THREE.TorusGeometry(0.17, 0.035, 10, 36);
const CROWN_LINE = new THREE.TorusGeometry(0.17, 0.056, 10, 36);
const RING = new THREE.TorusGeometry(1, 0.035, 8, 64);
const HALF_RING = new THREE.TorusGeometry(1, 0.08, 10, 40, PI);
const cylCache = new Map<number, THREE.CylinderGeometry>();
const cyl = (ratio: number) => {
  const key = Math.round(ratio * 50) / 50;
  let g = cylCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(key, 1, 1, 18, 1, true);
    cylCache.set(key, g);
  }
  return g;
};

const texCache = new Map<string, THREE.CanvasTexture>();
const canvasTex = (key: string, w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) => {
  let t = texCache.get(key);
  if (!t) {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    draw(cv.getContext('2d') as CanvasRenderingContext2D);
    t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    texCache.set(key, t);
  }
  return t;
};
const radialTex = () =>
  canvasTex('radial', 128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.65, 'rgba(255,255,255,0.14)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });
const vertTex = (key: string, stops: [number, string][]) =>
  canvasTex(key, 8, 512, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 512);
    stops.forEach(([o, col]) => g.addColorStop(o, col));
    c.fillStyle = g;
    c.fillRect(0, 0, 8, 512);
  });
const curtainTex = () => {
  const t = canvasTex('curtain', 64, 8, (c) => {
    const g = c.createLinearGradient(0, 0, 64, 0);
    g.addColorStop(0, '#020721');
    g.addColorStop(0.35, '#030925');
    g.addColorStop(0.62, '#030E29');
    g.addColorStop(0.85, '#030925');
    g.addColorStop(1, '#020721');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 8);
  });
  t.wrapS = THREE.RepeatWrapping;
  t.repeat.set(34, 1);
  return t;
};
const screenTex = (kind: 'heart' | 'stars' | 'ring') =>
  canvasTex('screen-' + kind, 512, 306, (c) => {
    c.fillStyle = 'rgba(20,70,120,0.78)';
    c.fillRect(0, 0, 512, 306);
    c.strokeStyle = '#7FF0FF';
    c.lineWidth = 9;
    c.strokeRect(6, 6, 500, 294);
    c.lineWidth = 3;
    c.strokeRect(22, 22, 468, 262);
    c.fillStyle = '#BDF8FF';
    if (kind === 'heart') {
      c.beginPath();
      c.moveTo(150, 232);
      c.bezierCurveTo(20, 140, 70, 50, 150, 108);
      c.bezierCurveTo(230, 50, 280, 140, 150, 232);
      c.fill();
      [70, 120, 95, 170].forEach((h, i) => c.fillRect(310 + i * 40, 232 - h, 26, h));
    } else if (kind === 'stars') {
      [110, 256, 402].forEach((x, k) => {
        const r = k === 1 ? 82 : 58;
        c.beginPath();
        for (let i = 0; i < 10; i++) {
          const a = (i * PI) / 5 - PI / 2;
          const rr = i % 2 ? r * 0.44 : r;
          c.lineTo(x + Math.cos(a) * rr, 150 + Math.sin(a) * rr);
        }
        c.closePath();
        c.fill();
      });
      c.fillRect(96, 250, 320, 14);
    } else {
      c.strokeStyle = '#BDF8FF';
      c.lineWidth = 30;
      c.beginPath();
      c.arc(150, 153, 82, 0, PI * 2);
      c.stroke();
      [200, 160, 185].forEach((w, i) => c.fillRect(270, 90 + i * 54, w, 24));
    }
  });

type MatExtra = {side?: THREE.Side; add?: boolean; fog?: boolean};
const matCache = new Map<string, THREE.MeshBasicMaterial>();
const flat = (c: string, o = 1, k = 1, x: MatExtra = {}) => {
  const op = Math.round(clamp(o) * 50) / 50;
  const kk = Math.round(k * 10) / 10;
  const key = `${c}|${op}|${kk}|${x.side ?? 0}|${x.add ? 1 : 0}|${x.fog === false ? 0 : 1}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({
      color: new THREE.Color(c).multiplyScalar(kk),
      transparent: op < 1 || !!x.add,
      opacity: op,
      side: x.side ?? THREE.FrontSide,
      depthWrite: op >= 1 && !x.add,
      blending: x.add ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: false,
      fog: x.fog !== false,
    });
    matCache.set(key, m);
  }
  return m;
};
const mapCache = new Map<string, THREE.MeshBasicMaterial>();
const mapped = (tex: THREE.Texture, id: string, o = 1, fog = false, k = 1) => {
  const op = Math.round(clamp(o) * 50) / 50;
  const key = `${id}|${op}|${fog}|${k}`;
  let m = mapCache.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({map: tex, color: new THREE.Color(k, k, k), transparent: true, opacity: op, depthWrite: false, toneMapped: false, fog});
    mapCache.set(key, m);
  }
  return m;
};
const glowCache = new Map<string, THREE.SpriteMaterial>();
const glowMat = (c: string, o: number, k: number) => {
  const op = Math.round(clamp(o) * 50) / 50;
  const key = `${c}|${op}|${k}`;
  let m = glowCache.get(key);
  if (!m) {
    m = new THREE.SpriteMaterial({
      map: radialTex(),
      color: new THREE.Color(c).multiplyScalar(k),
      transparent: true,
      opacity: op,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      fog: false,
    });
    glowCache.set(key, m);
  }
  return m;
};
const shadowMat = (o: number) => {
  const op = Math.round(clamp(o) * 50) / 50;
  const key = 'shadow|' + op;
  let m = mapCache.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({map: radialTex(), color: '#000000', transparent: true, opacity: op, depthWrite: false, toneMapped: false});
    mapCache.set(key, m);
  }
  return m;
};

/* ---------------- toon character material ---------------- */
type Skin = {lit: string; shade: string; line: string; rim?: string; rimAmt?: number; mottle?: number};
const HERO: Skin = {lit: '#EAECF6', shade: '#B4B7DD', line: '#10132A'};
const HERO_STORM: Skin = {lit: '#EAF0FA', shade: '#9FB3E0', line: '#0A1230'};
const HERO_SUN: Skin = {lit: '#F7EFE4', shade: '#D9A982', line: '#3A1E14'};
const EGO_SKIN: Skin = {lit: '#FF2A5F', shade: '#B0103C', line: '#2A0614', rim: '#FFB703', rimAmt: 0.9};
const EGO_RAGE: Skin = {lit: '#E0003A', shade: '#6B001C', line: '#1C0008', rim: '#FF6A00', rimAmt: 0.9};
const CROWD: Skin = {lit: '#C9D3EA', shade: '#7F8DBA', line: '#0A1230'};
const GHOST: Skin = {lit: '#5B6FAE', shade: '#33427A', line: '#161C3C'};
const GOLD: Skin = {lit: '#FFD166', shade: '#C9861F', line: '#3A2206'};
const BOULDER: Skin = {lit: '#4A76AE', shade: '#0C1B3B', line: '#05102A', rim: '#9FC2F0', rimAmt: 0.25, mottle: 0.16};

const toonCache = new Map<string, THREE.ShaderMaterial>();
const toon = (s: Skin, o = 1) => {
  const op = Math.round(clamp(o) * 50) / 50;
  const key = `${s.lit}|${s.shade}|${s.rim ?? ''}|${s.mottle ?? 0}|${op}`;
  let m = toonCache.get(key);
  if (!m) {
    m = new THREE.ShaderMaterial({
      uniforms: {
        uLit: {value: new THREE.Color(s.lit)},
        uShade: {value: new THREE.Color(s.shade)},
        uRim: {value: new THREE.Color(s.rim ?? s.lit)},
        uRimAmt: {value: s.rimAmt ?? 0},
        uMottle: {value: s.mottle ?? 0},
        uOpacity: {value: op},
      },
      vertexShader: `
        varying vec3 vN;
        varying vec3 vP;
        void main(){
          vN = normalize(normalMatrix * normal);
          vP = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        uniform vec3 uLit;
        uniform vec3 uShade;
        uniform vec3 uRim;
        uniform float uRimAmt;
        uniform float uMottle;
        uniform float uOpacity;
        varying vec3 vN;
        varying vec3 vP;
        void main(){
          vec3 n = normalize(vN);
          float d = dot(n, normalize(vec3(-0.45, 0.6, 0.65)));
          vec3 c = mix(uShade, uLit, smoothstep(0.0, 0.75, d));
          float r = pow(1.0 - clamp(n.z, 0.0, 1.0), 2.0);
          c = mix(c, uRim, clamp(r * uRimAmt, 0.0, 1.0));
          c *= 1.0 + uMottle * sin(vP.x*13.0 + vP.y*7.0) * sin(vP.y*11.0 - vP.z*9.0) * sin(vP.z*8.0 + vP.x*5.0) * 2.0;
          gl_FragColor = vec4(c, uOpacity);
        }`,
      transparent: op < 1,
      depthWrite: op >= 1,
    });
    toonCache.set(key, m);
  }
  return m;
};
const lineMat = (s: Skin, o = 1) => flat(s.line, o, 1, {side: THREE.BackSide});

/* ---------------- primitives ---------------- */
type BoxP = {p: V3; s: V3; c: string; top?: string; side?: string; o?: number; k?: number; line?: number; lc?: string; rx?: number; ry?: number; rz?: number};
const Box: React.FC<BoxP> = ({p, s, c, top, side, o = 1, k = 1, line = 0, lc = '#0A0C1C', rx = 0, ry = 0, rz = 0}) => {
  const front = flat(c, o, k);
  const mat =
    top || side
      ? [flat(side ?? c, o, k), flat(side ?? c, o, k), flat(top ?? c, o, k), flat(side ?? c, o, k), front, front]
      : front;
  return (
    <group position={p} rotation={[rx, ry, rz]}>
      <mesh geometry={BOX} material={mat} scale={s} />
      {line > 0 && <mesh geometry={BOX} material={flat(lc, o, 1, {side: THREE.BackSide})} scale={[s[0] + 2 * line, s[1] + 2 * line, s[2] + 2 * line]} />}
    </group>
  );
};
const Ball: React.FC<{p: V3; r: number | V3; c: string; o?: number; k?: number; line?: number; lc?: string}> = ({p, r, c, o = 1, k = 1, line = 0, lc = '#0A0C1C'}) => {
  const s: V3 = typeof r === 'number' ? [r, r, r] : r;
  return (
    <group position={p}>
      <mesh geometry={SPHERE} material={flat(c, o, k)} scale={s} />
      {line > 0 && <mesh geometry={SPHERE} material={flat(lc, o, 1, {side: THREE.BackSide})} scale={[s[0] + line, s[1] + line, s[2] + line]} />}
    </group>
  );
};
const Disc: React.FC<{p: V3; r: number | P2; c: string; o?: number; k?: number; half?: boolean}> = ({p, r, c, o = 1, k = 1, half}) => {
  const s: V3 = typeof r === 'number' ? [r, r, 1] : [r[0], r[1], 1];
  return <mesh geometry={half ? HALF_CIRCLE : CIRCLE} material={flat(c, o, k)} position={p} scale={s} />;
};
const Glow: React.FC<{p: V3; s: number | P2; c: string; o?: number; k?: number}> = ({p, s, c, o = 0.5, k = 1}) => (
  <sprite position={p} scale={typeof s === 'number' ? [s, s, 1] : [s[0], s[1], 1]} material={glowMat(c, o, k)} />
);
const Shadow: React.FC<{p: V3; w: number; d?: number; o?: number}> = ({p, w, d = 0.5, o = 0.55}) => (
  <mesh geometry={PLANE} material={shadowMat(o)} position={p} rotation={[-PI / 2, 0, 0]} scale={[w, d, 1]} />
);
const Seg: React.FC<{a: P2; b: P2; z: number; w: number; c: string; o?: number; k?: number}> = ({a, b, z, w, c, o = 1, k = 1}) => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  return (
    <mesh
      geometry={BOX}
      material={flat(c, o, k)}
      position={[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z]}
      rotation={[0, 0, Math.atan2(dy, dx)]}
      scale={[Math.sqrt(dx * dx + dy * dy) + w * 0.5, w, 0.02]}
    />
  );
};
const Poly: React.FC<{pts: P2[]; z: number; c: string; o?: number; k?: number}> = ({pts, z, c, o = 1, k = 1}) => {
  const key = pts.map((p) => p[0].toFixed(2) + ',' + p[1].toFixed(2)).join(';');
  const geo = useMemo(() => {
    const sh = new THREE.Shape();
    pts.forEach((p, i) => (i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1])));
    sh.closePath();
    return new THREE.ShapeGeometry(sh);
  }, [key]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <mesh geometry={geo} material={flat(c, o, k, {side: THREE.DoubleSide})} position={[0, 0, z]} />;
};
type Inst = {p: V3; s: V3; r?: V3; q?: THREE.Quaternion};
const Instances: React.FC<{items: Inst[]; geo: THREE.BufferGeometry; mat: THREE.Material}> = ({items, geo, mat}) => {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    items.forEach((it, i) => {
      o.position.set(it.p[0], it.p[1], it.p[2]);
      const r = it.r ?? [0, 0, 0];
      o.rotation.set(r[0], r[1], r[2]);
      if (it.q) o.quaternion.copy(it.q);
      o.scale.set(it.s[0], it.s[1], it.s[2]);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
  });
  if (!items.length) return null;
  return <instancedMesh ref={ref} args={[geo, mat, items.length]} frustumCulled={false} />;
};

/* ---------------- stickman rig ---------------- */
type Pose = {
  lean: number; head: number; shL: number; shR: number; elL: number; elR: number; spL: number; spR: number;
  crL: number; crR: number; hpL: number; hpR: number; knL: number; knR: number;
};
const IDLE: Pose = {lean: 0.03, head: 0, shL: 0.05, shR: 0.05, elL: 0.15, elR: 0.15, spL: 0.12, spR: 0.12, crL: 0, crR: 0, hpL: 0.02, hpR: -0.02, knL: 0.02, knR: 0.02};
const P = (p: Partial<Pose> = {}): Pose => ({...IDLE, ...p});
type Skel = {
  pelvis: V3; chest: V3; head: V3; shL: V3; elL: V3; haL: V3; shR: V3; elR: V3; haR: V3;
  hpL: V3; knL: V3; ftL: V3; toL: V3; hpR: V3; knR: V3; ftR: V3; toR: V3; fwd: V3;
};
const JOINTS = ['pelvis', 'chest', 'head', 'shL', 'elL', 'haL', 'shR', 'elR', 'haR', 'hpL', 'knL', 'ftL', 'toL', 'hpR', 'knR', 'ftR', 'toR', 'fwd'] as const;
const THIGH = 0.545;
const SHIN = 0.545;
const ANKLE = 0.06;
const TORSO = 0.75;
const NECK_LEN = 0.4;
const UPPER = 0.41;
const FORE = 0.4;
const SHW = 0.13;
const HIPW = 0.08;
const OUT = 0.03;
const HEAD_R = 0.197;

const solve = (root: V3, yaw: number, q: Pose, k = 1, hipH = 1.13): Skel => {
  const f = dirOf(yaw);
  const r = rightOf(yaw);
  const pelvis: V3 = [root[0], root[1] + hipH * k, root[2]];
  const up = add(mul(UP, Math.cos(q.lean)), mul(f, Math.sin(q.lean)));
  const tf = add(mul(f, Math.cos(q.lean)), mul(UP, -Math.sin(q.lean)));
  const chest = add(pelvis, mul(up, TORSO * k));
  const ha = q.lean - q.head;
  const head = add(chest, mul(add(mul(UP, Math.cos(ha)), mul(f, Math.sin(ha))), NECK_LEN * k));
  const arm = (side: number, sh: number, el: number, sp: number, cr: number) => {
    const s = add(add(chest, mul(up, -0.04 * k)), mul(r, side * SHW * k));
    const d1 = norm(add(add(mul(up, -Math.cos(sh)), mul(tf, Math.sin(sh))), mul(r, side * sp)));
    const e = add(s, mul(d1, UPPER * k));
    const d2 = norm(add(add(mul(up, -Math.cos(sh + el)), mul(tf, Math.sin(sh + el))), mul(r, side * (sp * 0.5 - cr))));
    return [s, e, add(e, mul(d2, FORE * k))];
  };
  const leg = (side: number, hp: number, kn: number) => {
    const h = add(pelvis, mul(r, side * HIPW * k));
    const knee = add(h, mul(add(mul(f, Math.sin(hp)), mul(UP, -Math.cos(hp))), THIGH * k));
    const foot = add(knee, mul(add(mul(f, Math.sin(hp - kn)), mul(UP, -Math.cos(hp - kn))), SHIN * k));
    return [h, knee, foot, add(foot, mul(f, 0.19 * k))];
  };
  const aL = arm(-1, q.shL, q.elL, q.spL, q.crL);
  const aR = arm(1, q.shR, q.elR, q.spR, q.crR);
  const lL = leg(-1, q.hpL, q.knL);
  const lR = leg(1, q.hpR, q.knR);
  return {
    pelvis, chest, head, shL: aL[0], elL: aL[1], haL: aL[2], shR: aR[0], elR: aR[1], haR: aR[2],
    hpL: lL[0], knL: lL[1], ftL: lL[2], toL: lL[3], hpR: lR[0], knR: lR[1], ftR: lR[2], toR: lR[3], fwd: f,
  };
};
const ik = (root: V3, target: V3, a: number, b: number, pole: V3): [V3, V3] => {
  const d = sub(target, root);
  const L = clamp(vlen(d), Math.abs(a - b) + 0.001, (a + b) * 0.999);
  const dn = norm(d);
  const x = (a * a - b * b + L * L) / (2 * L);
  const h = Math.sqrt(Math.max(0, a * a - x * x));
  const perp = norm(sub(pole, mul(dn, dot(pole, dn))));
  return [add(add(root, mul(dn, x)), mul(perp, h)), add(root, mul(dn, L))];
};
const withFeet = (s: Skel, fl: V3, fr: V3, k = 1, poleL?: V3, poleR?: V3): Skel => {
  const def = add(s.fwd, [0, 0.15, 0]);
  const [knL, ftL] = ik(s.hpL, fl, THIGH * k, SHIN * k, poleL ?? def);
  const [knR, ftR] = ik(s.hpR, fr, THIGH * k, SHIN * k, poleR ?? def);
  return {...s, knL, ftL, toL: add(ftL, mul(s.fwd, 0.19 * k)), knR, ftR, toR: add(ftR, mul(s.fwd, 0.19 * k))};
};
const withHands = (s: Skel, hl: V3 | null, hr: V3 | null, k = 1, w = 1, poleL?: V3, poleR?: V3): Skel => {
  const r: V3 = [s.fwd[2], 0, -s.fwd[0]];
  const pole = (side: number): V3 => add(add(mul(s.fwd, -1), mul(r, side * 0.7)), [0, -0.3, 0]);
  const out = {...s};
  if (hl && w > 0) {
    const [e, h] = ik(s.shL, mix3(s.haL, hl, w), UPPER * k, FORE * k, poleL ?? pole(-1));
    out.elL = e;
    out.haL = h;
  }
  if (hr && w > 0) {
    const [e, h] = ik(s.shR, mix3(s.haR, hr, w), UPPER * k, FORE * k, poleR ?? pole(1));
    out.elR = e;
    out.haR = h;
  }
  return out;
};
const mixSkel = (a: Skel, b: Skel, t: number): Skel => {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const out = {} as Skel;
  JOINTS.forEach((j) => {
    out[j] = mix3(a[j], b[j], t);
  });
  return out;
};
type Gait = {step: number; H: number; lift?: number; lean?: number; arm?: number; k?: number};
const walk = (s: number, at: (d: number) => V3, yaw: number, g: Gait): Skel => {
  const {step, H, lift = 0.11, lean = 0.06, arm = 0.45, k = 1} = g;
  const u = s / step;
  const sw = Math.cos(PI * u);
  const base = solve(at(s), yaw, P({lean, shL: -arm * sw, shR: arm * sw, elL: 0.35, elR: 0.35}), k, H - 0.02 * Math.cos(2 * PI * u));
  const r = rightOf(yaw);
  const foot = (o: number, side: number): V3 => {
    const n = Math.floor((u - o) / 2);
    const rem = u - o - 2 * n;
    const a = (2 * n + o + 0.5) * step;
    let d = a;
    let h = 0;
    if (rem > 1) {
      d = a + 2 * step * smooth(rem - 1);
      h = lift * Math.sin(PI * (rem - 1));
    }
    return add(add(at(d), mul(r, side * HIPW * k)), [0, (ANKLE + h) * k, 0]);
  };
  return withFeet(base, foot(0, -1), foot(1, 1), k);
};
const stand = (x: number, y: number, z: number, yaw: number, hipH: number, q: Pose, k = 1, fa = 0.07, fb = -0.06): Skel => {
  const f = dirOf(yaw);
  const r = rightOf(yaw);
  const s = solve([x, y, z], yaw, q, k, hipH);
  const foot = (fw: number, side: number): V3 => add(add([x, y + ANKLE * k, z], mul(f, fw * k)), mul(r, side * (HIPW + 0.02) * k));
  return withFeet(s, foot(fa, -1), foot(fb, 1), k);
};

/* ---------------- figure renderer ---------------- */
const YAXIS = new THREE.Vector3(0, 1, 0);
const Bone: React.FC<{a: V3; b: V3; ra: number; rb: number; m: THREE.Material; lm: THREE.Material; out: number}> = ({a, b, ra, rb, m, lm, out}) => {
  const d = sub(b, a);
  const L = vlen(d);
  if (L < 0.0005) return null;
  const n = norm(d);
  const q = new THREE.Quaternion().setFromUnitVectors(YAXIS, new THREE.Vector3(n[0], n[1], n[2]));
  return (
    <group position={mix3(a, b, 0.5)} quaternion={q}>
      <mesh geometry={cyl(rb / ra)} material={m} scale={[ra, L, ra]} />
      <mesh geometry={cyl((rb + out) / (ra + out))} material={lm} scale={[ra + out, L, ra + out]} />
    </group>
  );
};
const Joint: React.FC<{p: V3; r: number; m: THREE.Material; lm: THREE.Material; out: number}> = ({p, r, m, lm, out}) => (
  <group position={p}>
    <mesh geometry={SPHERE} material={m} scale={r} />
    <mesh geometry={SPHERE} material={lm} scale={r + out} />
  </group>
);
const Figure: React.FC<{s: Skel; skin: Skin; k?: number; o?: number}> = ({s, skin, k = 1, o = 1}) => {
  const m = toon(skin, o);
  const lm = lineMat(skin, o);
  const out = OUT * k;
  const bone = (a: V3, b: V3, ra: number, rb: number) => <Bone a={a} b={b} ra={ra * k} rb={rb * k} m={m} lm={lm} out={out} />;
  const ball = (p: V3, r: number) => <Joint p={p} r={r * k} m={m} lm={lm} out={out} />;
  return (
    <group>
      {bone(s.pelvis, s.chest, 0.085, 0.085)}
      {ball(s.pelvis, 0.085)}
      {ball(s.chest, 0.085)}
      {bone(s.chest, s.head, 0.045, 0.045)}
      {ball(s.head, HEAD_R)}
      {bone(s.shL, s.elL, 0.066, 0.06)}
      {bone(s.elL, s.haL, 0.06, 0.056)}
      {ball(s.shL, 0.066)}
      {ball(s.elL, 0.06)}
      {ball(s.haL, 0.074)}
      {bone(s.shR, s.elR, 0.066, 0.06)}
      {bone(s.elR, s.haR, 0.06, 0.056)}
      {ball(s.shR, 0.066)}
      {ball(s.elR, 0.06)}
      {ball(s.haR, 0.074)}
      {bone(s.hpL, s.knL, 0.07, 0.063)}
      {bone(s.knL, s.ftL, 0.063, 0.055)}
      {bone(s.ftL, s.toL, 0.058, 0.058)}
      {ball(s.hpL, 0.07)}
      {ball(s.knL, 0.063)}
      {ball(s.ftL, 0.058)}
      {ball(s.toL, 0.058)}
      {bone(s.hpR, s.knR, 0.07, 0.063)}
      {bone(s.knR, s.ftR, 0.063, 0.055)}
      {bone(s.ftR, s.toR, 0.058, 0.058)}
      {ball(s.hpR, 0.07)}
      {ball(s.knR, 0.063)}
      {ball(s.ftR, 0.058)}
      {ball(s.toR, 0.058)}
    </group>
  );
};

/* ---------------- stairs ---------------- */
const stairY = (x: number) => {
  if (x <= 12) return 0;
  if (x <= 22.5) return (x - 12) * 0.875;
  if (x <= 24) return 9.1875;
  if (x <= 29.5) return 9.1875 + (x - 24) * 0.875;
  return 14;
};
const stairPath = (z: number) => (d: number): V3 => [12 + d, stairY(12 + d), z];
const treadX = (x: number) => 12.25 + Math.round((x - 12.25) / 0.5) * 0.5;
const onTread = (x: number, z: number): V3 => [treadX(x), stairY(treadX(x)) + ANKLE, z];
const heroX = (f: number) => kf(f, [330, 410, 440, 474, 492, 512, 546, 566], [12.25, 19.8, 20.5, 21.3, 21.7, 22, 22, 24.6]);

/* ---------------- hero choreography ---------------- */
const CHAIR: V3 = [7.2, 0, -0.12];
const CHAIR_YAW = 0.72;
const CROWN_LIFT: V3 = [7.62, 2.74, 0.12];
const CROWN_FLOOR: V3 = [8.2, 0.19, 0.45];
const slamPath = (f: number): V3 =>
  f < 271 ? mix3([7.56, 2.47, 0.1], CROWN_LIFT, ease(f, 268, 271)) : mix3(CROWN_LIFT, CROWN_FLOOR, Math.pow(clamp((f - 271) / 4), 2));

const workSkel = (): Skel =>
  withHands(stand(-0.45, 0, 0.05, -1.42, 1.12, P({lean: 0.2, head: -0.2})), [-1.02, 1.2, -0.1], [-1.05, 1.18, 0.14]);

const crossArms = (s: Skel, yaw: number, w: number): Skel => {
  const f = dirOf(yaw);
  const r = rightOf(yaw);
  const hl = add(add(add(s.chest, mul(f, 0.2)), mul(r, 0.13)), [0, -0.24, 0]);
  const hr = add(add(add(s.chest, mul(f, 0.25)), mul(r, -0.13)), [0, -0.29, 0]);
  return withHands(s, hl, hr, 1, w, add(mul(r, -1), [0, -0.6, 0]), add(r, [0, -0.6, 0]));
};

const chairPt = (fw: number, side: number, y: number): V3 =>
  add(add(add(CHAIR, mul(dirOf(CHAIR_YAW), fw)), mul(rightOf(CHAIR_YAW), side)), [0, y, 0]);
const seated = (lean: number): Skel => {
  const w = clamp((0.36 - lean) / 0.49);
  let s = solve(CHAIR, CHAIR_YAW, P({lean: Math.max(lean, -0.13), head: lean > 0.2 ? 0.2 : 0.02}), 1, 0.69);
  s = withFeet(s, chairPt(0.55, -0.12, ANKLE), chairPt(0.55, 0.12, ANKLE));
  return withHands(s, mix3(chairPt(0.42, -0.14, 0.74), chairPt(0.18, -0.42, 0.92), w), mix3(chairPt(0.42, 0.14, 0.74), chairPt(0.18, 0.42, 0.92), w));
};

const heroHouse = (f: number): Skel => {
  if (f < 45) {
    const w = walk(kf(f, [0, 40], [0, 1.65]), (d) => [1.2 - d, 0, 0.05], -1.42, {step: 0.52, H: 1.1});
    return mixSkel(w, workSkel(), ease(f, 35, 45));
  }
  if (f < 108) {
    const yaw = track(f, [48, 62, 96, 106], [-1.42, 1.1, 1.1, 0.55]);
    const dip = win(f, 88, 93, 95, 102);
    const out = ease(f, 45, 52);
    const proud = ease(f, 96, 107);
    let s = stand(-0.45, 0, 0.05, yaw, 1.125 - 0.13 * dip, P({lean: lerp(0.2, 0.03, out) - 0.11 * proud, head: lerp(-0.2, 0, out) + 0.32 * proud}));
    if (out < 1) s = mixSkel(workSkel(), s, out);
    return crossArms(s, yaw, proud);
  }
  if (f < 184) {
    const x = kf(f, [108, 131, 143, 165, 178], [-0.45, 2.8, 2.95, 6.35, 7.2]);
    const z = kf(f, [108, 150, 170, 184], [0.05, 0.1, 0.25, -0.12]);
    const yaw = track(f, [108, 116, 130, 135, 141, 148, 170, 182], [0.55, 1.45, 1.45, -1.15, -1.15, 1.45, 1.45, 0.72]);
    let s = walk(x + 0.45, (d) => [-0.45 + d, 0, z], yaw, {step: 0.7, H: 1.07});
    s = mixSkel(s, stand(x, 0, z, yaw, 1.12, P({head: 0.08})), win(f, 129, 135, 141, 147));
    const proud = crossArms(stand(-0.45, 0, 0.05, 0.55, 1.125, P({lean: -0.08, head: 0.32})), 0.55, 1);
    s = mixSkel(proud, s, ease(f, 108, 118));
    return mixSkel(s, seated(-0.13), ease(f, 172, 184));
  }
  if (f < 263) {
    const lean = lerp(-0.13, 0.36, Math.max(win(f, 206, 218, 232, 244), ease(f, 253, 262)));
    return seated(lean);
  }
  if (f < 271) {
    const up = stand(7.55, 0, 0.1, 1.05, 1.13, P({lean: 0.05}));
    const s = mixSkel(seated(0.36), up, ease(f, 263, 269));
    const c = slamPath(f);
    const r = rightOf(1.05);
    return withHands(s, add(c, mul(r, -0.17)), add(c, mul(r, 0.17)), 1, ease(f, 265, 269));
  }
  if (f < 302) {
    const t = Math.pow(clamp((f - 271) / 4), 2);
    const rise = ease(f, 286, 300);
    const down = t * (1 - rise);
    const r = rightOf(1.05);
    const s = stand(7.55, 0, 0.1, 1.05, lerp(1.13, 0.7, down), P({lean: lerp(0.05, 1.1, down), head: 0.3 * down}), 1, lerp(0.07, 0.32, down), lerp(-0.06, -0.2, down));
    const c = slamPath(f);
    return withHands(s, add(c, mul(r, -0.17)), add(c, mul(r, 0.17)), 1, 1 - ease(f, 278, 286));
  }
  const yaw = track(f, [300, 310], [1.05, 1.45]);
  const d = kf(f, [302, 329], [0, 2.6]);
  const w = walk(d, (q) => [7.55 + q, 0, 0.1 + q * 0.0154], yaw, {step: 0.6, H: 1.07, lean: 0.12});
  return mixSkel(stand(7.55, 0, 0.1, yaw, 1.12, P()), w, ease(f, 302, 308));
};

const heroStairs = (f: number): Skel => {
  const x = heroX(f);
  const yaw = PI / 2;
  let s = walk(x - 12, stairPath(0.1), yaw, {step: 0.5, H: 0.9, lift: 0.2, lean: 0.24, arm: 0.75});
  if (f > 428 && f < 454) {
    const j = Math.sin((PI * (f - 428)) / 26);
    const air = solve([x, stairY(x) + 1.35 * j, 0.1], yaw, P({lean: 0.25, hpL: 1.25, hpR: 0.75, knL: 1.9, knR: 1.7, shL: 2.2, shR: 1.9, elL: 0.4, elR: 0.4}), 1, 1.0);
    s = mixSkel(s, air, win(f, 428, 433, 449, 454));
  }
  const duckW = win(f, 459, 468, 480, 490);
  if (duckW > 0) {
    let d = solve([x, stairY(x), 0.1], yaw, P({lean: 0.75, head: 0.1}), 1, 0.55);
    d = withFeet(d, onTread(x + 0.25, 0.2), onTread(x - 0.25, 0));
    d = withHands(d, [x + 0.5, stairY(x) + 1.5, 0.28], [x + 0.5, stairY(x) + 1.5, -0.08]);
    s = mixSkel(s, d, duckW);
  }
  const kneelW = ease(f, 492, 506) * (1 - ease(f, 546, 556));
  if (kneelW > 0) {
    const strain = ease(f, 526, 540);
    const rx = 21.85;
    let k = solve([rx, stairY(21.75), 0.1], yaw, P({lean: 0.62 - 0.12 * strain, head: -0.1 + 0.35 * strain, shL: -0.75, shR: 0.85, elL: 0.35, elR: 0.6, spL: 0.45, spR: 0.3}), 1, 0.55 + 0.1 * strain);
    k = withFeet(k, [22.27, stairY(22.25) + ANKLE, 0.18], k.ftR);
    k.knR = [21.75, stairY(21.75) + 0.09, 0.02];
    k.ftR = [21.33, stairY(21.25) + 0.12, 0.02];
    k.toR = [21.16, stairY(21.25) + 0.1, 0.02];
    s = mixSkel(s, k, kneelW);
  }
  const burst = win(f, 537, 542, 548, 556);
  if (burst > 0) {
    let b = solve([22, stairY(22), 0.1], yaw, P({lean: -0.2, head: 0.45, shL: 2.5, shR: -0.8, elL: 0.2, elR: 0.2, spL: 0.35, spR: 0.35}), 1, 0.98);
    b = withFeet(b, [22.25, stairY(22.25) + ANKLE, 0.18], [21.75, stairY(21.75) + ANKLE, 0.02]);
    s = mixSkel(s, b, burst);
  }
  return s;
};

const climbSkel = (f: number): Skel => {
  const y = kf(f, [570, 690, 704, 722, 748], [14, 22.4, 22.4, 23.2, 26]);
  const w = ease(f, 704, 722);
  const arc: V3 = [-0.45 * Math.sin(PI * w), 0, 0.75 * Math.sin(PI * w)];
  const u = y / 0.5 + 2 * w;
  const grip = (o: number) => {
    const n = Math.floor((u - o) / 2);
    const rem = u - o - 2 * n;
    const g = (m: number) => (2 * m + o + 0.5) * 0.5;
    return lerp(g(n), g(n + 1), smooth(clamp(rem - 1))) - u * 0.5;
  };
  const limb = (side: number, o: number, base: number): V3 => {
    const yy = y + base + grip(o);
    const a: V3 = [30.96, yy, -side * 0.14];
    const top = Math.min(yy, 28.03);
    const b: V3 = [31.65 - side * 0.26, top, top >= 27.9 ? 0.78 : 0.96];
    return add(mix3(a, b, w), mul(arc, 0.6));
  };
  const yaw = lerp(PI / 2, PI, w);
  const root = add(mix3([30.5, y, 0], [31.65, y, 1.24], w), arc);
  let s = solve(root, yaw, P({lean: 0.12, head: 0.3}), 1, 0.92);
  s = withFeet(
    s,
    limb(-1, 1, 0.2),
    limb(1, 0, 0.2),
    1,
    mix3([-1, 0.6, 0], [0.6, 0.2, 0.45], w),
    mix3([-1, 0.6, 0], [-0.6, 0.2, 0.45], w)
  );
  return withHands(
    s,
    limb(-1, 0, 2.05),
    limb(1, 1, 2.05),
    1,
    1,
    mix3([-0.5, -1, 0.6], [1, -0.6, 0.3], w),
    mix3([-0.5, -1, -0.6], [-1, -0.6, 0.3], w)
  );
};

const DOOR_A: V3 = [31.9, 28, -0.2];
const DOOR_B: V3 = [35, 28, -2.05];
const heroSummit = (f: number): Skel => {
  if (f < 746) return climbSkel(f);
  if (f < 766) {
    let m = solve([31.65, 27.35, 1.08], PI, P({lean: 0.95, head: 0.2}), 1, 0.7);
    m = withFeet(m, [31.86, 27.45, 1.0], [31.44, 27.05, 1.06]);
    m = withHands(m, [31.9, 28.04, 0.55], [31.4, 28.04, 0.55]);
    const s = mixSkel(climbSkel(Math.min(f, 748)), m, ease(f, 746, 756));
    return mixSkel(s, stand(DOOR_A[0], 28, DOOR_A[2], PI, 1.14, P()), ease(f, 756, 766));
  }
  const d = sub(DOOR_B, DOOR_A);
  const total = vlen(d);
  const goal = Math.atan2(d[0], d[2]);
  const yaw = lerp(PI, goal, ease(f, 766, 792));
  const still = stand(DOOR_A[0], 28, DOOR_A[2], yaw, 1.13, P({head: 0.12}));
  const w = walk(kf(f, [794, 858], [0, total]), (q) => add(DOOR_A, mul(norm(d), q)), yaw, {step: 0.6, H: 1.08});
  return mixSkel(still, w, ease(f, 794, 802));
};

const heroSunX = (f: number) => kf(f, [866, 950], [60, 62.5]);
const heroSun = (f: number): Skel => {
  const w = walk(heroSunX(f) - 60, (d) => [60 + d, 28, 0.1], PI / 2, {step: 0.55, H: 1.1});
  let sit = solve([62.55, 28, 0.1], 1.42, P({lean: 0.2, head: -0.12}), 1, 0.69);
  sit = withFeet(sit, [63.05, 28.06, 0.2], [63.05, 28.06, 0.02]);
  const tap = (ph: number) => (f > 974 ? 0.028 * Math.max(0, Math.sin(f * 1.9 + ph)) : 0);
  sit = withHands(sit, [63.17, 29.1 + tap(0), 0.24], [63.17, 29.1 + tap(PI), -0.02]);
  return mixSkel(w, sit, ease(f, 948, 968));
};

const hero = (f: number): Skel => (f < 330 ? heroHouse(f) : f < 570 ? heroStairs(f) : f < 866 ? heroSummit(f) : heroSun(f));

/* ---------------- ego choreography ---------------- */
type EgoState = {s: Skel; k: number; o: number; rage: number} | null;
const EK = 1.15;
const egoStartX = (f: number) => kf(f, [42, 72, 96, 104], [3.4, 0.42, 0.42, 0.65]);
const crownCarry = (f: number): V3 => {
  const a: V3 = [egoStartX(f) - 0.55, 1.95, 0.04];
  return mix3(mix3(a, [-0.45, 2.86, 0.06], ease(f, 68, 81)), [-0.45, 2.46, 0.06], ease(f, 82, 90));
};

const ego = (f: number): EgoState => {
  if (f < 42) return null;
  const ok = (s: Skel, k = EK, o = 1, rage = 0): EgoState => ({s, k, o, rage});
  if (f < 108) {
    const yaw = -1.42;
    const x = egoStartX(f);
    const d = kf(f, [42, 72, 96, 104], [0, 2.98, 2.98, 3.21]);
    let s = walk(d, (q) => [q <= 2.98 ? 3.4 - q : 0.42 + (q - 2.98), 0, 0], yaw, {step: 0.7, H: 1.07, k: EK});
    s = mixSkel(s, stand(x, 0, 0, yaw, 1.12, P({lean: 0.08}), EK), ease(f, 68, 74) * (1 - ease(f, 96, 100)));
    const c = crownCarry(f);
    const r = rightOf(yaw);
    s = withHands(s, add(c, mul(r, -0.17)), add(c, mul(r, 0.17)), EK, ease(f, 50, 60) * (1 - ease(f, 91, 100)));
    return ok(s);
  }
  if (f < 255) {
    const x = kf(f, [108, 170], [0.65, 9.25]);
    const z = track(f, [108, 118, 156, 170], [0, -1.15, -1.15, -0.5]);
    const yaw = track(f, [108, 116, 166, 176], [-1.15, 1.45, 1.45, -0.75]);
    let s = walk(x - 0.65, (d) => [0.65 + d, 0, z], yaw, {step: 0.8, H: 1.02, arm: 0.35, k: EK});
    s = mixSkel(s, stand(x, 0, z, yaw, 1.12, P(), EK), Math.max(ease(f, 168, 176), 1 - ease(f, 108, 114)));
    const wave = Math.max(win(f, 134, 138, 148, 152), win(f, 154, 158, 168, 172));
    s = withHands(s, add(s.chest, [-0.5 + 0.12 * Math.sin(f * 0.7), 0.55, 0.3]), null, EK, wave);
    const conj = win(f, 186, 193, 212, 222);
    s = withHands(s, add(s.chest, [-0.75, 0.45 + 0.05 * Math.sin(f * 0.4), -0.35]), add(s.chest, [-0.55, 0.15, -0.5]), EK, conj);
    const offer = win(f, 226, 234, 244, 254);
    s = withHands(s, add(s.chest, [-0.8, -0.1, 0.45]), add(s.chest, [-0.75, -0.2, 0.15]), EK, offer);
    return ok(s);
  }
  if (f < 330) {
    const block = ease(f, 256, 262);
    const rec = ease(f, 275, 283);
    const sulk = ease(f, 296, 312);
    const x = lerp(lerp(9.25, 9.5, block), 10.05, rec);
    const z = lerp(-0.5, -0.75, rec);
    let s = stand(x, 0, z, -0.55, 1.12 - 0.08 * sulk, P({lean: -0.3 * rec + 0.6 * sulk, head: -0.4 * sulk}), EK);
    s = withHands(s, add(s.chest, [-0.85, 0.1, 0.2]), add(s.chest, [0.8, 0.1, -0.2]), EK, block * (1 - rec));
    s = withHands(s, add(s.head, [-0.4, 0.05, 0.3]), add(s.head, [-0.2, -0.15, 0.4]), EK, rec * (1 - sulk));
    return ok(s);
  }
  if (f < 556) {
    const rage = kf(f, [397, 418], [0, 1]);
    const tx = heroX(f) - 1.15;
    if (f < 397) {
      let s = walk(tx - 12, stairPath(-0.15), PI / 2, {step: 0.5, H: 0.92, lift: 0.22, lean: 0.35, arm: 0.5, k: EK});
      const g = 0.12 * Math.sin(f * 0.6);
      s = withHands(s, add(s.chest, [0.7 + g, 0.05, 0.25]), add(s.chest, [0.7 - g, -0.12, -0.2]), EK);
      return ok(s, EK, ease(f, 336, 346), rage);
    }
    if (f < 419) {
      const t = clamp((f - 397) / 21);
      const fx = heroX(397) - 1.15;
      const x = lerp(fx, 23.45, t);
      const y = lerp(stairY(fx), 9.1875, t) + 2.7 * Math.sin(PI * t);
      const yaw = lerp(PI / 2, -1.36 + 2 * PI, ease(f, 405, 418));
      const s = solve([x, y, -0.8 * Math.sin(PI * t)], yaw, P({lean: 0.2, hpL: 1.1, hpR: 0.4, knL: 1.7, knR: 1.5, shL: 2.4, shR: 2.6, elL: 0.3, elR: 0.3, spL: 0.4, spR: 0.4}), EK, 1.0);
      return ok(s, EK, 1, rage);
    }
    const yaw = -1.36;
    if (f < 486) {
      const sh = track(f, [419, 423, 428, 450, 459, 465, 480], [1.15, 3.1, 0.7, 1.15, 3.1, 0.7, 1.15]);
      const s = stand(23.45, 9.1875, 0, yaw, 1.05, P({lean: 0.1 + (sh < 1 ? 0.25 : -0.1), shR: sh, elR: 0.4, shL: 0.5, elL: 0.7, spL: 0.4}), EK, 0.3, -0.25);
      return ok(s, EK, 1, 1);
    }
    const kb = ease(f, 540, 548);
    const s = stand(23.45 + 0.8 * kb, 9.1875, 0, yaw, 1.05, P({lean: 0.15 - 0.65 * kb, head: 0.3 * kb, shL: lerp(1.5, 2.3, kb), shR: lerp(1.35, 2.6, kb), elL: 0.25, elR: 0.25, spL: 0.3, spR: 0.3}), EK, 0.3, -0.25);
    return ok(s, EK, 1 - ease(f, 546, 556), 1);
  }
  if (f < 672 || f >= 794) return null;
  const k = track(f, [672, 678, 690, 712], [0.05, 1.15, 1.15, 1.5]);
  const yaw = track(f, [712, 740], [-1.1, 0.45]);
  const wither = ease(f, 764, 786);
  let s = stand(30.35, 25.6, -0.05, yaw, 1.08 - 0.3 * wither, P({lean: 0.2 + 0.7 * wither, head: -0.15 - 0.3 * wither, shL: 0.6, shR: 0.6, elL: 0.9, elR: 0.9, spL: 0.7, spR: 0.7}), k, 0.14, -0.14);
  const menace = win(f, 692, 700, 718, 726);
  s = withHands(s, add(s.head, [-0.5 * k, 0.25, 0.2]), add(s.head, [0.5 * k, 0.25, 0.2]), k, menace);
  const grab = win(f, 722, 734, 754, 766);
  if (grab > 0) {
    const target = hero(f).chest;
    s = withHands(s, null, target, k, grab);
  }
  const flick = f > 768 ? (Math.sin(f * 2.3) > 0 ? 1 : 0.3) * (1 - ease(f, 778, 794)) : 1;
  return ok(s, k, flick, ease(f, 698, 712));
};

/* ---------------- boulders ---------------- */
const boulder = (f: number, hit: number, spawn: number, duck: boolean): V3 | null => {
  if (f < spawn || f > hit + 26 || f >= 556) return null;
  const x = heroX(hit) + (hit - f) * 0.17;
  if (x > 23.55) return null;
  const hop = duck ? 1.95 * Math.exp(-Math.pow((f - hit) / 8, 2)) : Math.abs(Math.sin(f * 0.55)) * 0.08;
  return [x, stairY(x) + 0.45 + hop, 0.12];
};
const Boulder: React.FC<{p: V3; f: number}> = ({p, f}) => (
  <group position={p}>
    <group rotation={[0, 0, f * 0.34]}>
      <mesh geometry={SPHERE} material={toon(BOULDER)} scale={0.45} />
    </group>
    <mesh geometry={SPHERE} material={lineMat(BOULDER)} scale={0.49} />
    <group rotation={[0, 0, f * 0.34]}>
      <Seg a={[-0.28, 0.12]} b={[-0.06, 0.02]} z={0.455} w={0.022} c="#05102A" />
      <Seg a={[-0.06, 0.02]} b={[0.02, -0.18]} z={0.455} w={0.022} c="#05102A" />
      <Seg a={[-0.06, 0.02]} b={[0.17, 0.14]} z={0.455} w={0.022} c="#05102A" />
      <Seg a={[0.17, 0.14]} b={[0.27, 0.08]} z={0.455} w={0.018} c="#05102A" />
    </group>
  </group>
);

/* ---------------- crown ---------------- */
const Crown: React.FC<{p: V3; rz: number}> = ({p, rz}) => (
  <group position={p} rotation={[0.12, 0.3, rz]}>
    <mesh geometry={CROWN_RING} material={toon(GOLD)} rotation={[PI / 2, 0, 0]} />
    <mesh geometry={CROWN_LINE} material={lineMat(GOLD)} rotation={[PI / 2, 0, 0]} />
    {Array.from({length: 6}).map((_, i) => {
      const a = (i / 6) * PI * 2 + 0.3;
      const x = Math.cos(a) * 0.17;
      const z = Math.sin(a) * 0.17;
      return (
        <group key={i}>
          <mesh geometry={CONE} material={toon(GOLD)} position={[x, 0.09, z]} scale={[0.05, 0.16, 0.05]} />
          <mesh geometry={CONE} material={lineMat(GOLD)} position={[x, 0.09, z]} scale={[0.072, 0.2, 0.072]} />
          <Ball p={[x, 0.185, z]} r={0.028} c="#FFE9A8" k={2.4} />
        </group>
      );
    })}
    <Glow p={[0, 0.05, 0]} s={1.1} c="#FFD166" o={0.4} />
  </group>
);
const crownState = (f: number, h: Skel): {p: V3; rz: number} | null => {
  if (f < 60 || f >= 277) return null;
  if (f < 90) return {p: crownCarry(f), rz: 0};
  const onHead = add(h.head, [0, 0.19, 0]);
  if (f < 268) return {p: onHead, rz: 0};
  if (f < 271) return {p: mix3(onHead, CROWN_LIFT, ease(f, 268, 271)), rz: -0.2 * ease(f, 268, 271)};
  return {p: slamPath(f), rz: -0.2 - (f - 271) * 0.12};
};

/* ---------------- camera ---------------- */
type Cam = {pos: V3; look: V3};
const view = (lx: number, ly: number, lz: number, d: number, yawDeg: number, elevDeg: number): Cam => {
  const a = (yawDeg * PI) / 180;
  const e = (elevDeg * PI) / 180;
  return {pos: [lx + Math.sin(a) * d, ly + Math.tan(e) * d, lz + Math.cos(a) * d], look: [lx, ly, lz]};
};
const col = (rows: number[][], i: number) => rows.map((r) => r[i]);
const HOUSE_CAM = [
  [0, -0.25, 2.27, 20, 0], [44, -0.4, 2.27, 19.2, 0], [76, -0.15, 2.35, 18.4, 0], [94, -0.08, 2.55, 15.2, 0],
  [108, -0.05, 2.55, 15.6, 0], [134, 2.6, 2.3, 19.4, 6], [150, 5, 2.3, 19.8, 10], [182, 7.9, 2.3, 19.6, 12],
  [254, 8, 2.3, 19, 12], [267, 7.75, 1.9, 13.8, 8], [282, 7.9, 1.75, 13, 6], [298, 8.5, 2.2, 18.4, 8],
  [316, 9.1, 2.2, 18, 5], [330, 10.2, 2, 11, 0],
];
const SUMMIT_CAM = [
  [690, 30.9, 24.9, 0, 19, -20, 4], [722, 31.2, 25.6, 0.3, 18.5, -28, 5], [744, 31.5, 27.3, 0.3, 18, -30, 8],
  [762, 31.8, 28.9, 0, 17, -28, 10], [778, 32, 28.8, -0.2, 19, -16, 8], [796, 32.6, 29, -0.5, 18, -10, 7],
  [820, 34.2, 29.6, -1.5, 14.5, -4, 5], [845, 34.9, 29.6, -1.7, 9.5, 0, 3], [866, 35, 29.6, -1.7, 3.6, 0, 2],
];
const actOf = (f: number) => (f < 330 ? 0 : f < 570 ? 1 : f < 866 ? 2 : 3);
const ACT_RANGE: P2[] = [[0, 329], [330, 569], [570, 865], [866, 1049]];
const rawCam = (f: number, act: number): Cam => {
  if (act === 0) {
    const t = col(HOUSE_CAM, 0);
    return view(kf(f, t, col(HOUSE_CAM, 1)), kf(f, t, col(HOUSE_CAM, 2)), 0, kf(f, t, col(HOUSE_CAM, 3)), kf(f, t, col(HOUSE_CAM, 4)), 6);
  }
  if (act === 1) {
    const x = heroX(f);
    const lx = x + kf(f, [330, 396, 418, 484, 504, 540, 566], [0.7, 0.7, 1.45, 1.3, 0.75, 0.75, 1]) - (1 - ease(f, 330, 348)) * 1.5;
    const d = kf(f, [330, 410, 486, 506, 538, 552], [22, 24, 23.5, 19.5, 18.5, 23]);
    return view(lx, stairY(x) + 2.1, 0, d, -8, 8);
  }
  if (act === 2) {
    const follow = view(31, kf(f, [570, 690, 704, 722, 748], [14, 22.4, 22.4, 23.2, 26]) + 2.1, 0, 21, -6, 6);
    const t = col(SUMMIT_CAM, 0);
    const c = (i: number) => kf(f, t, col(SUMMIT_CAM, i));
    const key = view(c(1), c(2), c(3), c(4), c(5), c(6));
    const w = ease(f, 676, 696);
    return {pos: mix3(follow.pos, key.pos, w), look: mix3(follow.look, key.look, w)};
  }
  const a = view(heroSunX(f) + 0.75, 29.8, 0, 17, 0, 5);
  const b = view(63, 30.7, 0, 33, 3, 7);
  const w = ease(f, 930, 1049);
  return {pos: mix3(a.pos, b.pos, w), look: mix3(a.look, b.look, w)};
};
const SHAKES: V3[] = [[275, 16, 0.24], [440, 10, 0.1], [474, 14, 0.2], [540, 16, 0.24], [690, 18, 0.1]];
const cameraAt = (f: number): Cam => {
  const act = actOf(f);
  let pos: V3 = [0, 0, 0];
  let look: V3 = [0, 0, 0];
  [-6, -3, 0, 3, 6].forEach((o) => {
    const c = rawCam(clamp(f + o, ACT_RANGE[act][0], ACT_RANGE[act][1]), act);
    pos = add(pos, mul(c.pos, 0.2));
    look = add(look, mul(c.look, 0.2));
  });
  let dx = act === 1 ? Math.sin(f * 1.7) * 0.018 : 0;
  let dy = act === 1 ? Math.cos(f * 2.3) * 0.018 : 0;
  SHAKES.forEach(([s, dur, amp]) => {
    if (f >= s && f < s + dur) {
      const a = amp * Math.pow(1 - (f - s) / dur, 2);
      dx += a * Math.sin(f * 12.9);
      dy += a * Math.cos(f * 17.7);
    }
  });
  return {pos: add(pos, [dx, dy, 0]), look: add(look, [dx, dy, 0])};
};
const CameraRig: React.FC<{f: number}> = ({f}) => {
  const camera = useThree((s) => s.camera);
  const c = cameraAt(f);
  camera.position.set(c.pos[0], c.pos[1], c.pos[2]);
  camera.lookAt(c.look[0], c.look[1], c.look[2]);
  camera.updateMatrixWorld();
  return null;
};

/* ---------------- rain ---------------- */
const Rain: React.FC<{f: number; c: V3; w: number; h: number; n: number; o?: number; floor?: number}> = ({f, c, w, h, n, o = 0.35, floor}) => {
  const items: Inst[] = [];
  for (let i = 0; i < n; i++) {
    const speed = 0.42 + rnd(i + 5) * 0.2;
    const fall = (((rnd(i) * h - f * speed) % h) + h) % h;
    let x = c[0] + (rnd(i + 1) - 0.5) * w - (h - fall) * 0.14;
    const y = c[1] - h / 2 + fall;
    if (floor !== undefined && y < floor) x = 10000;
    items.push({p: [x, y, c[2] + (rnd(i + 2) - 0.5) * 7], s: [0.012, 0.22 + rnd(i + 3) * 0.3, 0.012], r: [0, 0, -0.16]});
  }
  return <Instances items={items} geo={BOX} mat={flat('#8AA0C8', o)} />;
};

/* ---------------- house set ---------------- */
const Door: React.FC<{x: number; z: number}> = ({x, z}) => (
  <group position={[x, 0, z]}>
    <Box p={[0, 1.375, 0]} s={[1.19, 2.75, 0.06]} c="#9C6E4F" line={0.04} lc="#241510" />
    {[1.98, 0.76].map((y) => (
      <group key={y}>
        <Box p={[0, y, 0.035]} s={[0.82, 0.98, 0.02]} c="#6F4A35" />
        <Box p={[0.02, y - 0.02, 0.05]} s={[0.72, 0.88, 0.02]} c="#8A5F44" />
      </group>
    ))}
    <Ball p={[-0.42, 1.34, 0.09]} r={0.065} c="#E8B84A" line={0.018} lc="#241510" />
  </group>
);
const Window4: React.FC<{x: number; y: number; z: number; f: number}> = ({x, y, z, f}) => (
  <group position={[x, y, z]}>
    <Box p={[0, 0, 0]} s={[1.26, 1.52, 0.07]} c="#39414F" line={0.035} />
    {[-0.29, 0.29].map((px) =>
      [-0.355, 0.355].map((py) => <Box key={px + ':' + py} p={[px, py, 0.045]} s={[0.51, 0.65, 0.01]} c="#0C1422" />)
    )}
    {Array.from({length: 14}).map((_, i) => {
      const yy = 0.62 - ((rnd(i) * 1.24 + f * 0.05) % 1.24);
      return <Box key={i} p={[-0.5 + rnd(i + 9) * 1.0, yy, 0.056]} s={[0.008, 0.11, 0.005]} c="#41516E" rz={-0.14} />;
    })}
    <Box p={[0, -0.8, 0.08]} s={[1.38, 0.09, 0.2]} c="#4A5262" />
  </group>
);
const Workbench: React.FC<{f: number}> = ({f}) => (
  <group>
    <Shadow p={[-1.62, 0.005, -0.75]} w={2.4} d={1.1} />
    <Box p={[-1.62, 0.94, -0.75]} s={[1.7, 0.1, 0.8]} c="#82573C" top="#9A6B4B" line={0.025} lc="#1E120C" />
    <Box p={[-1.62, 0.82, -0.75]} s={[1.56, 0.14, 0.7]} c="#6A4430" />
    {[-2.36, -0.88].map((x) => (
      <Box key={x} p={[x, 0.45, -0.75]} s={[0.11, 0.9, 0.6]} c="#6A4430" line={0.02} lc="#1E120C" />
    ))}
    <Box p={[-1.62, 0.28, -0.75]} s={[1.5, 0.07, 0.6]} c="#5A3928" />
    <Box p={[-2.2, 1.11, -0.62]} s={[0.42, 0.24, 0.3]} c="#B23A36" line={0.022} />
    <Box p={[-2.2, 1.26, -0.62]} s={[0.2, 0.05, 0.06]} c="#2C2C34" />
    <group position={[-1.98, 1.5, -1.0]} rotation={[-0.2, 0.15, 0.12]}>
      <Box p={[0, 0, 0]} s={[0.7, 0.52, 0.04]} c="#123A6B" line={0.02} />
      {[-0.14, 0, 0.14].map((y) => (
        <Box key={y} p={[0, y, 0.028]} s={[0.58, 0.012, 0.005]} c="#6FE3FF" k={1.6} />
      ))}
      {[-0.2, 0.02, 0.2].map((x) => (
        <Box key={x} p={[x, 0, 0.028]} s={[0.012, 0.4, 0.005]} c="#6FE3FF" k={1.6} />
      ))}
      <Box p={[0.04, 0.02, 0.032]} s={[0.24, 0.012, 0.005]} c="#C9FAFF" k={2} rz={0.6} />
    </group>
    <Box p={[-1.35, 1.01, -0.55]} s={[0.36, 0.035, 0.06]} c="#AEB6C8" rz={0.05} line={0.012} />
    <Box p={[-1.06, 1.01, -0.68]} s={[0.22, 0.04, 0.06]} c="#E2A83E" line={0.012} />
    <group position={[-1.3, 1.78, -0.8]} rotation={[f * 0.02, f * 0.035, 0]}>
      <mesh scale={0.2}>
        <icosahedronGeometry args={[1, 0]} />
        <meshBasicMaterial color={[0.45, 1.6, 2.0]} wireframe toneMapped={false} />
      </mesh>
    </group>
    <Glow p={[-1.55, 1.55, -0.7]} s={2.4} c="#2E9BFF" o={0.3} />
  </group>
);
const Throne: React.FC<{f: number; fps: number}> = ({f, fps}) => {
  if (f < 150) return null;
  const sc = spring({frame: f - 150, fps, config: {damping: 11, mass: 0.6}});
  const lc = '#1C0710';
  return (
    <group position={CHAIR} rotation={[0, CHAIR_YAW, 0]} scale={[sc, sc, sc]}>
      <Box p={[0, 0.53, -0.02]} s={[0.82, 0.18, 0.68]} c="#9B1D30" top="#B92B41" side="#76111F" line={0.028} lc={lc} />
      <Box p={[0, 1.26, -0.36]} s={[0.86, 1.34, 0.13]} c="#9B1D30" top="#B92B41" side="#76111F" line={0.028} lc={lc} />
      <Ball p={[0, 1.93, -0.36]} r={[0.43, 0.24, 0.065]} c="#9B1D30" line={0.028} lc={lc} />
      <Box p={[0, 1.3, -0.29]} s={[0.6, 0.98, 0.02]} c="#82162A" />
      {[-0.45, 0.45].map((x) => (
        <group key={x}>
          <Box p={[x, 0.84, -0.02]} s={[0.12, 0.09, 0.68]} c="#E5B13F" top="#FFD166" line={0.022} lc={lc} />
          <Box p={[x, 0.65, 0.24]} s={[0.08, 0.3, 0.08]} c="#C9922A" line={0.018} lc={lc} />
          <Box p={[x, 0.23, 0.26]} s={[0.1, 0.46, 0.1]} c="#C9922A" line={0.022} lc={lc} />
          <Box p={[x, 0.23, -0.34]} s={[0.1, 0.46, 0.1]} c="#A87618" line={0.022} lc={lc} />
          <Ball p={[x, 2.02, -0.36]} r={0.075} c="#FFD166" line={0.02} lc={lc} />
        </group>
      ))}
      <Glow p={[0, 1.2, -0.2]} s={2.2} c="#FF2A5F" o={0.18} />
    </group>
  );
};
const Mirror: React.FC<{f: number; fps: number}> = ({f, fps}) => {
  if (f < 190 || f >= 277) return null;
  const sc = spring({frame: f - 190, fps, config: {damping: 14}});
  const x = 7.3;
  const z = -1.74;
  const wav = (i: number) => Math.sin(f * 0.18 + i * 1.3) * 0.07;
  const cape: P2[] = [
    [x - 0.2, 2.18], [x + 0.2, 2.18], [x + 0.42 + wav(1), 1.45], [x + 0.54 + wav(2), 0.52 + wav(3)],
    [x + 0.24, 0.68 + wav(4)], [x, 0.48 + wav(5)], [x - 0.25, 0.7 + wav(6)], [x - 0.54 - wav(2), 0.5 + wav(7)], [x - 0.42 - wav(1), 1.45],
  ];
  const ghost = crossArms(stand(x, 0.3, 0, 0, 1.13, P({head: 0.3, lean: -0.08})), 0, 1);
  return (
    <group position={[x, 0, 0]} scale={[sc, sc, 1]}>
      <group position={[-x, 0, 0]}>
        <Box p={[x, 1.32, z - 0.02]} s={[1.42, 2.36, 0.04]} c="#E5B13F" line={0.035} lc="#3A2206" />
        <Disc p={[x, 2.5, z + 0.002]} r={0.71} c="#E5B13F" half />
        <Box p={[x, 1.32, z + 0.02]} s={[1.18, 2.2, 0.02]} c="#22315F" />
        <Disc p={[x, 2.42, z + 0.035]} r={0.59} c="#22315F" half />
        <Poly pts={cape} z={z + 0.05} c="#FFC24A" />
        <group position={[0, 0, z + 0.08]} scale={[1, 1, 0.1]}>
          <Figure s={ghost} skin={GHOST} />
        </group>
        <Seg a={[x - 0.45, 1.9]} b={[x - 0.15, 2.55]} z={z + 0.12} w={0.05} c="#CFE0FF" o={0.35} />
        <Glow p={[x, 1.6, z + 0.2]} s={[2.6, 3.6]} c="#FFD166" o={0.28} />
      </group>
    </group>
  );
};
const SCREENS: {x: number; y: number; start: number; kind: 'heart' | 'stars' | 'ring'}[] = [
  {x: 6.1, y: 3.35, start: 142, kind: 'heart'},
  {x: 7.75, y: 3.82, start: 160, kind: 'stars'},
  {x: 9.3, y: 3.66, start: 176, kind: 'ring'},
];
const Holograms: React.FC<{f: number; fps: number}> = ({f, fps}) => (
  <>
    {SCREENS.map((s, i) => {
      if (f < s.start || f >= 277) return null;
      const sc = spring({frame: f - s.start, fps, config: {damping: 10, mass: 0.5}});
      const bob = Math.sin(f * 0.09 + i * 2) * 0.05;
      return (
        <group key={i} position={[s.x, s.y + bob, -0.9]}>
          <mesh geometry={PLANE} material={mapped(screenTex(s.kind), s.kind, 0.94)} scale={[1.14 * sc, 0.68 * sc, 1]} />
          <Glow p={[0, 0, -0.05]} s={[2.1, 1.5]} c="#4FE6FF" o={0.3} />
        </group>
      );
    })}
  </>
);
const Outside: React.FC<{f: number}> = ({f}) => (
  <group>
    <Box p={[9.6, 2.1, -3.3]} s={[3.4, 4.6, 0.05]} c="#081030" />
    <Glow p={[10.45, 3.92, -3.1]} s={1.6} c="#FFC36B" o={0.8} k={1.4} />
    <Ball p={[10.45, 3.92, -3.15]} r={0.09} c="#FFE2AE" k={2.4} />
    {Array.from({length: 17}).map((_, i) => {
      const x = 8 + i * 0.17;
      const top = 0.25 + i * 0.2;
      return (
        <group key={i}>
          <Box p={[x, top / 2, -2.8]} s={[0.17, top, 0.3]} c="#101C3C" top="#2C456E" />
          <Box p={[x, top, -2.63]} s={[0.17, 0.025, 0.02]} c="#6F8DB4" />
          <Ball p={[x, top - 0.14, -2.62]} r={0.022} c="#FF4D6A" k={2} />
        </group>
      );
    })}
    {Array.from({length: 14}).map((_, j) => {
      const u = (((j / 14 + f * 0.0022) % 1) + 1) % 1;
      const i = Math.floor(u * 16);
      const x = 8 + i * 0.17;
      const sw = Math.sin(f * 0.35 + j * 2);
      const s = solve([x, 0.25 + i * 0.2, -2.7], PI / 2, P({lean: 0.25, hpL: 0.5 * sw, hpR: -0.5 * sw, knL: 0.5, knR: 0.5, shL: -0.6 * sw, shR: 0.6 * sw}), 0.3, 1.05);
      return <Figure key={j} s={s} skin={CROWD} k={0.3} />;
    })}
  </group>
);
const PEBBLES = Array.from({length: 70}).map((_, i) => ({
  p: [-6 + rnd(i) * 20, -0.68 - rnd(i + 50) * 3, 1.07] as V3,
  r: [0.05 + rnd(i + 90) * 0.08, 0.03 + rnd(i + 120) * 0.03] as P2,
  c: rnd(i + 7) > 0.5 ? '#33332D' : '#3D3B34',
}));
const HouseSet: React.FC<{f: number; fps: number}> = ({f, fps}) => {
  const glassOp = kf(f, [240, 264], [0.5, 0.07]);
  const signOp = win(f, 92, 98, 128, 136);
  return (
    <group>
      {/* back walls */}
      <Box p={[-1.4, 2.17, -1.97]} s={[10.2, 4.34, 0.1]} c="#36343F" />
      <Box p={[-1.4, 4.14, -1.9]} s={[10.2, 0.4, 0.03]} c="#2D2B35" />
      <Box p={[4.525, 2.17, -1.97]} s={[1.65, 4.34, 0.1]} c="#1E2039" />
      <Box p={[7.4, 2.17, -1.97]} s={[2.1, 4.34, 0.1]} c="#1E2039" />
      <Box p={[5.85, 3.47, -1.97]} s={[1.0, 1.74, 0.1]} c="#1E2039" />
      <Box p={[6.08, 4.14, -1.9]} s={[4.74, 0.4, 0.03]} c="#181A30" />
      <Box p={[9.6, 4.14, -1.95]} s={[2.3, 0.42, 0.1]} c="#1E2039" />
      <Box p={[-6.55, 2.17, -0.5]} s={[0.3, 4.34, 3.0]} c="#2A2931" line={0.03} />
      <Box p={[10.92, 2.17, -0.5]} s={[0.3, 4.34, 3.0]} c="#45434F" side="#2B2A34" line={0.03} />
      <Box p={[3.7, 2.17, -1.72]} s={[0.18, 4.34, 0.4]} c="#17161D" />
      <Box p={[-1.4, 0.09, -1.89]} s={[10.2, 0.18, 0.05]} c="#24222B" />
      {/* niche with the untouched bench */}
      <Box p={[5.85, 1.3, -2.66]} s={[1.02, 2.6, 0.05]} c="#15141F" />
      <Box p={[5.85, 0.82, -2.45]} s={[0.82, 0.09, 0.3]} c="#3A3440" top="#4A4352" />
      <Box p={[5.52, 0.4, -2.45]} s={[0.07, 0.78, 0.2]} c="#2E2A33" />
      <Box p={[6.18, 0.4, -2.45]} s={[0.07, 0.78, 0.2]} c="#2E2A33" />
      <Box p={[5.68, 0.97, -2.45]} s={[0.24, 0.2, 0.16]} c="#4A2C33" />
      <Box p={[6.06, 1.1, -2.5]} s={[0.34, 0.26, 0.03]} c="#1E3050" rz={0.1} />
      <Poly pts={[[5.7, 2.6], [6.0, 2.6], [6.33, 0], [5.38, 0]]} z={-2.25} c="#8FB8FF" o={0.1} />
      {Array.from({length: 36}).map((_, i) => (
        <Ball key={i} p={[5.42 + rnd(i) * 0.86, 2.55 - ((rnd(i + 30) * 2.5 + f * 0.006 * (0.5 + rnd(i + 2))) % 2.5), -2.2]} r={0.009 + rnd(i + 4) * 0.008} c="#BFD4F5" o={0.7} />
      ))}
      <Box p={[5.33, 1.3, -1.9]} s={[0.07, 2.64, 0.06]} c="#2C2E4C" />
      <Box p={[6.37, 1.3, -1.9]} s={[0.07, 2.64, 0.06]} c="#2C2E4C" />
      <Box p={[5.85, 2.62, -1.9]} s={[1.12, 0.07, 0.06]} c="#2C2E4C" />
      {/* workshop dressing */}
      <Door x={2.75} z={-1.86} />
      <Window4 x={0.85} y={2.49} z={-1.86} f={f} />
      <Box p={[-2.95, 2.78, -1.88]} s={[0.82, 0.68, 0.05]} c="#17161D" />
      <Box p={[-2.95, 2.78, -1.85]} s={[0.7, 0.56, 0.01]} c="#BEBBB4" />
      <Seg a={[-3.18, 2.62]} b={[-2.72, 2.62]} z={-1.835} w={0.025} c="#2B2A33" />
      <Seg a={[-3.18, 2.62]} b={[-2.95, 2.97]} z={-1.835} w={0.025} c="#2B2A33" />
      <Seg a={[-2.72, 2.62]} b={[-2.95, 2.97]} z={-1.835} w={0.025} c="#2B2A33" />
      <Box p={[-1.7, 3.35, -1.8]} s={[1.4, 0.07, 0.24]} c="#D8D6D2" line={0.012} />
      <Box p={[-2.2, 3.54, -1.8]} s={[0.1, 0.3, 0.16]} c="#6B4B63" line={0.012} />
      <Box p={[-2.07, 3.51, -1.8]} s={[0.1, 0.25, 0.16]} c="#4B6273" line={0.012} />
      <Box p={[-1.93, 3.53, -1.8]} s={[0.09, 0.28, 0.16]} c="#7A6A48" rz={-0.18} line={0.012} />
      <Box p={[-1.6, 4.16, -0.9]} s={[0.018, 0.34, 0.018]} c="#0E0D12" />
      <Ball p={[-1.6, 3.94, -0.9]} r={0.085} c="#FFE3A0" k={2.2} />
      <Glow p={[-1.6, 3.94, -0.85]} s={1.0} c="#FFC870" o={0.75} />
      <Glow p={[-1.6, 3.7, -1.2]} s={3.6} c="#FFB35C" o={0.2} />
      <Workbench f={f} />
      {/* lounge dressing */}
      <Ball p={[7.5, 4.27, -0.9]} r={[0.36, 0.07, 0.25]} c="#CFE6FF" k={1.5} />
      <Glow p={[7.5, 4.15, -0.85]} s={[2.0, 1.1]} c="#8FC4FF" o={0.45} />
      <Poly pts={[[7.2, 4.22], [7.8, 4.22], [8.7, 0], [6.3, 0]]} z={-1.84} c="#8FB8FF" o={0.06} />
      <Mirror f={f} fps={fps} />
      <Throne f={f} fps={fps} />
      <Holograms f={f} fps={fps} />
      {/* glass exit wall and the climb beyond it */}
      <Outside f={f} />
      {f < 277 && (
        <group>
          <Box p={[9.6, 1.95, -1.88]} s={[2.3, 3.9, 0.01]} c="#6E86B8" o={glassOp} />
          {[8.45, 9.22, 9.99, 10.72].map((x) => (
            <Box key={x} p={[x, 1.95, -1.84]} s={[0.07, 3.9, 0.08]} c="#3B4352" />
          ))}
          {[0.04, 1.95, 3.88].map((y) => (
            <Box key={y} p={[9.585, y, -1.84]} s={[2.34, 0.07, 0.08]} c="#3B4352" />
          ))}
          <Seg a={[8.6, 2.5]} b={[9.05, 3.6]} z={-1.82} w={0.07} c="#CFE0FF" o={0.18} />
        </group>
      )}
      {/* neon pedestal sign */}
      {signOp > 0 && (
        <group>
          <Box p={[0, 1.65, -0.97]} s={[0.12, 3.3, 0.08]} c="#2B2A36" o={signOp} />
          <Box p={[0, 0.06, -0.97]} s={[0.9, 0.12, 0.4]} c="#3A3948" o={signOp} />
          <Box p={[0, 3.55, -0.95]} s={[2.6, 0.62, 0.04]} c="#FF4D9A" o={signOp} k={2} />
          <Box p={[0, 3.55, -0.91]} s={[2.52, 0.52, 0.05]} c="#1A0F24" o={signOp} />
          <Glow p={[0, 3.55, -0.88]} s={[4.2, 1.9]} c="#FF4D9A" o={0.35 * signOp} />
        </group>
      )}
      {/* roof and attic */}
      <Box p={[2.2, 5.0, 0.86]} s={[18.4, 0.82, 0.05]} c="#12181E" />
      <Box p={[2.2, 5.82, 0.86]} s={[18.4, 0.84, 0.05]} c="#0D0E16" />
      {Array.from({length: 9}).map((_, i) => {
        const x = -6.84 + i * 2.28;
        return (
          <group key={i}>
            <Box p={[x - 0.33, 5.41, 0.95]} s={[0.09, 1.71, 0.05]} c="#231F20" rz={-0.3955} />
            <Box p={[x + 0.33, 5.41, 0.95]} s={[0.09, 1.71, 0.05]} c="#231F20" rz={0.3955} />
          </group>
        );
      })}
      <Box p={[2.2, 6.35, 1.02]} s={[18.6, 0.24, 0.12]} c="#292930" line={0.025} />
      <Box p={[2.2, 4.465, 1.02]} s={[17.9, 0.27, 0.12]} c="#42454D" line={0.025} />
      {/* floor, slab and ground */}
      <Box p={[2.2, -0.08, -0.4]} s={[17.7, 0.16, 3.0]} c="#241A20" top="#2D2128" />
      <Box p={[2.2, -0.29, 1.06]} s={[17.9, 0.34, 0.1]} c="#46444F" line={0.025} />
      <Box p={[3, -1.05, 1.0]} s={[24, 1.18, 0.05]} c="#1D1D1A" />
      <Box p={[3, -3.2, 1.0]} s={[24, 3.2, 0.05]} c="#161613" />
      {PEBBLES.map((q, i) => (
        <Disc key={i} p={q.p} r={q.r} c={q.c} />
      ))}
      <Rain f={f} c={[3, 10.5, 0]} w={22} h={8} n={170} o={0.3} floor={6.5} />
    </group>
  );
};

/* ---------------- storm staircase set ---------------- */
const FLASH_AT = [350, 421, 505, 541, 566, 604, 668, 699, 727, 752];
const FLASH_PATTERN = [1, 0.35, 0.8, 0.55, 0.3, 0.18, 0.1, 0.05];
const flashAt = (f: number) => {
  for (const s of FLASH_AT) {
    const i = f - s;
    if (i >= 0 && i < FLASH_PATTERN.length) return FLASH_PATTERN[i];
  }
  return 0;
};
const Bolt: React.FC<{x: number; y: number; z: number; seed: number; o: number; c?: string}> = ({x, y, z, seed, o, c = '#CFE0FF'}) => {
  const pts: P2[] = [[x, y]];
  for (let i = 1; i <= 9; i++) pts.push([pts[i - 1][0] + (rnd(seed + i) - 0.5) * 1.3, pts[i - 1][1] - 0.6 - rnd(seed + i + 40) * 0.6]);
  return (
    <group>
      {pts.slice(1).map((p, i) => (
        <Seg key={i} a={pts[i]} b={p} z={z} w={0.08 - i * 0.006} c={c} o={o} k={2.6} />
      ))}
      <Seg a={pts[3]} b={[pts[3][0] + 1, pts[3][1] - 0.9]} z={z} w={0.035} c={c} o={o} k={2} />
    </group>
  );
};
const TREADS = Array.from({length: 35}).map((_, i) => {
  const x = 12.25 + i * 0.5;
  return {x, y: stairY(x)};
});
const RAMP: P2[] = [[12, 0], [22.5, 9.1875], [24, 9.1875], [29.5, 14], [31, 14]];
const off = (pts: P2[], dy: number): P2[] => pts.map((p) => [p[0], p[1] + dy]);
const Polyline: React.FC<{pts: P2[]; z: number; w: number; c: string; o?: number; k?: number}> = ({pts, z, w, c, o, k}) => (
  <group>
    {pts.slice(1).map((p, i) => (
      <Seg key={i} a={pts[i]} b={p} z={z} w={w} c={c} o={o} k={k} />
    ))}
  </group>
);
const Curtain: React.FC<{p: V3}> = ({p}) => <mesh geometry={PLANE} material={mapped(curtainTex(), 'curtain', 1, false)} position={p} scale={[70, 60, 1]} />;
const StormSet: React.FC<{f: number}> = ({f}) => {
  const hx = heroX(f);
  const flash = flashAt(f);
  const cam = cameraAt(f).look;
  return (
    <group>
      <Curtain p={[24, 12, -8]} />
      <Glow p={[22, 22, -7]} s={[34, 18]} c="#1E4FA8" o={0.35} />
      <Glow p={[30.5, 20.5, -6]} s={5} c="#FFC36B" o={0.7} />
      <Ball p={[30.5, 20.5, -6]} r={0.16} c="#FFE2AE" k={2.6} />
      {flash > 0.3 && <Bolt x={hx + 2.5} y={stairY(hx) + 10} z={-6.5} seed={Math.floor(f / 9)} o={flash} />}
      {/* far staircase with other climbers */}
      <group position={[0, 4.2, -3.6]}>
        <Poly pts={[...RAMP, ...off(RAMP, -1.1).reverse()]} z={0} c="#071336" />
        <Polyline pts={RAMP} z={0.02} w={0.07} c="#24406E" />
        {TREADS.filter((_, i) => i % 2 === 0).map((t) => (
          <Ball key={t.x} p={[t.x, t.y - 0.5, 0.05]} r={0.035} c="#FF4D6A" k={1.6} />
        ))}
        {Array.from({length: 9}).map((_, j) => {
          const x = 13 + ((j * 1.9 + f * 0.018) % 16.5);
          const s = walk(x - 12 + j * 0.13, (d) => [12 + d - j * 0.13, stairY(12 + d - j * 0.13), 0.15], PI / 2, {step: 0.3, H: 0.95, lean: 0.3, lift: 0.1, k: 0.55});
          return <Figure key={j} s={s} skin={CROWD} k={0.55} />;
        })}
      </group>
      {/* ramp body */}
      <Poly pts={[...off(RAMP, -1.45), [31, -16], [12, -16]]} z={0.5} c="#040D24" />
      <Poly pts={[...off(RAMP, -0.15), ...off(RAMP, -1.45).reverse()]} z={0.91} c="#0B1832" />
      <Polyline pts={off(RAMP, -0.42)} z={0.94} w={0.05} c="#2A4A78" />
      <Polyline pts={off(RAMP, -1.45)} z={0.94} w={0.08} c="#2A4A78" />
      {TREADS.map((t) => {
        const heat = Math.exp(-Math.pow((t.x - hx) / 0.7, 2));
        const stepped = hx >= t.x - 0.1;
        return (
          <group key={t.x}>
            <Box p={[t.x, t.y - 0.18, -0.05]} s={[0.5, 0.36, 1.9]} c="#1C3257" top="#3C5A80" side="#152646" />
            <Box p={[t.x - 0.22, t.y - 0.02, -0.04]} s={[0.07, 0.055, 1.94]} c={heat > 0.35 ? '#FFE6A8' : '#C9AE62'} k={1 + heat * 1.4} />
            <Ball p={[t.x, t.y - 0.68, 0.95]} r={0.045} c={stepped ? '#FFD27A' : '#FF4D6A'} k={1.9} />
            {heat > 0.3 && <Glow p={[t.x, t.y + 0.05, 0.95]} s={[1.0, 0.5]} c="#FFD27A" o={0.5 * heat} />}
          </group>
        );
      })}
      {/* glass hand rail */}
      <Polyline pts={off(RAMP, 1.0)} z={-1.15} w={0.045} c="#8EA6C6" o={0.7} />
      <Poly pts={[...off(RAMP, 0.95), ...off(RAMP, 0.15).reverse()]} z={-1.17} c="#8EA6C6" o={0.07} />
      {TREADS.filter((_, i) => i % 3 === 0).map((t) => (
        <Box key={t.x} p={[t.x, t.y + 0.5, -1.15]} s={[0.04, 1.0, 0.04]} c="#5F7698" />
      ))}
      {/* entry block */}
      <Box p={[8.9, -4.02, -0.05]} s={[6.2, 8, 1.9]} c="#051129" top="#203B5B" side="#0C1D40" />
      <Box p={[8.9, -0.02, 0.91]} s={[6.2, 0.05, 0.02]} c="#6F8DB4" />
      {[-1.4, -3.0, -4.9].map((y) => (
        <Box key={y} p={[8.9, y, 0.91]} s={[6.2, 0.035, 0.02]} c="#142A52" />
      ))}
      {/* landing lamp post */}
      <Box p={[23.9, 10.39, -0.95]} s={[0.09, 2.4, 0.09]} c="#2C3E60" line={0.02} />
      <Box p={[23.9, 11.64, -0.95]} s={[0.34, 0.1, 0.34]} c="#2C3E60" />
      <Ball p={[23.9, 11.82, -0.95]} r={0.15} c="#FFD99A" k={2.4} />
      <Glow p={[23.9, 11.82, -0.9]} s={2.6} c="#FFB35C" o={0.6} />
      {/* splashes and rain */}
      {Array.from({length: 18}).map((_, i) => {
        const ph = (f + i * 5) % 9;
        const x = treadX(hx - 4 + rnd(i + Math.floor((f + i * 5) / 9) * 3.1) * 8);
        if (x < 12.25 || x > 29.25) return null;
        return <Ball key={i} p={[x + (rnd(i) - 0.5) * 0.4, stairY(x) + 0.02, rnd(i + 2) * 1.4 - 0.7]} r={[0.02 + ph * 0.014, 0.008, 0.02 + ph * 0.008]} c="#9FC2F0" o={0.6 * (1 - ph / 9)} />;
      })}
      <Rain f={f} c={[cam[0], cam[1], 0]} w={14} h={18} n={420} o={0.36} />
    </group>
  );
};

/* ---------------- summit set ---------------- */
const SummitSet: React.FC<{f: number; h: Skel}> = ({f, h}) => {
  const flash = flashAt(f);
  const cam = cameraAt(f).look;
  const rainOp = 0.36 * (1 - ease(f, 766, 800));
  const lit = (y: number) => Math.max(Math.exp(-Math.pow((y - h.haL[1]) / 0.22, 2)), Math.exp(-Math.pow((y - h.haR[1]) / 0.22, 2)));
  const sideRows: number[] = [];
  for (let y = 16.3; y < 27.2; y += 0.5) sideRows.push(y);
  for (let y = 14.45; y < 25.5; y += 0.5) sideRows.push(y);
  const frontRows: number[] = [];
  for (let y = 22.45; y < 27.7; y += 0.5) frontRows.push(y);
  for (let y = 23.8; y < 28; y += 0.5) frontRows.push(y);
  return (
    <group>
      <Curtain p={[36, 24, -9]} />
      <Glow p={[33, 34, -8]} s={[30, 18]} c="#1E4FA8" o={0.35} />
      {[0, 1, 2, 3, 4].map((i) => (
        <Poly key={i} pts={[[32.4 + i * 1.15, 44], [32.8 + i * 1.15, 44], [33.6 + i * 1.15, 28], [32.6 + i * 1.15, 28]]} z={-4 - i * 0.1} c="#5E8BE0" o={0.07} />
      ))}
      {flash > 0.3 && <Bolt x={28.2} y={cam[1] + 8} z={-7} seed={Math.floor(f / 9) + 3} o={flash} />}
      {/* monolith */}
      <Box p={[37.5, 17, -1.05]} s={[13, 22, 3.9]} c="#06122C" top="#24425F" side="#0C1D40" />
      <Box p={[37.5, 28.0, 0.91]} s={[13, 0.05, 0.02]} c="#6F8DB4" />
      <Box p={[31.0, 17, 0.91]} s={[0.05, 22, 0.02]} c="#6F8DB4" />
      <Box p={[30.99, 27.99, -1.05]} s={[0.04, 0.04, 3.9]} c="#6F8DB4" />
      {[26.2, 24, 21.8, 19.6, 17.4, 15.2].map((y, i) => (
        <group key={y}>
          <Box p={[37.5, y, 0.91]} s={[13, 0.045, 0.02]} c="#142A52" />
          <Box p={[33.6 + (i % 2) * 2.1, y - 1.1, 0.91]} s={[0.045, 2.2, 0.02]} c="#102247" />
        </group>
      ))}
      <Box p={[30.25, 12, -0.05]} s={[1.5, 4, 1.9]} c="#051129" top="#203B5B" side="#0C1D40" />
      <Box p={[30.25, 14.0, 0.91]} s={[1.5, 0.05, 0.02]} c="#6F8DB4" />
      {/* handholds */}
      {sideRows.map((y, i) =>
        [-0.14, 0.14].map((z) => {
          const g = f < 712 ? lit(y) : 0;
          return <Box key={'s' + i + z} p={[30.955, y - 0.07, z]} s={[0.1, 0.07, 0.15]} c={g > 0.5 ? '#FFD27A' : '#33558A'} top={g > 0.5 ? '#FFF0C2' : '#6F8DB4'} k={g > 0.5 ? 1.8 : 1} />;
        })
      )}
      {frontRows.map((y, i) =>
        [-0.26, 0.26].map((dx) => {
          const g = f >= 712 ? lit(y) : f > 700 ? 0.6 : 0;
          return <Box key={'f' + i + dx} p={[31.65 + dx, y - 0.07, 0.93]} s={[0.16, 0.07, 0.1]} c={g > 0.5 ? '#FFD27A' : '#33558A'} top={g > 0.5 ? '#FFF0C2' : '#6F8DB4'} k={g > 0.5 ? 1.8 : 1} />;
        })
      )}
      {f < 748 && (
        <group>
          <Glow p={h.haL} s={0.9} c="#FFD27A" o={0.5} />
          <Glow p={h.haR} s={0.9} c="#FFD27A" o={0.5} />
        </group>
      )}
      {f >= 672 && (
        <group>
          <Box p={[30.35, 25.5, 0]} s={[1.3, 0.2, 0.8]} c="#102247" top="#2B4568" line={0.02} />
          <Box p={[30.35, 25.59, 0.41]} s={[1.3, 0.035, 0.02]} c="#FF4D6A" k={2} />
          <Glow p={[30.35, 25.4, 0.45]} s={[2.4, 0.9]} c="#FF003C" o={0.35} />
        </group>
      )}
      {Array.from({length: 26}).map((_, i) => (
        <Ball key={i} p={[24 + rnd(i) * 18 + Math.sin(f * 0.01 + i) * 0.6, 13 + rnd(i + 3) * 6, 1.6 + rnd(i + 6)]} r={[1.6 + rnd(i + 9), 0.55 + rnd(i + 12) * 0.4, 0.3]} c="#0A1432" o={0.38} />
      ))}
      {/* golden doorway */}
      <group position={[35, 28, -1.7]}>
        <mesh geometry={PLANE} position={[0, 1.45, 0]} scale={[1.7, 2.9, 1]}>
          <meshBasicMaterial map={vertTex('portal', [[0, '#FF9F1C'], [0.55, '#FFD58A'], [1, '#FFF4D8']])} color={[1.3, 1.3, 1.3]} toneMapped={false} />
        </mesh>
        <Disc p={[0, 2.9, 0]} r={0.85} c="#FF9F1C" k={1.3} half />
        {[-0.92, 0.92].map((x) => (
          <Box key={x} p={[x, 1.45, 0.02]} s={[0.16, 2.9, 0.18]} c="#E5B13F" line={0.025} lc="#3A2206" />
        ))}
        <mesh geometry={HALF_RING} material={flat('#E5B13F')} position={[0, 2.9, 0.02]} scale={[0.92, 0.92, 1]} />
        <Glow p={[0, 1.7, 0.2]} s={[4.6, 6]} c="#FFC36B" o={0.5} />
        <Box p={[0, 0.02, 0.45]} s={[1.9, 0.04, 0.8]} c="#8A6A34" top="#C99B4A" />
      </group>
      {rainOp > 0.02 && <Rain f={f} c={[cam[0], cam[1], 0]} w={13} h={16} n={380} o={rainOp} />}
    </group>
  );
};

/* ---------------- golden hour set ---------------- */
const hillPts = (base: number, amp: number, seed: number): P2[] => {
  const pts: P2[] = [];
  for (let x = 20; x <= 110; x += 2) pts.push([x, base + amp * (0.6 * Math.sin(x * 0.19 + seed) + 0.4 * Math.sin(x * 0.43 + seed * 2.7))]);
  pts.push([110, -5], [20, -5]);
  return pts;
};
const HILLS = [
  {z: -48, pts: hillPts(31.5, 1.2, 1), c: '#D9906E'},
  {z: -36, pts: hillPts(29.8, 0.9, 3.1), c: '#A8766A'},
  {z: -25, pts: hillPts(28.6, 0.8, 5.3), c: '#6F8A62'},
  {z: -16, pts: hillPts(27.4, 0.55, 2.2), c: '#4C7650'},
];
const GRASS: Inst[] = Array.from({length: 520}).map((_, i) => ({
  p: [54.5 + rnd(i) * 17, 28.07, -5.6 + rnd(i + 600) * 8.4] as V3,
  s: [0.025, 0.1 + rnd(i + 7) * 0.13, 0.025] as V3,
  r: [0, 0, (rnd(i + 11) - 0.5) * 0.6] as V3,
}));
const SunSet: React.FC<{f: number}> = ({f}) => (
  <group>
    <mesh geometry={PLANE} position={[63, 33, -62]} scale={[170, 80, 1]}>
      <meshBasicMaterial map={vertTex('sky', [[0, '#1F9F9A'], [0.34, '#2EC4B6'], [0.43, '#FFBF69'], [0.52, '#FF9F1C'], [1, '#FF9F1C']])} toneMapped={false} fog={false} />
    </mesh>
    <Disc p={[59.5, 35, -60]} r={3.2} c="#FFE9B0" k={1.35} />
    <Glow p={[59.5, 35, -59]} s={22} c="#FFD38A" o={0.6} />
    {HILLS.map((h) => (
      <Poly key={h.z} pts={h.pts} z={h.z} c={h.c} />
    ))}
    <Box p={[66, 25, -1.5]} s={[24, 6, 9]} c="#6B4630" top="#7DB35A" side="#56371F" />
    <Box p={[66, 27.93, 3.01]} s={[24, 0.16, 0.03]} c="#9CCB62" />
    <Box p={[66, 26.6, 3.01]} s={[24, 0.06, 0.02]} c="#59382A" />
    {Array.from({length: 11}).map((_, i) => (
      <Box key={i} p={[58.4 + i * 0.52, 28.01, 0.12 + (i % 2) * 0.16]} s={[0.42, 0.025, 0.62]} c="#D9BE8E" top="#E9D2A8" />
    ))}
    <Instances items={GRASS.filter((g) => Math.abs(g.p[2] - 0.2) > 0.65)} geo={CONE} mat={flat('#5E9444')} />
    {Array.from({length: 46}).map((_, i) => {
      const z = -5 + rnd(i + 21) * 7.6;
      if (Math.abs(z - 0.2) < 0.8) return null;
      return <Ball key={i} p={[55 + rnd(i + 13) * 15, 28.17, z]} r={0.045} c={['#FFF4D8', '#FFD166', '#F08A8A'][i % 3]} />;
    })}
    {/* return arch */}
    <group position={[59.1, 28, -0.7]}>
      {[-0.8, 0.8].map((x) => (
        <Box key={x} p={[x, 1.4, 0]} s={[0.15, 2.8, 0.2]} c="#E5B13F" line={0.025} lc="#3A2206" />
      ))}
      <mesh geometry={HALF_RING} material={flat('#E5B13F')} position={[0, 2.8, 0]} scale={[0.8, 0.8, 1]} />
      <Glow p={[0, 1.6, -0.1]} s={[3, 4.4]} c="#FFE7B8" o={0.45 * (1 - ease(f, 880, 940))} />
    </group>
    {/* tree */}
    <Box p={[58.2, 29.0, -2.6]} s={[0.3, 2.0, 0.2]} c="#6B4630" line={0.035} lc="#2E1A10" />
    <Disc p={[58.2, 30.5, -2.48]} r={1.05} c="#4C7650" />
    <Disc p={[57.45, 30.05, -2.46]} r={0.7} c="#5E9444" />
    <Disc p={[58.95, 30.15, -2.44]} r={0.76} c="#5E9444" />
    <Disc p={[58.05, 31.05, -2.42]} r={0.62} c="#77AD52" />
    {/* desk and stool */}
    <Shadow p={[63.45, 28.02, 0]} w={2.6} d={1.4} o={0.4} />
    <Box p={[63.55, 28.98, 0]} s={[1.25, 0.08, 0.75]} c="#C99563" top="#E0AE78" line={0.022} lc="#3A1E14" />
    {[63.0, 64.1].map((x) =>
      [-0.3, 0.3].map((z) => <Box key={x + ':' + z} p={[x, 28.47, z]} s={[0.07, 0.94, 0.07]} c="#A9764A" line={0.015} lc="#3A1E14" />)
    )}
    <Box p={[62.52, 28.555, 0.1]} s={[0.5, 0.09, 0.5]} c="#C99563" top="#E0AE78" line={0.02} lc="#3A1E14" />
    {[62.32, 62.72].map((x) => (
      <Box key={x} p={[x, 28.26, 0.1]} s={[0.06, 0.52, 0.34]} c="#A9764A" line={0.012} lc="#3A1E14" />
    ))}
    <Box p={[62.24, 28.95, 0.1]} s={[0.08, 0.76, 0.46]} c="#C99563" line={0.018} lc="#3A1E14" />
    <Box p={[63.28, 29.04, 0.1]} s={[0.42, 0.035, 0.36]} c="#5B6478" top="#8A93A8" line={0.012} />
    <Box p={[63.55, 29.21, 0.1]} s={[0.035, 0.34, 0.38]} c="#5B6478" side="#8A93A8" rz={-0.22} line={0.012} />
    <Glow p={[63.42, 29.24, 0.2]} s={0.9} c="#9FE6FF" o={0.3} />
    <Box p={[63.95, 29.13, 0.2]} s={[0.14, 0.2, 0.14]} c="#E8E1D4" line={0.015} lc="#3A1E14" />
    <Box p={[63.98, 29.15, -0.22]} s={[0.17, 0.2, 0.17]} c="#C0663F" line={0.015} lc="#3A1E14" />
    <Ball p={[63.98, 29.36, -0.22]} r={0.14} c="#5E9444" line={0.018} lc="#24401E" />
    <Box p={[63.6, 29.07, -0.27]} s={[0.4, 0.09, 0.09]} c="#2F6FB5" line={0.012} />
    {/* sunbeams, pollen, birds */}
    {[0, 1, 2, 3].map((i) => (
      <Poly key={i} pts={[[58 + i * 2, 38], [58.6 + i * 2, 38], [63.4 + i * 2.1, 28], [61.6 + i * 2.1, 28]]} z={-3 - i * 0.2} c="#FFE2A8" o={0.08} />
    ))}
    {Array.from({length: 45}).map((_, i) => (
      <Ball key={i} p={[57 + rnd(i) * 12 + Math.sin(f * 0.03 + i) * 0.25, 28.3 + ((rnd(i + 5) * 4 + f * 0.006) % 4), -2 + rnd(i + 8) * 3]} r={0.015} c="#FFF2C8" k={1.8} o={0.8} />
    ))}
    {[0, 1, 2, 3].map((i) => {
      const x = 58 + i * 1.1 + (f - 866) * 0.018;
      const y = 33.6 + (i % 2) * 0.55 + Math.sin(f * 0.06 + i) * 0.1;
      const flap = 0.1 + 0.09 * Math.sin(f * 0.45 + i * 2);
      return (
        <group key={i}>
          <Seg a={[x - 0.22, y + flap]} b={[x, y]} z={-8} w={0.045} c="#2E3A48" />
          <Seg a={[x, y]} b={[x + 0.22, y + flap]} z={-8} w={0.045} c="#2E3A48" />
        </group>
      );
    })}
  </group>
);

/* ---------------- effects ---------------- */
const SHARDS = Array.from({length: 130}).map((_, i) => {
  const group = i < 30 ? 0 : i < 75 ? 1 : i < 100 ? 2 : 3;
  let p: V3;
  if (group === 0) p = add(CROWN_FLOOR, [(rnd(i) - 0.5) * 0.4, rnd(i + 1) * 0.2, (rnd(i + 2) - 0.5) * 0.3]);
  else if (group === 1) {
    const s = SCREENS[i % 3];
    p = [s.x + (rnd(i) - 0.5) * 1.1, s.y + (rnd(i + 1) - 0.5) * 0.65, -0.9];
  } else if (group === 2) p = [7.3 + (rnd(i) - 0.5) * 1.2, 0.3 + rnd(i + 1) * 2.5, -1.6];
  else p = [8.5 + rnd(i) * 2.2, 0.2 + rnd(i + 1) * 3.6, -1.82];
  const out = sub(p, [CROWN_FLOOR[0], 1.2, -1.4]);
  const v: V3 = add(mul(norm(out), 0.045 + rnd(i + 3) * 0.09), [(rnd(i + 4) - 0.5) * 0.04, 0.03 + rnd(i + 5) * 0.07, 0.015 + rnd(i + 6) * 0.05]);
  return {p, v, gold: group === 0 || group === 2 || i % 4 === 0, size: 0.04 + rnd(i + 8) * 0.09, spin: rnd(i + 9) * 0.6 - 0.3};
});
const Shards: React.FC<{f: number}> = ({f}) => {
  if (f < 277 || f >= 345) return null;
  const t = f < 281 ? (f - 277) * 0.35 : 1.4 + (f - 281);
  const make = (gold: boolean): Inst[] =>
    SHARDS.filter((s) => s.gold === gold).map((s, i) => ({
      p: [s.p[0] + s.v[0] * t, Math.max(0.03, s.p[1] + s.v[1] * t - 0.0042 * t * t), Math.min(2, s.p[2] + s.v[2] * t)],
      s: [s.size, s.size * 1.7, s.size * 0.25],
      r: [s.spin * t * 0.4 + i, s.spin * t * 0.3, s.spin * t + i * 2],
    }));
  return (
    <group>
      <Instances items={make(true)} geo={TETRA} mat={flat('#FFD166', 1, 1.8)} />
      <Instances items={make(false)} geo={TETRA} mat={flat('#8FF4FF', 1, 1.6)} />
    </group>
  );
};
const ImpactRing: React.FC<{f: number}> = ({f}) => {
  if (f < 275 || f >= 297) return null;
  const t = (f - 275) / 22;
  const r = 0.3 + t * 3.2;
  return (
    <group>
      <mesh geometry={RING} material={flat('#FFE6A8', 1 - t, 2.2)} position={[CROWN_FLOOR[0], 0.06, CROWN_FLOOR[2]]} rotation={[PI / 2, 0, 0]} scale={[r, r, 1]} />
      <Glow p={[CROWN_FLOOR[0], 0.4, CROWN_FLOOR[2] + 0.2]} s={2 + t * 4} c="#FFD166" o={0.8 * (1 - t)} />
    </group>
  );
};
const EgoAura: React.FC<{e: NonNullable<EgoState>; f: number}> = ({e, f}) => {
  const {s, k, o, rage} = e;
  const spikes: Inst[] = [];
  if (rage > 0.5) {
    for (let i = 0; i < 14; i++) {
      const a = -0.5 + (i / 13) * (PI + 1);
      const dir = new THREE.Vector3(Math.cos(a), Math.sin(a), -0.25).normalize();
      const len = (0.24 + rnd(i) * 0.2 + 0.08 * Math.sin(f * 0.7 + i * 2)) * k * rage;
      const c = i % 3 === 0 ? s.head : s.chest;
      const rad = (i % 3 === 0 ? 0.3 : 0.24) * k;
      spikes.push({
        p: [c[0] + dir.x * rad, c[1] + dir.y * rad, c[2] - 0.14],
        s: [0.055 * k, len, 0.055 * k],
        q: new THREE.Quaternion().setFromUnitVectors(YAXIS, dir),
      });
    }
  }
  return (
    <group>
      <Glow p={[s.chest[0], s.chest[1] - 0.1, s.chest[2] - 0.2]} s={[2.0 * k, 3.0 * k]} c={rage > 0.5 ? '#FF003C' : '#FF2A5F'} o={(0.3 + 0.18 * rage) * o} />
      <Glow p={[s.haL[0], s.haL[1], s.haL[2] + 0.08]} s={0.55 * k} c="#FFB703" o={0.75 * o} />
      <Glow p={[s.haR[0], s.haR[1], s.haR[2] + 0.08]} s={0.55 * k} c="#FFB703" o={0.75 * o} />
      <Instances items={spikes} geo={CONE} mat={flat('#FF003C', o, 1.7)} />
    </group>
  );
};
const chainLinks = (path: (t: number) => V3, n: number, grow: number): Inst[] => {
  const items: Inst[] = [];
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n;
    const p = path(t);
    const d = norm(sub(path(Math.min(1, t + 0.02)), path(Math.max(0, t - 0.02))));
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(d[0], d[1], d[2]));
    if (i % 2) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), PI / 2));
    const on = t <= grow ? 1 : 0.0001;
    items.push({p, s: [0.085 * on, 0.055 * on, 0.055 * on], q});
  }
  return items;
};
const Chains: React.FC<{f: number; h: Skel; e: EgoState}> = ({f, h, e}) => {
  if (f < 490 || f >= 540 || !e) return null;
  const grow = ease(f, 490, 505);
  const taut = ease(f, 505, 520);
  const sag = 0.9 * (1 - taut) + 0.12;
  const run = (a: V3, b: V3) => (t: number): V3 => add(mix3(a, b, t), [0, -sag * 4 * t * (1 - t), Math.sin(t * 9 + f * 0.6) * 0.05]);
  const wrap = (c: V3, tilt: number) => (t: number): V3 => add(c, [Math.cos(t * PI * 2) * 0.17, Math.sin(t * PI * 2) * tilt, Math.sin(t * PI * 2) * 0.17]);
  const items = [
    ...chainLinks(run(e.s.haL, h.chest), 20, grow),
    ...chainLinks(run(e.s.haR, h.pelvis), 20, grow),
    ...chainLinks(wrap(mix3(h.pelvis, h.chest, 0.72), 0.08), 14, ease(f, 502, 510)),
    ...chainLinks(wrap(mix3(h.pelvis, h.chest, 0.2), -0.07), 14, ease(f, 505, 513)),
  ];
  return (
    <group>
      <Instances items={items} geo={LINK} mat={flat('#FF003C', 1, 2.2)} />
      <Glow p={mix3(e.s.haL, h.chest, 0.5)} s={[3.2, 2]} c="#FF003C" o={0.28 * grow} />
      <Glow p={h.chest} s={1.3} c="#FF003C" o={0.4 * grow} />
    </group>
  );
};
const Shockwave: React.FC<{f: number; h: Skel}> = ({f}) => {
  if (f < 540 || f >= 566) return null;
  const t = (f - 540) / 26;
  const c: V3 = [21.95, stairY(21.95) + 1.1, 0.3];
  const r = 0.3 + 5 * (1 - Math.pow(1 - t, 2));
  return (
    <group>
      <mesh geometry={RING} material={flat('#FFF1C2', 1 - t, 2.6)} position={c} scale={[r, r, 1]} />
      <mesh geometry={RING} material={flat('#FFD166', (1 - t) * 0.7, 2)} position={c} scale={[r * 0.72, r * 0.72, 1]} />
      <Glow p={c} s={2 + t * 7} c="#FFE6A8" o={0.95 * (1 - t)} />
      {Array.from({length: 44}).map((_, i) => {
        const a = rnd(i) * PI * 2;
        const v = 1.2 + rnd(i + 4) * 3.6;
        const d = v * (1 - Math.pow(1 - t, 2));
        const x = c[0] + Math.cos(a) * d;
        const y = c[1] + Math.sin(a) * d - t * t * 1.4;
        return <Seg key={i} a={[x, y]} b={[x + Math.cos(a) * 0.22 * (1 - t), y + Math.sin(a) * 0.22 * (1 - t)]} z={0.45} w={0.035} c={i % 3 ? '#FFE6A8' : '#FF4D6A'} o={1 - t} k={2.4} />;
      })}
    </group>
  );
};
const EgoStorm: React.FC<{f: number; e: EgoState}> = ({f, e}) => {
  if (!e || f < 698 || f >= 761 || f % 7 > 3) return null;
  return (
    <group>
      {[e.s.haL, e.s.haR].map((a, n) => {
        const b: V3 = [a[0] + (n ? 1.4 : -1.4), a[1] + 0.8 * Math.sin(f + n), a[2]];
        const pts: P2[] = [[a[0], a[1]]];
        for (let i = 1; i <= 6; i++) pts.push([lerp(a[0], b[0], i / 6) + (rnd(f + i + n * 20) - 0.5) * 0.45, lerp(a[1], b[1], i / 6) + (rnd(f + i * 3 + n) - 0.5) * 0.45]);
        return <Polyline key={n} pts={pts} z={a[2] + 0.15} w={0.045} c="#FF2A4F" k={2.8} />;
      })}
    </group>
  );
};
const Cracks: React.FC<{f: number; e: EgoState}> = ({f, e}) => {
  if (!e || f < 764 || f >= 794) return null;
  const n = Math.floor(ease(f, 764, 780) * 12);
  return (
    <group>
      {Array.from({length: n}).map((_, i) => {
        const c = i % 2 ? e.s.head : mix3(e.s.pelvis, e.s.chest, rnd(i));
        const a = rnd(i + 3) * PI * 2;
        const x = c[0] + (rnd(i + 5) - 0.5) * 0.18;
        const y = c[1] + (rnd(i + 6) - 0.5) * 0.18;
        return <Seg key={i} a={[x, y]} b={[x + Math.cos(a) * 0.2, y + Math.sin(a) * 0.2]} z={c[2] + (i % 2 ? 0.31 : 0.16)} w={0.028} c="#FFE2C0" k={3} />;
      })}
    </group>
  );
};
const Ash: React.FC<{f: number}> = ({f}) => {
  if (f < 768 || f >= 816) return null;
  const t = f - 768;
  const items: Inst[] = [];
  for (let i = 0; i < 150; i++) {
    const delay = rnd(i) * 20;
    const age = t - delay;
    const s = age > 0 && age < 28 ? (0.02 + rnd(i + 2) * 0.05) * (1 - age / 28) : 0.0001;
    const a = Math.max(0, age);
    items.push({
      p: [30.35 + (rnd(i + 3) - 0.5) * 0.9 + a * (0.015 + rnd(i + 4) * 0.035), 25.7 + rnd(i + 5) * 3 + a * (0.01 + rnd(i + 6) * 0.04), -0.05 + (rnd(i + 7) - 0.5) * 0.5],
      s: [s, s, s],
      r: [a * 0.2 + i, a * 0.15, i],
    });
  }
  return (
    <group>
      <Instances items={items.filter((_, i) => i % 3)} geo={TETRA} mat={flat('#4A2A36')} />
      <Instances items={items.filter((_, i) => i % 3 === 0)} geo={TETRA} mat={flat('#FF5A4A', 1, 2)} />
    </group>
  );
};

/* ---------------- labels (only the text in the brief) ---------------- */
const TEXT_COUNT = 8;
type LabelP = {id: number; text: string; p: V3; show: boolean; size?: number; color?: string; o?: number; onSync: (id: number) => void};
const Label: React.FC<LabelP> = ({id, text, p, show, size = 0.2, color = '#E9EBF3', o = 1, onSync}) => (
  <Suspense fallback={null}>
    <Billboard position={p}>
      <Text
        visible={show}
        fontSize={size}
        letterSpacing={0.09}
        color={color}
        anchorX="center"
        anchorY="middle"
        outlineWidth={size * 0.09}
        outlineColor="#0A0C1C"
        outlineOpacity={o}
        strokeWidth={size * 0.022}
        strokeColor={color}
        strokeOpacity={o}
        fillOpacity={o}
        renderOrder={20}
        onSync={() => onSync(id)}
        {...({fontWeight: 'bold'} as object)}
      >
        {text}
      </Text>
    </Billboard>
  </Suspense>
);
const Labels: React.FC<{f: number; h: Skel; e: EgoState; onSync: (id: number) => void}> = ({f, h, e, onSync}) => {
  const b1 = boulder(f, 441, 424, false);
  const b2 = boulder(f, 474, 461, true);
  const egoPos: V3 = e ? add(e.s.head, [0, 0.2 * e.k + 0.27, 0.05]) : [0, -50, 0];
  const doubt: V3 = e ? add(mix3(e.s.haL, h.chest, 0.5), [0, 0.8, 0.3]) : [0, -50, 0];
  return (
    <group>
      <Label id={0} text="EGO" p={egoPos} show={!!e && f >= 56 && e.o > 0.3} onSync={onSync} />
      <Label id={1} text="ALREADY THE BEST" p={[0, 3.55, -0.84]} show={f >= 97 && f <= 127} size={0.21} color="#FFD9EA" o={win(f, 96, 100, 124, 128)} onSync={onSync} />
      {['LIKES', 'PRAISE', '100%'].map((t, i) => (
        <Label key={t} id={2 + i} text={t} p={[SCREENS[i].x, SCREENS[i].y - 0.52 + Math.sin(f * 0.09 + i * 2) * 0.05, -0.8]} show={f >= SCREENS[i].start + 3 && f < 277} onSync={onSync} />
      ))}
      <Label id={5} text="FEAR" p={b1 ? add(b1, [0, 0.72, 0.15]) : [0, -50, 0]} show={!!b1} size={0.24} onSync={onSync} />
      <Label id={6} text="FEAR" p={b2 ? add(b2, [0, 0.72, 0.15]) : [0, -50, 0]} show={!!b2} size={0.24} onSync={onSync} />
      <Label id={7} text="DOUBT" p={doubt} show={f >= 498 && f < 540} size={0.26} onSync={onSync} />
    </group>
  );
};

/* ---------------- world ---------------- */
const World: React.FC<{f: number; fps: number; onSync: (id: number) => void}> = ({f, fps, onSync}) => {
  const act = actOf(f);
  const h = hero(f);
  const e = ego(f);
  const skin = act === 0 ? HERO : act === 3 ? HERO_SUN : HERO_STORM;
  const crown = crownState(f, h);
  const b1 = boulder(f, 441, 424, false);
  const b2 = boulder(f, 474, 461, true);
  const bg = act === 0 ? '#000006' : act === 3 ? '#FF9F1C' : '#020721';
  const floorY = act === 0 ? 0 : act === 1 ? stairY(h.pelvis[0]) : 28;
  const grounded = act === 0 || act === 3 || (act === 1 && !(f > 428 && f < 454)) || (act === 2 && f >= 766);
  return (
    <>
      <color attach="background" args={[bg]} />
      {(act === 1 || act === 2) && <fogExp2 attach="fog" args={['#020721', 0.008]} />}
      <CameraRig f={f} />
      {act === 0 && <HouseSet f={f} fps={fps} />}
      {act === 1 && <StormSet f={f} />}
      {act === 2 && <SummitSet f={f} h={h} />}
      {act === 3 && <SunSet f={f} />}

      {grounded && <Shadow p={[h.pelvis[0], floorY + 0.012, h.pelvis[2]]} w={1.0} d={0.55} />}
      <Figure s={h} skin={skin} />

      {e && (
        <group>
          {act === 0 && <Shadow p={[e.s.pelvis[0], 0.012, e.s.pelvis[2]]} w={1.2} d={0.65} />}
          <EgoAura e={e} f={f} />
          <Figure s={e.s} skin={e.rage > 0.5 ? EGO_RAGE : EGO_SKIN} k={e.k} o={e.o} />
        </group>
      )}
      {crown && <Crown p={crown.p} rz={crown.rz} />}
      {act === 0 && <Shards f={f} />}
      {act === 0 && <ImpactRing f={f} />}
      {act === 1 && b1 && <Boulder p={b1} f={f} />}
      {act === 1 && b2 && <Boulder p={b2} f={f} />}
      <Chains f={f} h={h} e={e} />
      <Shockwave f={f} h={h} />
      <EgoStorm f={f} e={e} />
      <Cracks f={f} e={e} />
      <Ash f={f} />
      <Labels f={f} h={h} e={e} onSync={onSync} />
    </>
  );
};

/* ---------------- font gate ---------------- */
const Redraw: React.FC<{ready: boolean; handle: number}> = ({ready, handle}) => {
  useEffect(() => {
    if (!ready) return undefined;
    const t = setTimeout(() => {
      advance(performance.now());
      continueRender(handle);
    }, 120);
    return () => clearTimeout(t);
  }, [ready, handle]);
  return null;
};

/* ---------------- screen overlays ---------------- */
const Overlay: React.FC<{color: string; o: number}> = ({color, o}) =>
  o > 0.001 ? <AbsoluteFill style={{backgroundColor: color, opacity: o}} /> : null;

/* ---------------- scene ---------------- */
export const Scene: React.FC = () => {
  const f = useCurrentFrame();
  const {width, height, fps, durationInFrames} = useVideoConfig();
  const [handle] = useState(() => delayRender('Loading label font', {timeoutInMilliseconds: 90000}));
  const [ready, setReady] = useState(false);
  const seen = useRef(new Set<number>());
  const onSync = useCallback((id: number) => {
    seen.current.add(id);
    if (seen.current.size >= TEXT_COUNT) setReady(true);
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 45000);
    return () => clearTimeout(t);
  }, []);

  const fadeIn = kf(f, [0, 10], [1, 0]);
  const impact = kf(f, [274, 276, 283], [0, 0.6, 0]);
  const whip = kf(f, [318, 329, 331, 342], [0, 1, 1, 0]);
  const lightning = actOf(f) === 1 || actOf(f) === 2 ? flashAt(f) * 0.14 : 0;
  const climbWhite = kf(f, [562, 569, 571, 580], [0, 0.9, 0.9, 0]);
  const doorWhite = kf(f, [848, 865, 867, 890], [0, 1, 1, 0]);

  return (
    <AbsoluteFill style={{backgroundColor: '#000006'}}>
      <ThreeCanvas
        width={width}
        height={height}
        flat
        dpr={SUPERSAMPLE}
        camera={{fov: 30, near: 0.1, far: 500, position: [0, 4.4, 20]}}
        gl={{antialias: true, preserveDrawingBuffer: true}}
      >
        <World f={f} fps={fps} onSync={onSync} />
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur luminanceThreshold={0.85} intensity={0.65} />
          <Vignette eskil={false} offset={0.2} darkness={0.45} />
        </EffectComposer>
        <Redraw ready={ready} handle={handle} />
      </ThreeCanvas>

      {whip > 0.001 && (
        <AbsoluteFill
          style={{
            opacity: whip,
            backgroundImage: 'repeating-linear-gradient(180deg, #020618 0px, #0D2150 46px, #020618 93px)',
            transform: `translateY(${(f % 4) * 23}px) scale(1.15)`,
          }}
        />
      )}
      <Overlay color="#FFF1CC" o={impact} />
      <Overlay color="#CFE0FF" o={lightning} />
      <Overlay color="#DCE8FF" o={climbWhite} />
      <Overlay color="#FFE7B8" o={doorWhite} />
      <Overlay color="#000006" o={fadeIn} />

      <SoundFX total={durationInFrames} />
    </AbsoluteFill>
  );
};
