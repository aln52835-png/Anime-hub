import React, {useMemo, useState} from 'react';
import {Audio, Sequence, continueRender, delayRender, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import * as THREE from 'three';
import {ThreeCanvas} from '@remotion/three';
import {useThree} from '@react-three/fiber';
import {Billboard, Text} from '@react-three/drei';
import {Bloom, EffectComposer, Vignette} from '@react-three/postprocessing';

/* ============================ AUDIO ENGINE ============================ */
const SR = 44100;
const BAR = 56.25; // one bar at 128 BPM, in frames at 30fps

const seeded = (n: number): number => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const createWavDataUri = (dur: number, fn: (t: number, noise: number, low: number) => number): string => {
  const n = Math.floor(SR * dur);
  const bytes = new Uint8Array(44 + n * 2);
  const view = new DataView(bytes.buffer);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SR, true);
  view.setUint32(28, SR * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  str(36, 'data');
  view.setUint32(40, n * 2, true);
  let low = 0;
  let seed = 12345;
  for (let i = 0; i < n; i++) {
    seed = (seed * 16807) % 2147483647;
    const noise = (seed / 2147483647) * 2 - 1;
    low += (noise - low) * 0.08;
    const edge = Math.min(1, i / 80, (n - i) / 200);
    const v = Math.max(-1, Math.min(1, fn(i / SR, noise, low) * edge));
    view.setInt16(44 + i * 2, v * 32767, true);
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  }
  return 'data:audio/wav;base64,' + btoa(bin);
};

const sin = (f: number, t: number) => Math.sin(2 * Math.PI * f * t);
const env = (t: number, k: number) => (t < 0 ? 0 : Math.exp(-t * k));
const BEAT = 60 / 128;

const kick = (t: number) => Math.tanh(3 * Math.sin(2 * Math.PI * (48 * t + 3.5 * (1 - env(t, 30)))) * env(t, 9));

type Track = 'intro' | 'drop' | 'sun';

const musicBar = (kind: Track): string =>
  createWavDataUri(BEAT * 4, (t, noise, low) => {
    const beat = Math.floor(t / BEAT);
    const bt = t - beat * BEAT;
    const e = Math.floor(t / (BEAT / 2));
    const et = t - e * (BEAT / 2);
    if (kind === 'sun') {
      const chord = [261.6, 329.6, 392, 493.9].reduce((a, f) => a + sin(f, t) + 0.3 * sin(f * 2, t), 0) * 0.045;
      const arp = [523, 659, 784, 988, 784, 659, 784, 1046][e % 8];
      return chord + sin(arp, et) * env(et, 7) * 0.14;
    }
    const bassNote = [55, 55, 65.4, 49][beat % 4];
    const bass = Math.tanh(2.5 * sin(bassNote, bt)) * env(bt, 3.5);
    const bell = [440, 440, 523, 440, 392, 440, 330, 392][e % 8];
    const cow = (sin(bell, et) + 0.5 * sin(bell * 1.5, et)) * env(et, 14);
    if (kind === 'intro') return bass * 0.22 + cow * 0.07 + (beat === 0 ? kick(bt) * 0.3 : 0);
    const snare = beat % 2 === 1 ? (noise - low) * env(bt, 18) * 0.28 : 0;
    const hat = (noise - low) * env(et, 60) * 0.12;
    return Math.tanh(1.3 * (kick(bt) * 0.55 + bass * 0.32 + snare + hat + cow * 0.12)) * 0.8;
  });

const SOUNDS = {
  intro: musicBar('intro'),
  drop: musicBar('drop'),
  sun: musicBar('sun'),
  step: createWavDataUri(0.16, (t, _n, low) => low * env(t, 28) * 2 + sin(90, t) * env(t, 35) * 0.5),
  chime: createWavDataUri(1.1, (t) => (sin(880, t) + sin(1318, t) * 0.6 + sin(1760, t) * 0.3) * env(t, 3.5) * 0.35),
  pop: createWavDataUri(0.18, (t) => sin(420 + 1600 * t, t) * env(t, 22) * 0.7),
  whoosh: createWavDataUri(0.55, (t, noise, low) => (low * 2.5 + noise * 0.1) * Math.sin((Math.PI * t) / 0.55) ** 2 * 0.7),
  riser: createWavDataUri(1.4, (t, noise) => (sin(150 + 260 * t, t) * 0.25 + noise * 0.12) * (t / 1.4) ** 2),
  slam: createWavDataUri(1.2, (t, noise, low) => Math.tanh(3 * (sin(42, t) * env(t, 4) + low * env(t, 9) * 3 + noise * env(t, 30) * 0.5)) * 0.85),
  shatter: createWavDataUri(1.3, (t, noise, low) => {
    let tink = 0;
    for (let i = 0; i < 14; i++) {
      const d = t - seeded(i) * 0.5;
      if (d > 0) tink += sin(2200 + seeded(i + 40) * 4200, d) * env(d, 18) * 0.1;
    }
    return tink + (noise - low) * env(t, 7) * 0.4;
  }),
  thunder: createWavDataUri(2.2, (t, noise, low) => (noise - low) * env(t, 22) * 0.5 + low * env(t, 1.6) * 2.2),
  snap: createWavDataUri(0.9, (t, noise) => noise * env(t, 25) * 0.7 + sin(1200 - 700 * t, t) * env(t, 6) * 0.35),
  dissolve: createWavDataUri(1.8, (t, noise, low) => (noise - low) * 0.18 * Math.sin((Math.PI * t) / 1.8) + sin(300 - 110 * t, t) * env(t, 2) * 0.2),
  rain: createWavDataUri(2, (_t, noise, low) => (noise * 0.35 - low) * 0.22),
};

const SFX: Array<[number, keyof typeof SOUNDS, number]> = [
  [8, 'step', 0.4], [20, 'step', 0.4], [32, 'step', 0.4], [48, 'whoosh', 0.35], [88, 'chime', 0.55], [92, 'pop', 0.5],
  [120, 'whoosh', 0.4], [134, 'pop', 0.45], [146, 'pop', 0.45], [158, 'pop', 0.45], [196, 'chime', 0.3],
  [228, 'riser', 0.6], [276, 'slam', 0.9], [280, 'shatter', 0.7], [292, 'whoosh', 0.6],
  [342, 'step', 0.5], [354, 'step', 0.5], [366, 'step', 0.5], [378, 'step', 0.5], [390, 'step', 0.5], [402, 'step', 0.5],
  [412, 'whoosh', 0.5], [420, 'thunder', 0.4], [436, 'slam', 0.45], [471, 'slam', 0.5],
  [492, 'whoosh', 0.55], [504, 'thunder', 0.35], [540, 'snap', 0.8], [544, 'chime', 0.45],
  [584, 'thunder', 0.45], [600, 'step', 0.4], [624, 'step', 0.4], [648, 'step', 0.4], [672, 'step', 0.4],
  [692, 'thunder', 0.55], [724, 'whoosh', 0.45], [764, 'dissolve', 0.7],
  [850, 'riser', 0.35], [868, 'chime', 0.6], [962, 'pop', 0.3], [990, 'chime', 0.35],
];

const SoundTrack: React.FC = () => {
  const bars: React.ReactNode[] = [];
  const addBars = (from: number, to: number, key: Track, volume: number) => {
    for (let i = 0; Math.round(from + i * BAR) < to; i++) {
      const s = Math.round(from + i * BAR);
      const len = Math.min(to, Math.round(from + (i + 1) * BAR)) - s;
      bars.push(
        <Sequence key={`${key}${i}`} from={s} durationInFrames={len}>
          <Audio src={SOUNDS[key]} volume={volume} />
        </Sequence>,
      );
    }
  };
  addBars(0, 258, 'intro', 0.5);
  addBars(270, 810, 'drop', 0.55);
  addBars(852, 1050, 'sun', 0.7);
  return (
    <>
      {bars}
      {Array.from({length: 8}, (_, i) => (
        <Sequence key={`rain${i}`} from={330 + i * 60} durationInFrames={60}>
          <Audio src={SOUNDS.rain} volume={0.35} />
        </Sequence>
      ))}
      {SFX.map(([from, key, volume]) => (
        <Sequence key={`${key}-${from}`} from={from} durationInFrames={Math.min(70, 1050 - from)}>
          <Audio src={SOUNDS[key]} volume={volume} />
        </Sequence>
      ))}
    </>
  );
};

/* ============================ MATH HELPERS ============================ */
type V3 = [number, number, number];

const clampOpts = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
const kf = (f: number, i: number[], o: number[]) => interpolate(f, i, o, clampOpts);
const ease = (f: number, a: number, b: number) => {
  const t = kf(f, [a, b], [0, 1]);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mix3 = (a: V3, b: V3, t: number): V3 => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];
const stairY = (x: number) => Math.max(0, Math.min(14, (x - 12) * 0.875));

/* ============================ CHARACTER RIG ============================ */
type Pose = {
  lean: number; head: number;
  shL: number; shR: number; elL: number; elR: number;
  hipL: number; hipR: number; knL: number; knR: number;
  spread: number; cross: number;
};

const IDLE: Pose = {lean: 0.02, head: 0, shL: 0.04, shR: -0.04, elL: 0.12, elR: 0.12, hipL: 0, hipR: 0, knL: 0, knR: 0, spread: 0.09, cross: 0};
const pose = (p: Partial<Pose>): Pose => ({...IDLE, ...p});

const blend = (a: Pose, b: Pose, t: number): Pose => {
  const out = {...a};
  (Object.keys(out) as Array<keyof Pose>).forEach((k) => {
    out[k] = mix(a[k], b[k], t);
  });
  return out;
};

const walk = (phase: number, amp = 1): Pose =>
  pose({
    lean: 0.08 * amp,
    hipL: 0.55 * amp * Math.sin(phase),
    hipR: -0.55 * amp * Math.sin(phase),
    knL: amp * (0.1 + 0.8 * Math.max(0, Math.cos(phase))),
    knR: amp * (0.1 + 0.8 * Math.max(0, -Math.cos(phase))),
    shL: -0.45 * amp * Math.sin(phase),
    shR: 0.45 * amp * Math.sin(phase),
    elL: 0.35,
    elR: 0.35,
  });

const SIT = pose({lean: -0.1, hipL: 1.5, hipR: 1.45, knL: 1.5, knR: 1.45, shL: 0.4, shR: 0.35, elL: 1, elR: 1.1});

const hipHeight = (p: Pose) => {
  const leg = (h: number, k: number) => 0.55 * Math.cos(h) + 0.55 * Math.cos(h - k);
  return Math.max(0.3, leg(p.hipL, p.knL), leg(p.hipR, p.knR)) + 0.07;
};

type Skin = {fill: string; line: string; emissive: string; glow: number; lineGlow: boolean};
const HERO: Skin = {fill: '#F8F9FA', line: '#141B2E', emissive: '#8A93B0', glow: 0.22, lineGlow: false};
const EGO: Skin = {fill: '#FF2A5F', line: '#FFB703', emissive: '#FF2A5F', glow: 0.55, lineGlow: true};
const CROWD: Skin = {fill: '#D5D9E4', line: '#141B2E', emissive: '#59627E', glow: 0.25, lineGlow: false};

const Fill: React.FC<{s: Skin}> = ({s}) => (
  <meshStandardMaterial color={s.fill} roughness={0.4} metalness={0.05} emissive={s.emissive} emissiveIntensity={s.glow} depthWrite depthTest />
);
const Line: React.FC<{s: Skin}> = ({s}) => (
  <meshBasicMaterial color={s.line} side={THREE.BackSide} toneMapped={!s.lineGlow} depthWrite depthTest />
);

/* Capsule segment with an ink outline. Spans from y=0 to y=len (dir=1) or down (dir=-1). */
const Limb: React.FC<{len: number; r: number; s: Skin; dir?: 1 | -1}> = ({len, r, s, dir = -1}) => (
  <group position={[0, (dir * len) / 2, 0]}>
    <mesh castShadow>
      <capsuleGeometry args={[r, len, 6, 14]} />
      <Fill s={s} />
    </mesh>
    <mesh>
      <capsuleGeometry args={[r + 0.028, len, 6, 14]} />
      <Line s={s} />
    </mesh>
  </group>
);

const Ball: React.FC<{r: number; s: Skin; p: V3; sc?: V3}> = ({r, s, p, sc = [1, 1, 1]}) => (
  <group position={p} scale={sc}>
    <mesh castShadow>
      <sphereGeometry args={[r, 24, 20]} />
      <Fill s={s} />
    </mesh>
    <mesh>
      <sphereGeometry args={[r + 0.03, 24, 20]} />
      <Line s={s} />
    </mesh>
  </group>
);

const Man: React.FC<{at: V3; yaw: number; p: Pose; s: Skin; scale?: number; hip?: number; tipZ?: number}> = ({at, yaw, p, s, scale = 1, hip, tipZ = 0}) => {
  const h = hip ?? hipHeight(p);
  const arm = (side: 1 | -1, sh: number, el: number) => (
    <group position={[side * 0.14, 0.68, 0]} rotation={[-sh, 0, side * (p.spread - p.cross * 0.5)]}>
      <Limb len={0.42} r={0.058} s={s} />
      <group position={[0, -0.42, 0]} rotation={[-el, 0, -side * p.cross * 1.5]}>
        <Limb len={0.4} r={0.052} s={s} />
        <Ball r={0.075} s={s} p={[0, -0.42, 0]} />
      </group>
    </group>
  );
  const leg = (side: 1 | -1, hp: number, kn: number) => (
    <group position={[side * 0.085, 0, 0]} rotation={[-hp, 0, 0]}>
      <Limb len={0.55} r={0.066} s={s} />
      <group position={[0, -0.55, 0]} rotation={[kn, 0, 0]}>
        <Limb len={0.55} r={0.058} s={s} />
        <Ball r={0.07} s={s} p={[0, -0.55, 0.07]} sc={[1, 0.8, 2]} />
      </group>
    </group>
  );
  return (
    <group position={at} rotation={[0, 0, tipZ]} scale={scale}>
      <group rotation={[0, yaw, 0]}>
        <group position={[0, h, 0]}>
          {leg(-1, p.hipL, p.knL)}
          {leg(1, p.hipR, p.knR)}
          <group rotation={[p.lean, 0, 0]}>
            <Limb len={0.7} r={0.1} s={s} dir={1} />
            {arm(-1, p.shL, p.elL)}
            {arm(1, p.shR, p.elR)}
            <group position={[0, 0.78, 0]} rotation={[-p.head, 0, 0]}>
              <Limb len={0.12} r={0.045} s={s} dir={1} />
              <Ball r={0.22} s={s} p={[0, 0.32, 0]} />
            </group>
          </group>
        </group>
      </group>
    </group>
  );
};

/* ============================ CHOREOGRAPHY ============================ */
type Actor = {at: V3; yaw: number; p: Pose; hip?: number; tipZ?: number};
const RIGHT = 1.3;
const LEFT = -1.3;

const hero = (f: number): Actor => {
  if (f < 45) {
    const x = kf(f, [0, 42], [0.95, -0.45]);
    return {at: [x, 0, 0], yaw: LEFT, p: blend(walk(x * 4.2), pose({shL: 0.7, elL: 0.6}), ease(f, 36, 45))};
  }
  if (f < 108) {
    const proud = ease(f, 94, 108);
    return {at: [-0.4, 0, 0], yaw: mix(LEFT, 0.9, ease(f, 45, 58)), p: blend(IDLE, pose({head: 0.35, lean: -0.08, cross: 1, shL: 0.55, shR: 0.55, elL: 1.5, elR: 1.6}), proud)};
  }
  if (f < 180) {
    const x = kf(f, [108, 172], [-0.4, 7.4]);
    const w = walk(x * 3.1);
    const p = blend(w, SIT, ease(f, 170, 180));
    return {at: [x, 0, 0], yaw: mix(RIGHT, 0.55, ease(f, 170, 180)), p};
  }
  if (f < 255) return {at: [7.4, 0, 0], yaw: 0.55, p: {...SIT, head: 0.08 * Math.sin(f / 14)}};
  if (f < 330) {
    const notice = blend(SIT, pose({...SIT, lean: 0.35, head: 0.1}), ease(f, 255, 266));
    const grab = pose({shL: 2.9, shR: 2.9, elL: 0.5, elR: 0.5, spread: 0.2});
    const slam = pose({lean: 0.55, shL: 0.8, shR: 0.8, elL: 0.2, elR: 0.2, knL: 0.35, knR: 0.35, hipL: 0.25, hipR: 0.25});
    let p = blend(notice, IDLE, ease(f, 266, 270));
    p = blend(p, grab, ease(f, 269, 272));
    p = blend(p, slam, ease(f, 272, 276));
    p = blend(p, IDLE, ease(f, 286, 298));
    if (f >= 304) p = walk(f * 0.45);
    const x = kf(f, [304, 329], [7.4, 9.6]);
    return {at: [x, 0, 0], yaw: mix(0.55, RIGHT, ease(f, 296, 306)), p};
  }
  if (f < 570) {
    const x = kf(f, [330, 410, 490, 545, 569], [12, 19, 22, 22.5, 28]);
    let p = walk(x * 5, 1.1);
    let lift = 0;
    if (f >= 424 && f <= 448) {
      const j = Math.sin((Math.PI * (f - 424)) / 24);
      lift = j * 1.15;
      p = blend(p, pose({hipL: 1.2, knL: 1.7, hipR: 0.9, knR: 1.5, shL: 2, shR: 2, lean: 0.2}), j);
    }
    const duck = ease(f, 458, 466) * (1 - ease(f, 478, 486));
    p = blend(p, pose({lean: 0.6, head: -0.2, hipL: 1.3, knL: 2, hipR: 0.9, knR: 1.8, shL: 2.2, shR: 2.3, elL: 1.6, elR: 1.6}), duck);
    const kneel = ease(f, 496, 512) * (1 - ease(f, 538, 546));
    const strain = f > 526 && f < 540 ? Math.sin(f * 2.4) * 0.06 : 0;
    p = blend(p, pose({lean: 0.5 + strain, head: -0.25, hipL: 1.4, knL: 1.5, hipR: -0.1, knR: 1.6, shL: -0.3, shR: -0.2}), kneel);
    const burst = ease(f, 538, 542) * (1 - ease(f, 548, 556));
    p = blend(p, pose({lean: -0.15, head: 0.3, shL: 0.4, shR: 0.4, spread: 1.2}), burst);
    return {at: [x, stairY(x) + lift, 0], yaw: RIGHT, p};
  }
  if (f < 748) {
    const x = kf(f, [570, 690, 700, 722, 748], [28.2, 30.5, 30.5, 32.5, 32.5]);
    const y = kf(f, [570, 690, 700, 722, 748], [14, 25, 25, 25.4, 27.6]);
    const c = Math.sin(y * 4 + x * 3);
    const p = pose({lean: 0.1, shL: 2.7 + 0.35 * c, shR: 2.7 - 0.35 * c, elL: 0.4 - 0.3 * c, elR: 0.4 + 0.3 * c, hipL: 0.55 + 0.4 * c, hipR: 0.55 - 0.4 * c, knL: 1 + 0.5 * c, knR: 1 - 0.5 * c, spread: 0.3});
    return {at: [x, y, 0], yaw: Math.PI, p, hip: 1.05};
  }
  if (f < 870) {
    const up = ease(f, 748, 762);
    const x = kf(f, [748, 790, 810, 842], [32.5, 33.3, 33.3, 36]);
    const z = kf(f, [748, 762, 842, 868], [0, -1.2, -1.2, -3]);
    const moving = (f > 764 && f < 790) || (f > 810 && f < 868);
    const vault = pose({lean: 0.6, hipL: 1.4, knL: 1.8, shL: 0.9, shR: 0.9});
    const p = moving ? walk((x - z) * 3.6) : blend(vault, IDLE, ease(f, 756, 776));
    const yaw = f < 762 ? mix(Math.PI, RIGHT, up) : mix(RIGHT, Math.PI, ease(f, 838, 848));
    return {at: [x, mix(27.6, 28, up), z], yaw, p};
  }
  const x = kf(f, [870, 950], [60, 62.55]);
  const sit = ease(f, 950, 966);
  const typing = f > 972 ? Math.sin(f * 0.9) * 0.12 : 0;
  const work = pose({...SIT, lean: 0.18, head: -0.15, shL: 0.55, shR: 0.55, elL: 1.15 + typing, elR: 1.15 - typing});
  return {at: [x, 28, 0], yaw: RIGHT, p: blend(f < 950 ? walk(x * 3.6, 0.85) : IDLE, work, sit)};
};

const ego = (f: number): Actor & {visible: boolean; scale: number} => {
  const base = {visible: true, scale: 1.15};
  if (f < 108) {
    const x = kf(f, [45, 72], [2.6, 0.55]);
    const lift = ease(f, 70, 80) * (1 - ease(f, 92, 104));
    const raise = pose({shL: 2.3, shR: 2.3, elL: 0.3, elR: 0.3});
    return {...base, visible: f >= 40, at: [x, 0, 0], yaw: LEFT, p: blend(f < 72 ? walk(x * 3.6, 0.8) : IDLE, raise, lift)};
  }
  if (f < 255) {
    const x = kf(f, [108, 168], [0.55, 9]);
    const wave = f > 128 ? Math.sin(f * 0.25) * 0.3 : 0;
    const p = f < 168 ? walk(x * 3) : pose({shR: 1.9 + wave, elR: 0.7, lean: -0.05});
    return {...base, at: [x, 0, -0.35], yaw: f < 168 ? RIGHT : -0.8, p};
  }
  if (f < 330) {
    const block = ease(f, 256, 268);
    const recoil = ease(f, 275, 284);
    const x = mix(mix(9, 8.55, block), 9.35, recoil);
    const open = pose({shL: 1.4, shR: 1.4, spread: 1.2});
    const back = pose({lean: -0.45, shL: 2, shR: 1.7, spread: 0.6, hipR: 0.5, knR: 0.6});
    return {...base, at: [x, 0, -0.6], yaw: -0.8, p: blend(open, back, recoil)};
  }
  if (f < 570) {
    const h = hero(f);
    const leap = Math.sin(Math.PI * kf(f, [410, 428], [0, 1]));
    const x = h.at[0] + 1.85;
    const throwing = Math.max(0, Math.sin((f - 414) * 0.18));
    const p = f < 408 ? walk(x * 5) : pose({lean: 0.15, shR: f < 490 ? 1 + 1.8 * throwing : 1.5, shL: f < 490 ? 0.4 : 1.5, elL: 0.3, elR: 0.3, hipL: 0.3, hipR: -0.3, knL: 0.3});
    return {...base, at: [x, stairY(x) + leap * 1.2, -0.1], yaw: LEFT, p};
  }
  if (f < 690) return {...base, visible: false, at: [31, 27, 0], yaw: LEFT, p: IDLE};
  const swell = ease(f, 692, 712);
  const flick = f > 765 ? seeded(f) > ease(f, 765, 786) : true;
  return {
    visible: flick && f < 788,
    scale: mix(1.15, 1.5, swell),
    at: [30.9, 27, 0.1],
    yaw: f < 732 ? -0.7 : 0.6,
    p: pose({shL: 1.3, shR: 1.3, spread: 1.1, head: f > 760 ? -0.4 : 0.15, lean: f > 760 ? 0.3 : 0}),
  };
};

/* ============================ CAMERA ============================ */
const camera = (f: number): {pos: V3; look: V3} => {
  if (f < 330) {
    const i = [0, 75, 95, 120, 180, 255, 265, 282, 302, 330];
    const k = (o: number[]) => kf(f, i, o);
    let pos: V3 = [k([0, 0, -0.15, 0, 9.9, 10, 7.9, 8, 10.6, 12.2]), k([1.9, 1.9, 2.1, 1.9, 2.1, 2.1, 1.7, 1.8, 2.2, 2.3]), k([9.3, 9.3, 8, 9.1, 9.2, 9, 6.4, 7, 9, 10.5])];
    let look: V3 = [k([0, 0, -0.2, 0, 8.1, 8.2, 7.6, 7.9, 10.8, 12.8]), k([1.5, 1.5, 1.8, 1.5, 1.45, 1.45, 1.1, 1.2, 1.5, 1.5]), 0];
    if (f >= 270 && f < 285) {
      const a = 0.2 * (1 - (f - 270) / 15);
      pos = [pos[0] + a * Math.sin(f * 7.3), pos[1] + a * Math.cos(f * 9.1), pos[2]];
      look = [look[0] + a * Math.sin(f * 5.7), look[1], look[2]];
    }
    return {pos, look};
  }
  const h = hero(f);
  const [x, y] = h.at;
  if (f < 870) {
    const stairs = {look: [x + 0.8, stairY(x) + 1.5, 0] as V3, pos: [x - 0.4, stairY(x) + 2.3, 10.5] as V3};
    const climb = {look: [x + 0.3, y + 1.4, 0] as V3, pos: [x + 0.3, y + 0.9, 10] as V3};
    const top = {look: [31.7, 27.9, 0] as V3, pos: [27.8, 29.6, 9.2] as V3};
    const door = {look: [x, 29.3, h.at[2]] as V3, pos: [x - 1.2, 30, h.at[2] + 8.6] as V3};
    let c = {look: mix3(stairs.look, climb.look, ease(f, 562, 598)), pos: mix3(stairs.pos, climb.pos, ease(f, 562, 598))};
    c = {look: mix3(c.look, top.look, ease(f, 672, 705)), pos: mix3(c.pos, top.pos, ease(f, 672, 705))};
    c = {look: mix3(c.look, door.look, ease(f, 778, 815)), pos: mix3(c.pos, door.pos, ease(f, 778, 815))};
    const hit = [436, 471, 540].find((s) => f >= s && f < s + 12);
    if (hit !== undefined) {
      const a = 0.16 * (1 - (f - hit) / 12);
      c.pos = [c.pos[0] + a * Math.sin(f * 8), c.pos[1] + a * Math.cos(f * 11), c.pos[2]];
    }
    return c;
  }
  const wide = ease(f, 930, 1050);
  return {
    look: mix3([x + 0.35, 29.3, 0], [62.9, 29.7, 0], wide),
    pos: mix3([x + 0.35, 29.8, 8.4], [62.9, 32, 18], wide),
  };
};

const CameraRig: React.FC<{frame: number}> = ({frame}) => {
  const cam = useThree((s) => s.camera);
  const {pos, look} = camera(frame);
  cam.position.set(...pos);
  cam.lookAt(...look);
  cam.updateMatrixWorld();
  return null;
};

/* ============================ PARTICLES ============================ */
const Particles: React.FC<{
  count: number;
  geo: () => THREE.BufferGeometry;
  colors: string[];
  opacity?: number;
  set: (i: number, o: THREE.Object3D) => void;
}> = ({count, geo, colors, opacity = 1, set}) => {
  const mesh = useMemo(() => {
    const m = new THREE.InstancedMesh(geo(), new THREE.MeshBasicMaterial({transparent: true, toneMapped: false, depthWrite: false}), count);
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) m.setColorAt(i, c.set(colors[i % colors.length]));
    m.frustumCulled = false;
    return m;
  }, []);
  const o = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    o.position.set(0, 0, 0);
    o.rotation.set(0, 0, 0);
    o.scale.set(1, 1, 1);
    set(i, o);
    o.updateMatrix();
    mesh.setMatrixAt(i, o.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  (mesh.material as THREE.MeshBasicMaterial).opacity = opacity;
  return <primitive object={mesh} />;
};

/* ============================ WORLD PIECES ============================ */
const Box: React.FC<{p: V3; s: V3; c: string; r?: V3; e?: string; ei?: number; o?: number; shadow?: boolean}> = ({p, s, c, r = [0, 0, 0], e = '#000000', ei = 0, o = 1, shadow = true}) => (
  <mesh position={p} rotation={r} castShadow={shadow && o === 1} receiveShadow>
    <boxGeometry args={s} />
    <meshStandardMaterial color={c} roughness={0.75} metalness={0.15} emissive={e} emissiveIntensity={ei} transparent={o < 1} opacity={o} depthWrite={o === 1} depthTest />
  </mesh>
);

const Glow: React.FC<{p: V3; s: V3; c: string; o?: number; r?: V3}> = ({p, s, c, o = 1, r = [0, 0, 0]}) => (
  <mesh position={p} rotation={r}>
    <boxGeometry args={s} />
    <meshBasicMaterial color={c} toneMapped={false} transparent={o < 1} opacity={o} depthWrite={o === 1} depthTest />
  </mesh>
);

const Crown: React.FC<{p: V3; tilt: number}> = ({p, tilt}) => {
  const gold = <meshStandardMaterial color="#FFD166" emissive="#FFB703" emissiveIntensity={1.4} metalness={0.6} roughness={0.3} depthWrite depthTest />;
  return (
    <group position={p} rotation={[0.25, 0, tilt]}>
      <mesh>
        <cylinderGeometry args={[0.2, 0.2, 0.1, 24, 1, true]} />
        <meshStandardMaterial color="#FFD166" emissive="#FFB703" emissiveIntensity={1.4} side={THREE.DoubleSide} depthWrite depthTest />
      </mesh>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <mesh key={i} position={[Math.cos((i * Math.PI) / 3) * 0.19, 0.13, Math.sin((i * Math.PI) / 3) * 0.19]}>
          <coneGeometry args={[0.055, 0.18, 8]} />
          {gold}
        </mesh>
      ))}
    </group>
  );
};

const RoomScene: React.FC<{f: number}> = ({f}) => {
  const glassGone = f >= 278;
  const holo = (i: number) => ease(f, 134 + i * 12, 146 + i * 12);
  const mirror = ease(f, 190, 208);
  const dust = f > 150;
  return (
    <group>
      {/* floor, walls, ceiling beam */}
      <Box p={[3.5, -0.25, -0.5]} s={[16, 0.5, 5]} c="#181C26" />
      <Box p={[2.1, 3, -2]} s={[12.2, 6, 0.2]} c="#181C26" />
      <Box p={[10.9, 3, -2]} s={[0.8, 6, 0.2]} c="#181C26" />
      <Box p={[9.35, 4.9, -2]} s={[2.3, 2.2, 0.2]} c="#181C26" />
      <Box p={[3.5, 5.1, -1.2]} s={[16, 0.25, 2]} c="#232838" />
      {[-2.8, 4.4].map((x) => (
        <Box key={x} p={[x, 2.5, -1.75]} s={[0.22, 5, 0.3]} c="#232838" />
      ))}
      {/* hanging lamps */}
      {[0, 7.6].map((x) => (
        <group key={x}>
          <Box p={[x, 4.5, -1]} s={[0.02, 1, 0.02]} c="#0D0F14" />
          <Glow p={[x, 3.95, -1]} s={[0.34, 0.12, 0.34]} c="#FFE3B0" />
          <pointLight position={[x, 3.6, -0.6]} color="#FFCF8A" intensity={9} distance={7} />
        </group>
      ))}
      {/* workbench with blueprint tools */}
      <group position={[-1.3, 0, -0.45]}>
        <Box p={[0, 1.02, 0]} s={[1.15, 0.1, 0.8]} c="#7A5233" />
        {[-0.48, 0.48].map((x) => (
          <Box key={x} p={[x, 0.485, 0]} s={[0.1, 0.97, 0.7]} c="#5C3D27" />
        ))}
        <Glow p={[-0.12, 1.085, 0.05]} s={[0.6, 0.015, 0.45]} c="#2A7BFF" />
        <Box p={[0.32, 1.11, 0.1]} s={[0.3, 0.06, 0.07]} c="#6FE7FF" e="#6FE7FF" ei={1.2} r={[0, 0.5, 0]} />
        <Box p={[0.3, 1.19, -0.22]} s={[0.14, 0.22, 0.14]} c="#6FE7FF" e="#3BC9FF" ei={1} />
        <pointLight position={[0, 1.6, 0.3]} color="#4FB6FF" intensity={3} distance={2.5} />
      </group>
      {dust && (
        <Particles count={40} geo={() => new THREE.SphereGeometry(0.014, 6, 6)} colors={['#B9BFD4']} opacity={0.6} set={(i, o) => {
          o.position.set(-2 + seeded(i) * 1.5, 1.1 + ((((seeded(i + 9) * 2.5 - (f * (0.004 + seeded(i + 2) * 0.004))) % 2.5) + 2.5) % 2.5), -0.3 + seeded(i + 5) * 0.5);
        }} />
      )}
      {/* ALREADY THE BEST pedestal */}
      {f >= 90 && f < 135 && (
        <group position={[0.15, 0, -0.9]} scale={[1, ease(f, 90, 100), 1]}>
          <Box p={[0, 0.3, 0]} s={[0.55, 0.6, 0.45]} c="#232838" />
          <Glow p={[0, 0.62, 0]} s={[0.62, 0.05, 0.52]} c="#FF4FD8" />
          <Glow p={[0, 1.9, 0]} s={[0.03, 2.55, 0.03]} c="#FF4FD8" o={0.5} />
          <Box p={[0, 3.4, 0]} s={[2.3, 0.55, 0.08]} c="#2A1030" e="#FF4FD8" ei={0.35} />
          <Glow p={[0, 3.7, 0.05]} s={[2.36, 0.04, 0.02]} c="#FF4FD8" />
          <Glow p={[0, 3.1, 0.05]} s={[2.36, 0.04, 0.02]} c="#FF4FD8" />
        </group>
      )}
      {/* velvet throne */}
      {f >= 140 && (
        <group position={[7.33, 0, -0.1]} scale={ease(f, 140, 158)}>
          <Box p={[0, 0.5, -0.12]} s={[0.9, 0.16, 0.75]} c="#9B1D30" />
          <Box p={[0, 1.25, -0.52]} s={[0.95, 1.55, 0.18]} c="#9B1D30" />
          {[-0.5, 0.5].map((x) => (
            <group key={x}>
              <Box p={[x, 0.72, -0.15]} s={[0.14, 0.3, 0.72]} c="#7C1526" />
              <Box p={[x * 0.85, 0.21, 0.1]} s={[0.09, 0.42, 0.09]} c="#C9A227" />
              <Box p={[x * 0.85, 2.1, -0.52]} s={[0.14, 0.14, 0.14]} c="#C9A227" e="#C9A227" ei={0.6} />
            </group>
          ))}
        </group>
      )}
      {/* holographic screens */}
      {!glassGone && [[6.65, 3.0], [8.0, 3.55], [9.2, 2.85]].map(([x, y], i) => holo(i) > 0 && (
        <group key={x} position={[x, y + Math.sin(f / 16 + i) * 0.05, -0.9]} scale={holo(i)}>
          <Glow p={[0, 0, 0]} s={[1.05, 0.58, 0.02]} c="#1FD8FF" o={0.2} />
          <Glow p={[0, 0.3, 0.01]} s={[1.08, 0.03, 0.02]} c="#54E8FF" />
          <Glow p={[0, -0.3, 0.01]} s={[1.08, 0.03, 0.02]} c="#54E8FF" />
        </group>
      ))}
      {/* mirror with golden cape */}
      {!glassGone && mirror > 0 && (
        <group position={[6.55, 0, -1.3]} scale={[1, mirror, 1]}>
          <Box p={[0, 1.6, 0]} s={[1.25, 2.9, 0.08]} c="#C9A227" e="#C9A227" ei={0.35} />
          <Box p={[0, 1.6, 0.05]} s={[1.1, 2.75, 0.02]} c="#27344F" e="#27344F" ei={0.6} />
          <mesh position={[0, 1.15, 0.09]}>
            <coneGeometry args={[0.48, 1.6, 3, 1]} />
            <meshBasicMaterial color="#FFD166" toneMapped={false} transparent opacity={0.65} depthWrite={false} />
          </mesh>
          <mesh position={[0, 2.18, 0.1]}>
            <circleGeometry args={[0.17, 20]} />
            <meshBasicMaterial color="#FFF1C4" toneMapped={false} />
          </mesh>
        </group>
      )}
      {/* glass exit wall */}
      {!glassGone && (
        <group position={[9.35, 1.9, -1.9]}>
          <Box p={[0, 0, 0]} s={[2.3, 3.8, 0.04]} c="#9FDcff" o={f < 255 ? 0.55 : kf(f, [255, 268], [0.55, 0.12])} />
          {[-1.15, -0.35, 0.45, 1.15].map((x) => (
            <Glow key={x} p={[x, 0, 0.04]} s={[0.035, 3.8, 0.02]} c="#3A8FB7" />
          ))}
          <Glow p={[0, 1.9, 0.04]} s={[2.34, 0.04, 0.02]} c="#6FE7FF" />
        </group>
      )}
      {/* climbers on the mountain outside */}
      {f >= 120 && (
        <group>
          {Array.from({length: 22}, (_, i) => (
            <Box key={i} p={[7.4 + i * 0.27, -0.6 + i * 0.22, -4.6]} s={[0.29, 0.14, 0.9]} c="#2A3145" shadow={false} />
          ))}
          {Array.from({length: 14}, (_, i) => {
            const u = (seeded(i) * 5 + f * 0.012) % 5;
            const x = 7.4 + u;
            return <Man key={i} at={[x, -0.53 + (u / 0.27) * 0.22, -4.4 - (i % 3) * 0.2]} yaw={RIGHT} p={walk(f * 0.22 + i * 1.7)} s={CROWD} scale={0.45} />;
          })}
          <Glow p={[12.4, 4.4, -5]} s={[0.5, 0.5, 0.1]} c="#FFF3D0" />
        </group>
      )}
      {/* shatter burst */}
      {f >= 277 && f < 345 && (
        <Particles count={110} geo={() => new THREE.TetrahedronGeometry(0.09)} colors={['#FFD166', '#54E8FF', '#FFE9A8']} opacity={kf(f, [320, 344], [1, 0])} set={(i, o) => {
          const t = f < 283 ? 0.035 : (f - 282) / 30;
          const src: V3[] = [[7.95, 0.15, 0.2], [6.55, 1.7, -1.2], [8, 3.4, -0.9], [9.35, 2, -1.8]];
          const s = src[i % 4];
          const x = s[0] + (seeded(i) - 0.5) * 0.7 + (seeded(i + 1) - 0.4) * 5 * t;
          const y = s[1] + (seeded(i + 2) - 0.5) * 0.8 + (1 + seeded(i + 3) * 4) * t - 5 * t * t;
          const z = s[2] + seeded(i + 4) * 2.4 * t;
          o.position.set(x, Math.max(0.05, y), z);
          const spin = y > 0.05 ? t : 0.4;
          o.rotation.set(spin * 9 * seeded(i + 5), spin * 7, i);
          o.scale.setScalar(0.5 + seeded(i + 6) * 1.1);
        }} />
      )}
    </group>
  );
};

const Bolt: React.FC<{x: number; y: number; seed: number}> = ({x, y, seed}) => {
  let px = x;
  return (
    <group>
      {Array.from({length: 7}, (_, i) => {
        const nx = px + (seeded(seed + i) - 0.5) * 1.3;
        const dx = nx - px;
        const cx = (px + nx) / 2;
        px = nx;
        return <Glow key={i} p={[cx, y - i * 0.8, -7]} s={[0.07, Math.hypot(dx, 0.8), 0.05]} c="#DDE8FF" r={[0, 0, Math.atan2(dx, 0.8)]} />;
      })}
    </group>
  );
};

const FLASHES = [420, 504, 584, 692, 726, 750];
const flashAt = (f: number) => FLASHES.find((s) => f >= s && f < s + 7 && f !== s + 3);

const Boulder: React.FC<{f: number; hit: number; duck: boolean}> = ({f, hit, duck}) => {
  if (f < hit - 14 || f > hit + 22) return null;
  const x = hero(hit).at[0] + (hit - f) * 0.14;
  const hop = duck ? 1.75 * Math.exp(-(((f - hit) / 9) ** 2)) : 0;
  const y = stairY(x) + 0.44 + hop;
  return (
    <group position={[x, y, 0.05]}>
      <mesh rotation={[0, 0, f * 0.3]} castShadow>
        <dodecahedronGeometry args={[0.42, 0]} />
        <meshStandardMaterial color="#2B2F3A" roughness={0.9} flatShading emissive="#5A0014" emissiveIntensity={0.5} depthWrite depthTest />
      </mesh>
    </group>
  );
};

const Chain: React.FC<{a: V3; b: V3; reach: number; sag: number}> = ({a, b, reach, sag}) => (
  <group>
    {Array.from({length: 18}, (_, i) => {
      const u = (i / 17) * reach;
      const p = mix3(a, b, u);
      return (
        <mesh key={i} position={[p[0], p[1] - Math.sin(Math.PI * (i / 17)) * sag, p[2]]} rotation={[i % 2 ? Math.PI / 2 : 0, 0, Math.atan2(b[1] - a[1], b[0] - a[0])]}>
          <torusGeometry args={[0.07, 0.022, 8, 14]} />
          <meshBasicMaterial color="#FF003C" toneMapped={false} />
        </mesh>
      );
    })}
  </group>
);

const StormScene: React.FC<{f: number}> = ({f}) => {
  const h = hero(f);
  const e = ego(f);
  const [cx, cy] = camera(f).look;
  const flash = flashAt(f);
  const torso: V3 = [h.at[0] + 0.1, h.at[1] + 1.2, 0.18];
  return (
    <group>
      {/* staircase with footstep pulses */}
      {Array.from({length: 32}, (_, i) => {
        const x = 12.25 + i * 0.5;
        const top = (i + 0.5) * 0.4375;
        const near = f < 570 && Math.abs(h.at[0] - x) < 0.35 && h.at[1] - top < 0.3;
        return (
          <group key={i}>
            <Box p={[x, top - 0.6, -0.4]} s={[0.5, 1.2, 1.9]} c="#1C212E" />
            <Glow p={[x, top - 0.012, 0.56]} s={[0.46, 0.025, 0.025]} c={near ? '#FFE6A8' : '#343C52'} />
            {near && <pointLight position={[x, top + 0.2, 0.6]} color="#FFD98A" intensity={2.5} distance={1.8} />}
          </group>
        );
      })}
      <Box p={[10.5, -0.6, -0.4]} s={[3, 1.2, 1.9]} c="#1C212E" />
      {/* cliff, handholds and summit */}
      <Box p={[38, 20.6, -2.05]} s={[20, 14.8, 3]} c="#181C26" />
      {Array.from({length: 24}, (_, i) => {
        const y = 15.6 + i * 0.5;
        const x = kf(y, [15.6, 27.2], [28.3, 30.8]) + (i % 2 ? 0.38 : -0.38);
        return <Box key={i} p={[x, y, -0.45]} s={[0.36, 0.09, 0.22]} c="#56607C" e="#8FA8FF" ei={Math.abs(y - h.at[1] - 2) < 1.2 ? 0.9 : 0.15} />;
      })}
      {[0, 1, 2, 3, 4].map((i) => (
        <Box key={i} p={[32.55 + (i % 2 ? 0.3 : -0.3), 26.2 + i * 0.45, -0.45]} s={[0.4, 0.1, 0.22]} c="#8A7A52" e="#FFD98A" ei={f > 700 ? 1.1 : 0.1} />
      ))}
      <Box p={[30.75, 26.9, -0.1]} s={[1.5, 0.2, 0.9]} c="#2A3145" />
      <Box p={[38, 27.97, -1.55]} s={[12, 0.06, 2.1]} c="#30384E" />
      {/* FEAR boulders */}
      <Boulder f={f} hit={436} duck={false} />
      <Boulder f={f} hit={471} duck />
      {/* EGO aura spikes */}
      {e.visible && ((f >= 410 && f < 570) || f >= 692) && (
        <group position={[e.at[0], e.at[1] + 1.35 * (e.scale / 1.15), e.at[2] - 0.3]} scale={e.scale / 1.15}>
          {Array.from({length: 13}, (_, i) => {
            const a = (i / 13) * Math.PI * 2;
            const len = 0.45 + 0.3 * seeded(i + Math.floor(f / 3));
            return (
              <mesh key={i} position={[Math.cos(a) * 0.75, Math.sin(a) * 1.25, 0]} rotation={[0, 0, Math.atan2(Math.sin(a) * 1.25, Math.cos(a) * 0.75) - Math.PI / 2]}>
                <coneGeometry args={[0.09, len, 6]} />
                <meshBasicMaterial color="#FF003C" toneMapped={false} transparent opacity={0.8} depthWrite={false} />
              </mesh>
            );
          })}
          <pointLight color="#FF003C" intensity={8} distance={5} />
        </group>
      )}
      {/* DOUBT chains, sparks and shockwave */}
      {f >= 490 && f < 540 && (
        <group>
          <Chain a={[e.at[0] - 0.55, e.at[1] + 1.7, 0.15]} b={torso} reach={ease(f, 490, 502)} sag={mix(0.35, 0.05, ease(f, 500, 512))} />
          <Chain a={[e.at[0] - 0.4, e.at[1] + 1.1, 0.2]} b={[torso[0], torso[1] - 0.35, 0.22]} reach={ease(f, 494, 506)} sag={mix(0.45, 0.08, ease(f, 504, 516))} />
        </group>
      )}
      {f >= 540 && f < 570 && (
        <group>
          <mesh position={torso} scale={0.3 + (f - 540) * 0.2}>
            <torusGeometry args={[1, 0.035, 8, 48]} />
            <meshBasicMaterial color="#FFE9B0" toneMapped={false} transparent opacity={kf(f, [540, 566], [1, 0])} depthWrite={false} />
          </mesh>
          <Particles count={60} geo={() => new THREE.OctahedronGeometry(0.045)} colors={['#FF003C', '#FFD166', '#FFFFFF']} opacity={kf(f, [550, 569], [1, 0])} set={(i, o) => {
            const t = (f - 540) / 30;
            o.position.set(22.5 + (seeded(i) - 0.5) * 8 * t + seeded(i + 1), stairY(22.5) + 1.2 + (seeded(i + 2) - 0.3) * 6 * t - 4 * t * t, 0.2 + seeded(i + 3) * t);
          }} />
          <pointLight position={torso} color="#FFE0A0" intensity={kf(f, [540, 565], [30, 0])} distance={8} />
        </group>
      )}
      {/* red lightning around swollen EGO */}
      {f >= 700 && f < 760 && [0, 1, 2, 3].map((i) => (
        <Glow key={i} p={[30.9 + (seeded(i + Math.floor(f / 2)) - 0.5) * 2.2, 28.6 + (seeded(i + 7 + Math.floor(f / 2)) - 0.5) * 2.6, 0.3]} s={[0.04, 0.7, 0.04]} c="#FF003C" r={[0, 0, (seeded(i + f) - 0.5) * 2.4]} />
      ))}
      {/* cracks, then ash */}
      {f >= 760 && e.visible && [0, 1, 2, 3, 4].map((i) => (
        <Glow key={i} p={[30.9 + (seeded(i) - 0.5) * 0.25, 28 + i * 0.35, 0.45]} s={[0.03, 0.4, 0.02]} c="#FFF4D6" r={[0, 0, (seeded(i + 3) - 0.5) * 2]} />
      ))}
      {f >= 766 && f < 815 && (
        <Particles count={140} geo={() => new THREE.TetrahedronGeometry(0.06)} colors={['#3A3A42', '#5B1A28', '#FF5A36']} opacity={kf(f, [792, 814], [1, 0])} set={(i, o) => {
          const t = Math.max(0, f - 766 - seeded(i) * 16) / 30;
          o.position.set(30.9 + (seeded(i + 1) - 0.5) * 0.9 + (seeded(i + 2) - 0.3) * t, 27.1 + seeded(i + 3) * 3.2 + t * (1 + seeded(i + 4) * 2), 0.2 + (seeded(i + 5) - 0.5) * 0.5);
          o.rotation.set(t * 4, i, t * 3);
          o.scale.setScalar(t > 0 ? 1 : 0.01);
        }} />
      )}
      {/* rain */}
      <Particles count={260} geo={() => new THREE.BoxGeometry(0.008, 0.42, 0.008)} colors={['#9FB4DA']} opacity={0.4} set={(i, o) => {
        const fall = (((seeded(i + 1) * 14 - f * 0.42) % 14) + 14) % 14;
        o.position.set(cx - 6 + seeded(i) * 12 + fall * 0.2, cy - 7 + fall, -4 + seeded(i + 2) * 6);
        o.rotation.set(0, 0, -0.2);
      }} />
      {flash !== undefined && (
        <group>
          <Bolt x={cx + (flash % 2 ? -1.4 : 1.6)} y={cy + 5} seed={flash} />
          <directionalLight position={[2, 5, 8]} color="#BFD0FF" intensity={1.8} />
        </group>
      )}
      {/* doorway on the summit */}
      {f >= 690 && (
        <group position={[36, 28, -2.6]}>
          <Glow p={[0, 1.5, 0]} s={[1.3, 3, 0.05]} c="#FFBF69" />
          <mesh position={[0, 3, 0]}>
            <circleGeometry args={[0.65, 32, 0, Math.PI]} />
            <meshBasicMaterial color="#FFBF69" toneMapped={false} />
          </mesh>
          {[-0.78, 0.78].map((x) => (
            <Box key={x} p={[x, 1.5, 0.05]} s={[0.26, 3, 0.4]} c="#3A4258" />
          ))}
          <mesh position={[0, 3, 0.05]}>
            <torusGeometry args={[0.78, 0.13, 12, 32, Math.PI]} />
            <meshStandardMaterial color="#3A4258" roughness={0.75} depthWrite depthTest />
          </mesh>
          <pointLight position={[0, 1.6, 0.8]} color="#FF9F1C" intensity={14} distance={6} />
        </group>
      )}
    </group>
  );
};

const SkyDome: React.FC = () => {
  const geo = useMemo(() => {
    const g = new THREE.SphereGeometry(80, 32, 48);
    const pos = g.attributes.position;
    const colors: number[] = [];
    const c = new THREE.Color();
    const low = new THREE.Color('#FF9F1C');
    const mid = new THREE.Color('#FFBF69');
    const high = new THREE.Color('#2EC4B6');
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getY(i) / 80;
      if (u < 0.06) c.copy(low).lerp(mid, Math.max(0, u + 0.08) / 0.14);
      else c.copy(mid).lerp(high, Math.min(1, (u - 0.06) / 0.28));
      colors.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return g;
  }, []);
  return (
    <mesh geometry={geo} position={[62, 29, 0]}>
      <meshBasicMaterial vertexColors side={THREE.BackSide} fog={false} depthWrite={false} />
    </mesh>
  );
};

const SunScene: React.FC<{f: number}> = ({f}) => (
  <group>
    <SkyDome />
    <mesh position={[58, 30.4, -40]}>
      <circleGeometry args={[3, 48]} />
      <meshBasicMaterial color="#FFF2C2" toneMapped={false} fog={false} />
    </mesh>
    {/* summit meadow and stone tiles */}
    <Box p={[63, 27.7, -1.5]} s={[18, 0.6, 7]} c="#5E8F4A" />
    {Array.from({length: 9}, (_, i) => (
      <Box key={i} p={[59 + i * 0.62, 27.99, 0.1]} s={[0.52, 0.03, 0.9]} c="#D9C7A4" />
    ))}
    <Particles count={220} geo={() => new THREE.ConeGeometry(0.03, 0.2, 4)} colors={['#79AE55', '#8FC062', '#6A9C4C']} set={(i, o) => {
      const front = i % 3 === 0;
      o.position.set(56 + seeded(i) * 14, 28.08, front ? 0.75 + seeded(i + 1) : -0.7 - seeded(i + 1) * 3.8);
      o.rotation.set(0, 0, Math.sin(f / 20 + i) * 0.15);
    }} />
    {/* rolling hills */}
    {[
      [52, 22, -18, 9, '#4E7D52'], [66, 21, -20, 10, '#5C8B55'], [78, 22, -24, 11, '#40705A'],
      [44, 23, -30, 12, '#8A8F7A'], [60, 22, -34, 11, '#7E8A80'], [74, 24, -38, 12, '#97927C'],
    ].map(([x, y, z, r, c]) => (
      <mesh key={`${x}`} position={[x as number, y as number, z as number]} scale={[1.7, 0.7, 1]}>
        <sphereGeometry args={[r as number, 32, 24]} />
        <meshStandardMaterial color={c as string} roughness={1} depthWrite depthTest />
      </mesh>
    ))}
    {/* sunlit desk and stool */}
    <group position={[63.3, 28, 0]}>
      <Box p={[0.08, 1.04, -0.05]} s={[1, 0.09, 0.85]} c="#C8925A" />
      {[-0.34, 0.48].map((x) => [-0.4, 0.3].map((z) => <Box key={`${x}${z}`} p={[x, 0.5, z]} s={[0.07, 1, 0.07]} c="#A8743F" />))}
      <Box p={[0.3, 1.33, -0.1]} s={[0.04, 0.45, 0.6]} c="#2F3542" r={[0, 0, -0.2]} />
      <Box p={[0.0, 1.1, -0.05]} s={[0.32, 0.03, 0.5]} c="#E9ECF1" />
      <Box p={[0.2, 1.17, 0.27]} s={[0.12, 0.16, 0.12]} c="#2EC4B6" />
      <Box p={[-0.78, 0.52, 0]} s={[0.46, 0.09, 0.5]} c="#C8925A" />
      <Box p={[-0.78, 0.24, 0]} s={[0.1, 0.48, 0.1]} c="#A8743F" />
    </group>
    {/* sunbeams */}
    {[0, 1, 2, 3].map((i) => (
      <mesh key={i} position={[59 + i * 1.8, 31, -2.5]} rotation={[0, 0, 0.5]}>
        <planeGeometry args={[0.35 + seeded(i) * 0.3, 8]} />
        <meshBasicMaterial color="#FFE2A8" transparent opacity={0.07 + 0.025 * Math.sin(f / 18 + i)} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
    ))}
  </group>
);

/* ============================ LIGHTING ============================ */
const Lights: React.FC<{f: number}> = ({f}) => {
  const sunny = f >= 870;
  const {look} = camera(f);
  const target = useMemo(() => new THREE.Object3D(), []);
  target.position.set(...look);
  target.updateMatrixWorld();
  return (
    <>
      <primitive object={target} />
      <ambientLight color={sunny ? '#FFE3C0' : '#8C97C0'} intensity={sunny ? 0.8 : 0.55} />
      <hemisphereLight args={[sunny ? '#BFF3EC' : '#5E6C99', sunny ? '#7A5A30' : '#0D0F14', 0.6]} />
      <directionalLight
        target={target}
        position={[look[0] + (sunny ? -5 : -3), look[1] + 6, look[2] + 6]}
        color={sunny ? '#FFC27A' : '#C3CDF0'}
        intensity={sunny ? 2.2 : 1.3}
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-7}
        shadow-camera-right={7}
        shadow-camera-top={8}
        shadow-camera-bottom={-8}
        shadow-bias={-0.0008}
      />
      <directionalLight target={target} position={[look[0] + 5, look[1] + 3, look[2] - 5]} color={sunny ? '#FF9F1C' : '#6F7CFF'} intensity={1.4} />
    </>
  );
};

/* ============================ 3D LABELS ============================ */
const Label: React.FC<{text: string; p: V3; show: boolean; size: number; color: string; onReady: (k: string) => void; k?: string}> = ({text, p, show, size, color, onReady, k = text}) => (
  <group position={p} visible={show}>
    <Billboard>
      <Text fontSize={size} color={color} anchorX="center" anchorY="middle" outlineWidth={size * 0.09} outlineColor="#0D0F14" letterSpacing={0.06} onSync={() => onReady(k)}>
        {text}
        <meshBasicMaterial color={color} toneMapped={false} />
      </Text>
    </Billboard>
  </group>
);

const Labels: React.FC<{f: number; onReady: (k: string) => void}> = ({f, onReady}) => {
  const e = ego(f);
  const fear = (hit: number, duck: boolean): {p: V3; show: boolean} => {
    const x = hero(hit).at[0] + (hit - f) * 0.14;
    const hop = duck ? 1.75 * Math.exp(-(((f - hit) / 9) ** 2)) : 0;
    return {p: [x, stairY(x) + 1.1 + hop, 0.3], show: f >= hit - 14 && f <= hit + 22};
  };
  const screens = (x: number, y: number, i: number): {p: V3; show: boolean} => ({p: [x, y + Math.sin(f / 16 + i) * 0.05, -0.82], show: f >= 140 + i * 12 && f < 278});
  return (
    <>
      <Label text="EGO" p={[e.at[0], e.at[1] + 2.55 * e.scale + 0.25, e.at[2]]} show={e.visible && f >= 55} size={0.26} color="#FFFFFF" onReady={onReady} />
      <Label text="ALREADY THE BEST" p={[0.15, 3.4, -0.8]} show={f >= 98 && f < 135} size={0.19} color="#FFD8F6" onReady={onReady} />
      <Label text="LIKES" {...screens(6.65, 3.0, 0)} size={0.24} color="#DFFBFF" onReady={onReady} />
      <Label text="PRAISE" {...screens(8.0, 3.55, 1)} size={0.22} color="#DFFBFF" onReady={onReady} />
      <Label text="100%" {...screens(9.2, 2.85, 2)} size={0.26} color="#DFFBFF" onReady={onReady} />
      <Label text="FEAR" k="fear1" {...fear(436, false)} size={0.25} color="#FF6B81" onReady={onReady} />
      <Label text="FEAR" k="fear2" {...fear(471, true)} size={0.25} color="#FF6B81" onReady={onReady} />
      <Label text="DOUBT" p={[hero(f).at[0] + 1, hero(f).at[1] + 2.75, 0.4]} show={f >= 496 && f < 540} size={0.28} color="#FF4D6D" onReady={onReady} />
    </>
  );
};

/* ============================ SCENE ============================ */
const LABEL_COUNT = 8;

export const Scene: React.FC = () => {
  const frame = useCurrentFrame();
  const {width, height} = useVideoConfig();
  const [fontGate] = useState(() => {
    const handle = delayRender('label fonts');
    const ready = new Set<string>();
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        continueRender(handle);
      }
    };
    setTimeout(finish, 20000);
    return (k: string) => {
      ready.add(k);
      if (ready.size >= LABEL_COUNT) finish();
    };
  });

  const act = frame < 330 ? 'room' : frame < 870 ? 'storm' : 'sun';
  const h = hero(frame);
  const e = ego(frame);
  const bg = act === 'sun' ? '#FFBF69' : '#0D0F14';

  /* crown: carried by EGO, worn, then slammed */
  const headTop = h.at[1] + hipHeight(h.p) + 1.33;
  const worn: V3 = [h.at[0], headTop, h.at[2]];
  let crown: V3 = worn;
  if (frame < 90) crown = mix3([e.at[0] - 0.35, mix(1.7, 3.15, ease(frame, 70, 80)), 0.1], worn, ease(frame, 80, 90));
  if (frame >= 270) crown = mix3([7.4, 2.9, 0.1], [7.95, 0.09, 0.3], ease(frame, 272, 276));

  const whiteout = kf(frame, [856, 869, 871, 892], [0, 1, 1, 0]);
  const impact = kf(frame, [275, 276, 281], [0, 0.55, 0]);

  return (
    <div style={{width, height, position: 'relative', backgroundColor: bg}}>
      <SoundTrack />
      <ThreeCanvas width={width} height={height} shadows="soft" camera={{fov: 40, near: 0.1, far: 220, position: [0, 1.9, 9.3]}}>
        <color attach="background" args={[bg]} />
        <fogExp2 attach="fog" args={[act === 'sun' ? '#FFC98A' : '#0D0F14', act === 'sun' ? 0.009 : 0.028]} />
        <CameraRig frame={frame} />
        <Lights f={frame} />
        {act === 'room' && <RoomScene f={frame} />}
        {act === 'storm' && <StormScene f={frame} />}
        {act === 'sun' && <SunScene f={frame} />}
        <Man at={h.at} yaw={h.yaw} p={h.p} s={HERO} hip={h.hip} tipZ={h.tipZ} />
        {e.visible && act !== 'sun' && <Man at={e.at} yaw={e.yaw} p={e.p} s={EGO} scale={e.scale} />}
        {frame >= 48 && frame < 277 && <Crown p={crown} tilt={frame > 94 && frame < 108 ? -0.12 : 0} />}
        <Labels f={frame} onReady={fontGate} />
        <EffectComposer multisampling={0}>
          <Bloom mipmapBlur luminanceThreshold={0.85} intensity={0.65} />
          <Vignette eskil={false} offset={0.2} darkness={0.45} />
        </EffectComposer>
      </ThreeCanvas>
      <div style={{position: 'absolute', inset: 0, backgroundColor: '#FFE7B8', opacity: Math.max(whiteout, impact), pointerEvents: 'none'}} />
    </div>
  );
};
