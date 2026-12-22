import React, { useMemo } from 'react';
import {
  useCurrentFrame,
  useVideoConfig,
  interpolate,
  spring,
  Sequence,
  Audio,
  staticFile,
} from 'remotion';
import * as THREE from 'three';
import { ThreeCanvas } from '@remotion/three';

// ---------------------------------------------------------------------------
// Deterministic Helpers & Math
// ---------------------------------------------------------------------------

const OUTLINE_COLOR = '#0b0b0e';
const COUNTER_LEDGE_TOP_Y = 1.095;
const COUNTER_LEDGE_FRONT_Z = -0.82;
const COUNTER_BARS_Z = -1.48;
const PLATFORM_ORIGIN_X = 24;

function seeded(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function smoothstep(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function computeInverseCameraTransform(
  eye: [number, number, number],
  target: [number, number, number],
  rollRad = 0
): {
  position: [number, number, number];
  quaternion: [number, number, number, number];
} {
  const e = new THREE.Vector3(eye[0], eye[1], eye[2]);
  const t = new THREE.Vector3(target[0], target[1], target[2]);
  const up = new THREE.Vector3(Math.sin(rollRad), Math.cos(rollRad), 0).normalize();
  const camMat = new THREE.Matrix4().lookAt(e, t, up);
  camMat.setPosition(e);
  const inv = camMat.clone().invert();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  inv.decompose(pos, quat, scale);
  return {
    position: [pos.x, pos.y, pos.z],
    quaternion: [quat.x, quat.y, quat.z, quat.w],
  };
}

// ---------------------------------------------------------------------------
// Procedural Canvas Textures (Zero External Assets, 100% Deterministic)
// ---------------------------------------------------------------------------

function createTiledFloorTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#2d2b28';
  ctx.fillRect(0, 0, size, size);

  const tiles = 4;
  const step = size / tiles;
  for (let y = 0; y < tiles; y++) {
    for (let x = 0; x < tiles; x++) {
      const alt = (x + y) % 2 === 0;
      const n = seeded(x * 19 + y * 7 + 3) * 14 - 7;
      const r = (alt ? 92 : 66) + n;
      const g = (alt ? 84 : 64) + n;
      const b = (alt ? 74 : 61) + n;
      ctx.fillStyle = `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
      ctx.fillRect(x * step + 4, y * step + 4, step - 8, step - 8);

      // Subtle wear blotches
      for (let i = 0; i < 6; i++) {
        const bx = x * step + 10 + seeded(x * 41 + y * 13 + i * 5) * (step - 20);
        const by = y * step + 10 + seeded(x * 23 + y * 29 + i * 9) * (step - 20);
        const br = 8 + seeded(x * 7 + y * 31 + i * 17) * 20;
        ctx.fillStyle = 'rgba(20, 18, 15, 0.14)';
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Grout cracks
  ctx.strokeStyle = 'rgba(12, 10, 9, 0.55)';
  ctx.lineWidth = 5;
  for (let i = 0; i <= tiles; i++) {
    ctx.beginPath();
    ctx.moveTo(i * step, 0);
    ctx.lineTo(i * step, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i * step);
    ctx.lineTo(size, i * step);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 4);
  tex.needsUpdate = true;
  return tex;
}

function createWallPlasterTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Upper vintage dusty teal station wall
  ctx.fillStyle = '#364f4b';
  ctx.fillRect(0, 0, w, h * 0.62);

  // Mid stripe
  ctx.fillStyle = '#262f2c';
  ctx.fillRect(0, h * 0.62, w, h * 0.04);

  // Lower aged cream/ochre dado
  ctx.fillStyle = '#7e6c4e';
  ctx.fillRect(0, h * 0.66, w, h * 0.34);

  // Subtle grime & patina streaks
  for (let i = 0; i < 40; i++) {
    const px = seeded(i * 11 + 5) * w;
    const py = seeded(i * 17 + 9) * h;
    const pw = 18 + seeded(i * 23) * 48;
    const ph = 40 + seeded(i * 31) * 140;
    ctx.fillStyle = `rgba(18, 20, 16, ${0.06 + seeded(i * 7) * 0.09})`;
    ctx.fillRect(px, py, pw, ph);
  }

  // Fine horizontal dado border line
  ctx.strokeStyle = '#1b1a16';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.66);
  ctx.lineTo(w, h * 0.66);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  tex.needsUpdate = true;
  return tex;
}

function createWoodTexture(baseHex: string, darkHex: string): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 48; i++) {
    const y = (i / 48) * size;
    ctx.strokeStyle = i % 3 === 0 ? darkHex : 'rgba(20, 12, 8, 0.25)';
    ctx.lineWidth = 1.5 + seeded(i * 13) * 2.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 32; x <= size; x += 32) {
      ctx.lineTo(x, y + (seeded(i * 19 + x) - 0.5) * 6);
    }
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createTicketTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 620;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Aged parchment paper base
  ctx.fillStyle = '#efe1be';
  ctx.fillRect(0, 0, w, h);

  // Subtle paper grain specks
  for (let i = 0; i < 320; i++) {
    const gx = seeded(i * 13) * w;
    const gy = seeded(i * 29) * h;
    ctx.fillStyle =
      i % 2 === 0 ? 'rgba(120, 90, 50, 0.08)' : 'rgba(60, 40, 20, 0.06)';
    ctx.fillRect(gx, gy, 4 + seeded(i * 7) * 8, 3);
  }

  // Outer railway ticket frame
  ctx.strokeStyle = '#241c15';
  ctx.lineWidth = 12;
  ctx.strokeRect(24, 24, w - 48, h - 48);
  ctx.strokeStyle = '#8b261d';
  ctx.lineWidth = 4;
  ctx.strokeRect(42, 42, w - 84, h - 84);

  // Perforated notches look
  ctx.fillStyle = '#181412';
  ctx.fillRect(24, 154, w - 48, 6);

  // Header
  ctx.fillStyle = '#1f1812';
  ctx.textAlign = 'center';
  ctx.font = 'bold 48px Arial, sans-serif';
  ctx.fillText('MIDNIGHT EXPRESS RAILWAY', w / 2, 114);

  // Details
  ctx.textAlign = 'left';
  ctx.font = 'bold 34px "Courier New", monospace';
  ctx.fillStyle = '#31261e';
  ctx.fillText('TRAIN NO:  047-N', 72, 224);
  ctx.fillText('CLASS:     SLEEPER ONE-WAY', 72, 274);
  ctx.fillText('PASSENGER: SOLO SEAT #13', 72, 324);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#4a3829';
  ctx.fillText('TICKET #88412', w - 72, 224);
  ctx.fillText('DEPART: 00:00', w - 72, 274);

  // Dramatic red rubber stamp box: DEATH: TODAY
  ctx.save();
  ctx.translate(w / 2, 456);
  ctx.rotate(-0.06);

  ctx.fillStyle = 'rgba(185, 22, 22, 0.12)';
  ctx.fillRect(-355, -78, 710, 156);
  ctx.strokeStyle = '#c1121f';
  ctx.lineWidth = 14;
  ctx.strokeRect(-355, -78, 710, 156);
  ctx.lineWidth = 4;
  ctx.strokeRect(-340, -64, 680, 128);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#b9101c';
  ctx.font = '900 84px Arial Black, Arial, sans-serif';
  ctx.fillText('DEATH: TODAY', 0, 28);
  ctx.restore();

  // Small barcode at bottom right
  ctx.fillStyle = '#1b1612';
  for (let i = 0; i < 36; i++) {
    const bw = i % 3 === 0 ? 5 : 2;
    if (seeded(i * 17 + 3) > 0.25) {
      ctx.fillRect(68 + i * 11, 535, bw, 42);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createClockTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  ctx.fillStyle = '#efe5c8';
  ctx.beginPath();
  ctx.arc(c, c, c - 10, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#1f1b16';
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(c, c, c - 26, 0, Math.PI * 2);
  ctx.stroke();

  // Tick marks
  for (let i = 0; i < 60; i++) {
    const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
    const isHour = i % 5 === 0;
    const r1 = isHour ? 182 : 198;
    const r2 = 216;
    ctx.strokeStyle = '#1b1713';
    ctx.lineWidth = isHour ? 9 : 3;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * r1, c + Math.sin(a) * r1);
    ctx.lineTo(c + Math.cos(a) * r2, c + Math.sin(a) * r2);
    ctx.stroke();
  }

  // Numbers
  ctx.fillStyle = '#1a1512';
  ctx.font = 'bold 42px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let n = 1; n <= 12; n++) {
    const a = (n / 12) * Math.PI * 2 - Math.PI / 2;
    ctx.fillText(String(n), c + Math.cos(a) * 145, c + Math.sin(a) * 145);
  }

  // Center label
  ctx.font = 'bold 18px Arial, sans-serif';
  ctx.fillText('RAILWAY', c, c - 52);

  // Hour hand (near 12)
  ctx.strokeStyle = '#12100e';
  ctx.lineWidth = 16;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(c, c);
  ctx.lineTo(c - 10, c - 105);
  ctx.stroke();

  // Minute hand (at 58)
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(c, c);
  ctx.lineTo(c - 38, c - 165);
  ctx.stroke();

  // Red second hand
  ctx.strokeStyle = '#b91c1c';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(c, c + 30);
  ctx.lineTo(c + 78, c - 122);
  ctx.stroke();

  ctx.fillStyle = '#1b1612';
  ctx.beginPath();
  ctx.arc(c, c, 14, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createScheduleBoardTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#141917';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#d9b86c';
  ctx.lineWidth = 10;
  ctx.strokeRect(18, 18, w - 36, h - 36);

  ctx.fillStyle = '#f2c94c';
  ctx.font = 'bold 46px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('DEPARTURES - NIGHT LINE', w / 2, 86);

  ctx.strokeStyle = '#5a635e';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(46, 114);
  ctx.lineTo(w - 46, 114);
  ctx.stroke();

  const rows = [
    ['047', 'MIDNIGHT EXPRESS', '00:00', 'PF-4', '#ff595e'],
    ['112', 'HOWRAH LOCAL', '23:25', 'PF-2', '#e9ecef'],
    ['209', 'SEALDAH MAIL', '01:10', 'PF-1', '#e9ecef'],
    ['304', 'NORTH BOUND', '02:45', 'PF-3', '#f2c94c'],
  ];

  ctx.textAlign = 'left';
  ctx.font = 'bold 38px "Courier New", monospace';
  rows.forEach((r, idx) => {
    const y = 186 + idx * 78;
    ctx.fillStyle = '#adb5bd';
    ctx.fillText(r[0], 56, y);
    ctx.fillStyle = r[4];
    ctx.fillText(r[1], 164, y);
    ctx.fillStyle = '#f8f9fa';
    ctx.fillText(r[2], 668, y);
    ctx.fillStyle = '#f2c94c';
    ctx.fillText(r[3], 852, y);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createSignTexture(
  title: string,
  sub: string,
  bg: string,
  fg: string
): THREE.CanvasTexture {
  const w = 768;
  const h = 220;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = fg;
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, w - 28, h - 28);

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.font = '900 72px Arial Black, Arial, sans-serif';
  ctx.fillText(title, w / 2, 114);
  if (sub) {
    ctx.font = 'bold 34px Arial, sans-serif';
    ctx.fillText(sub, w / 2, 174);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createLedgerTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 384;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e6d8b5';
  ctx.fillRect(0, 0, w, h);

  // Center crease
  const grad = ctx.createLinearGradient(w / 2 - 28, 0, w / 2 + 28, 0);
  grad.addColorStop(0, 'rgba(50,35,20,0)');
  grad.addColorStop(0.5, 'rgba(40,26,12,0.55)');
  grad.addColorStop(1, 'rgba(50,35,20,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(w / 2 - 28, 0, 56, h);

  // Ledger ruled lines
  for (let y = 52; y < h - 24; y += 28) {
    ctx.strokeStyle = 'rgba(70, 92, 120, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(22, y);
    ctx.lineTo(w / 2 - 18, y);
    ctx.moveTo(w / 2 + 18, y);
    ctx.lineTo(w - 22, y);
    ctx.stroke();

    // Handwritten ink strokes
    ctx.strokeStyle = '#2c221c';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(30, y - 6);
    ctx.lineTo(80 + seeded(y * 3) * 110, y - 8);
    ctx.stroke();

    if (y === 164) {
      // Highlighted yesterday entry
      ctx.strokeStyle = '#b91c1c';
      ctx.lineWidth = 4;
      ctx.strokeRect(w / 2 + 22, y - 22, 198, 28);
    } else {
      ctx.beginPath();
      ctx.moveTo(w / 2 + 28, y - 6);
      ctx.lineTo(w / 2 + 95 + seeded(y * 7) * 95, y - 7);
      ctx.stroke();
    }
  }

  ctx.fillStyle = '#2c1e16';
  ctx.font = 'bold 18px "Courier New", monospace';
  ctx.fillText('YESTERDAY', w / 2 + 34, 157);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function drawVintagePassenger(
  ctx: CanvasRenderingContext2D,
  cx: number,
  footY: number,
  scale: number,
  hairStyle: 'protagonist' | 'bun' | 'hat' | 'bald' | 'short' | 'cap',
  outfitColor: string,
  highlight: boolean
) {
  ctx.save();
  ctx.translate(cx, footY);
  ctx.scale(scale, scale);

  // Legs
  ctx.strokeStyle = '#1b140d';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-14, -76);
  ctx.lineTo(-16, -6);
  ctx.moveTo(14, -76);
  ctx.lineTo(16, -6);
  ctx.stroke();

  // Arms
  ctx.lineWidth = 9;
  ctx.beginPath();
  ctx.moveTo(-30, -138);
  ctx.lineTo(-42, -88);
  ctx.moveTo(30, -138);
  ctx.lineTo(42, -88);
  ctx.stroke();

  // Pill torso
  ctx.fillStyle = outfitColor;
  ctx.strokeStyle = '#17110b';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.roundRect(-34, -158, 68, 92, 32);
  ctx.fill();
  ctx.stroke();

  // Collar + buttons for protagonist clone
  if (highlight) {
    ctx.strokeStyle = '#231a12';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-16, -155);
    ctx.lineTo(0, -134);
    ctx.lineTo(16, -155);
    ctx.stroke();
    ctx.fillStyle = '#231a12';
    [-122, -104, -86].forEach((by) => {
      ctx.beginPath();
      ctx.arc(0, by, 3.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // Oversized white/sepia sphere head
  ctx.fillStyle = highlight ? '#f3e7ce' : '#dfd0b4';
  ctx.strokeStyle = '#17110b';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(0, -200, 44, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Eyes & mouth
  ctx.fillStyle = '#1a140f';
  ctx.beginPath();
  ctx.arc(-14, -202, 5, 0, Math.PI * 2);
  ctx.arc(14, -202, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#1a140f';
  ctx.lineWidth = 4;
  ctx.beginPath();
  if (highlight) {
    ctx.arc(0, -184, 10, 0.15 * Math.PI, 0.85 * Math.PI);
  } else {
    ctx.moveTo(-9, -182);
    ctx.lineTo(9, -182);
  }
  ctx.stroke();

  // Hair / Hat silhouettes
  ctx.fillStyle = '#2a1f16';
  ctx.strokeStyle = '#150f0a';
  ctx.lineWidth = 5;
  if (hairStyle === 'protagonist') {
    ctx.beginPath();
    ctx.arc(0, -214, 42, Math.PI * 0.98, Math.PI * 2.02);
    ctx.lineTo(30, -220);
    ctx.quadraticCurveTo(0, -238, -28, -216);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (hairStyle === 'hat') {
    ctx.fillRect(-52, -230, 104, 12);
    ctx.strokeRect(-52, -230, 104, 12);
    ctx.fillRect(-30, -258, 60, 30);
    ctx.strokeRect(-30, -258, 60, 30);
  } else if (hairStyle === 'bun') {
    ctx.beginPath();
    ctx.arc(0, -216, 40, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -256, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (hairStyle === 'cap') {
    ctx.beginPath();
    ctx.arc(0, -218, 42, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillRect(0, -222, 52, 10);
    ctx.strokeRect(0, -222, 52, 10);
  } else if (hairStyle === 'short') {
    ctx.beginPath();
    ctx.arc(0, -212, 43, Math.PI * 1.05, Math.PI * 1.95);
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

function createOldPhotographTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 1280;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Aged sepia border paper
  ctx.fillStyle = '#dec99c';
  ctx.fillRect(0, 0, w, h);

  // Subtle crease stains on border
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = 'rgba(110, 82, 44, 0.14)';
    ctx.beginPath();
    ctx.arc(
      seeded(i * 19) * w,
      seeded(i * 23) * h,
      36 + seeded(i * 11) * 70,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }

  // Inner photo frame
  const px = 54;
  const py = 54;
  const pw = w - 108;
  const ph = h - 224;
  ctx.save();
  ctx.beginPath();
  ctx.rect(px, py, pw, ph);
  ctx.clip();

  // Sepia moody sky
  const sky = ctx.createLinearGradient(0, py, 0, py + ph * 0.65);
  sky.addColorStop(0, '#5a452d');
  sky.addColorStop(1, '#c8b087');
  ctx.fillStyle = sky;
  ctx.fillRect(px, py, pw, ph);

  // Billowing crash smoke clouds
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = `rgba(42, 31, 20, ${0.35 + seeded(i * 17) * 0.28})`;
    ctx.beginPath();
    ctx.arc(
      px + 80 + seeded(i * 13) * (pw - 140),
      py + 120 + seeded(i * 29) * 320,
      55 + seeded(i * 7) * 75,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }

  // Ground
  ctx.fillStyle = '#6c563a';
  ctx.fillRect(px, py + ph * 0.62, pw, ph * 0.38);

  // Wrecked tilted vintage steam train behind passengers
  ctx.save();
  ctx.translate(px + 280, py + 430);
  ctx.rotate(-0.18);
  // Boiler
  ctx.fillStyle = '#332619';
  ctx.strokeStyle = '#18100a';
  ctx.lineWidth = 8;
  ctx.fillRect(-190, -110, 320, 120);
  ctx.strokeRect(-190, -110, 320, 120);
  // Cabin
  ctx.fillRect(-280, -185, 115, 195);
  ctx.strokeRect(-280, -185, 115, 195);
  ctx.fillStyle = '#a88f65';
  ctx.fillRect(-255, -155, 65, 58);
  // Smokestack
  ctx.fillStyle = '#241a10';
  ctx.fillRect(42, -195, 42, 88);
  ctx.strokeRect(42, -195, 42, 88);
  // Wheels
  [-190, -70, 55].forEach((wx) => {
    ctx.fillStyle = '#1e160f';
    ctx.beginPath();
    ctx.arc(wx, 18, 36, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6c573c';
    ctx.lineWidth = 5;
    ctx.stroke();
  });
  ctx.restore();

  // Second wrecked carriage on right
  ctx.save();
  ctx.translate(px + 680, py + 430);
  ctx.rotate(0.14);
  ctx.fillStyle = '#403020';
  ctx.strokeStyle = '#18100a';
  ctx.lineWidth = 8;
  ctx.fillRect(-140, -125, 320, 130);
  ctx.strokeRect(-140, -125, 320, 130);
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = '#b49b72';
    ctx.fillRect(-105 + i * 70, -94, 46, 54);
  }
  ctx.restore();

  // Lineup of 6 cloned outlined passengers in front of wreck
  drawVintagePassenger(ctx, px + 115, py + 875, 0.88, 'hat', '#6d5840', false);
  drawVintagePassenger(ctx, px + 265, py + 882, 0.90, 'bun', '#8e7454', false);
  drawVintagePassenger(ctx, px + 630, py + 882, 0.90, 'short', '#594734', false);
  drawVintagePassenger(ctx, px + 775, py + 875, 0.88, 'cap', '#705c44', false);
  // Dead-center Protagonist (EXACT MATCH)
  drawVintagePassenger(ctx, px + 458, py + 908, 1.15, 'protagonist', '#f5ecda', true);

  // Scratches & aged dust
  ctx.strokeStyle = 'rgba(245, 232, 200, 0.25)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 18; i++) {
    const sx = px + seeded(i * 41) * pw;
    ctx.beginPath();
    ctx.moveTo(sx, py);
    ctx.lineTo(sx + (seeded(i * 11) - 0.5) * 40, py + ph);
    ctx.stroke();
  }

  // Dark sepia vignette inside photo
  const vig = ctx.createRadialGradient(
    w / 2,
    py + ph / 2,
    240,
    w / 2,
    py + ph / 2,
    620
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(28,18,10,0.62)');
  ctx.fillStyle = vig;
  ctx.fillRect(px, py, pw, ph);

  // Hand-drawn red ink highlight circle around dead-center protagonist
  ctx.strokeStyle = '#d62828';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.ellipse(px + 458, py + 695, 118, 145, -0.05, 0, Math.PI * 2);
  ctx.stroke();

  // Top diagonal stamp: 20 YEARS AGO - TRAIN ACCIDENT
  ctx.save();
  ctx.translate(w / 2, 168);
  ctx.rotate(-0.07);
  ctx.fillStyle = 'rgba(180, 18, 18, 0.14)';
  ctx.fillRect(-385, -64, 770, 128);
  ctx.strokeStyle = '#b91c1c';
  ctx.lineWidth = 11;
  ctx.strokeRect(-385, -64, 770, 128);
  ctx.fillStyle = '#a4161a';
  ctx.font = '900 50px Arial Black, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('20 YEARS AGO - TRAIN ACCIDENT', 0, 18);
  ctx.restore();

  ctx.restore();

  // Photo border outline
  ctx.strokeStyle = '#4a3824';
  ctx.lineWidth = 5;
  ctx.strokeRect(px, py, pw, ph);

  // Caption on polaroid-like bottom paper strip
  ctx.fillStyle = '#332417';
  ctx.font = 'bold 48px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('NOV 14, 2006  |  TRAIN #047', w / 2, h - 88);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// Outlined 2.5D/3D Geometry Primitives (Mandatory BackSide Ink Outline)
// ---------------------------------------------------------------------------

interface OutlinedSphereProps {
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
  radius: number;
  segments?: number;
  color: string;
  outlineScale?: [number, number, number];
}

const OutlinedSphere: React.FC<OutlinedSphereProps> = ({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = [1, 1, 1],
  radius,
  segments = 24,
  color,
  outlineScale = [1.055, 1.055, 1.055],
}) => (
  <group position={position} rotation={rotation} scale={scale}>
    <mesh castShadow receiveShadow>
      <sphereGeometry args={[radius, segments, segments]} />
      <meshStandardMaterial
        color={color}
        roughness={0.72}
        metalness={0.05}
        depthWrite={true}
        depthTest={true}
      />
    </mesh>
    <mesh scale={outlineScale}>
      <sphereGeometry args={[radius, segments, segments]} />
      <meshBasicMaterial
        color={OUTLINE_COLOR}
        side={THREE.BackSide}
        depthWrite={true}
        depthTest={true}
      />
    </mesh>
  </group>
);

interface OutlinedCylinderProps {
  position?: [number, number, number];
  rotation?: [number, number, number];
  radiusTop: number;
  radiusBottom: number;
  height: number;
  segments?: number;
  color: string;
  outlineScale?: [number, number, number];
}

const OutlinedCylinder: React.FC<OutlinedCylinderProps> = ({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  radiusTop,
  radiusBottom,
  height,
  segments = 18,
  color,
  outlineScale = [1.14, 1.04, 1.14],
}) => (
  <group position={position} rotation={rotation}>
    <mesh castShadow receiveShadow>
      <cylinderGeometry args={[radiusTop, radiusBottom, height, segments]} />
      <meshStandardMaterial
        color={color}
        roughness={0.78}
        metalness={0.05}
        depthWrite={true}
        depthTest={true}
      />
    </mesh>
    <mesh scale={outlineScale}>
      <cylinderGeometry args={[radiusTop, radiusBottom, height, segments]} />
      <meshBasicMaterial
        color={OUTLINE_COLOR}
        side={THREE.BackSide}
        depthWrite={true}
        depthTest={true}
      />
    </mesh>
  </group>
);

// ---------------------------------------------------------------------------
// Base Cloned Character Rig (Rix Clips / Reference Style Pill Character)
// ---------------------------------------------------------------------------

type ExpressionType =
  | 'casual'
  | 'shock'
  | 'terrified'
  | 'confused'
  | 'stern'
  | 'calm';

interface CharacterProps {
  position: [number, number, number];
  rotationY?: number;
  shirtColor: string;
  vestColor?: string;
  limbColor?: string;
  hairColor?: string;
  hasGlasses?: boolean;
  hasMustache?: boolean;
  expression: ExpressionType;
  talkAmount?: number; // 0..1
  sweatAmount?: number; // 0..1
  headTiltX?: number;
  headTurnY?: number;
  headTiltZ?: number;
  leftArmRot?: [number, number, number];
  rightArmRot?: [number, number, number];
  leftForearmRotX?: number;
  rightForearmRotX?: number;
  leftLegRotX?: number;
  rightLegRotX?: number;
  torsoLeanX?: number;
  bobY?: number;
  frame?: number;
}

const StationCharacter: React.FC<CharacterProps> = ({
  position,
  rotationY = 0,
  shirtColor,
  vestColor,
  limbColor = '#1e1916',
  hairColor = '#1c1714',
  hasGlasses = false,
  hasMustache = false,
  expression,
  talkAmount = 0,
  sweatAmount = 0,
  headTiltX = 0,
  headTurnY = 0,
  headTiltZ = 0,
  leftArmRot = [0.08, 0, 0.22],
  rightArmRot = [0.08, 0, -0.22],
  leftForearmRotX = -0.15,
  rightForearmRotX = -0.15,
  leftLegRotX = 0,
  rightLegRotX = 0,
  torsoLeanX = 0,
  bobY = 0,
  frame = 0,
}) => {
  // Expression-driven eye / brow / mouth transforms
  const isShocked = expression === 'shock' || expression === 'terrified';
  const isConfused = expression === 'confused';
  const isStern = expression === 'stern' || expression === 'calm';
  const tremor =
    expression === 'terrified' ? Math.sin(frame * 2.3) * 0.008 : 0;

  const pupilRadius =
    expression === 'terrified'
      ? 0.015
      : expression === 'shock'
        ? 0.018
        : isStern
          ? 0.029
          : 0.031;

  const eyeScaleY = isShocked ? 1.24 : isStern ? 0.78 : 1.0;

  const leftBrowRot =
    expression === 'shock' || expression === 'terrified'
      ? 0.34
      : isConfused
        ? 0.26
        : isStern
          ? -0.18
          : 0.05;
  const rightBrowRot =
    expression === 'shock' || expression === 'terrified'
      ? -0.34
      : isConfused
        ? -0.08
        : isStern
          ? 0.18
          : -0.05;
  const browY =
    expression === 'shock' || expression === 'terrified'
      ? 0.145
      : isConfused
        ? 0.125
        : isStern
          ? 0.098
          : 0.115;

  const mouthHeight = isShocked
    ? 0.115 + talkAmount * 0.02
    : talkAmount > 0.05
      ? 0.025 + talkAmount * 0.068
      : 0.018;
  const mouthWidth = isShocked ? 0.088 : isConfused ? 0.082 : 0.095;

  return (
    <group position={[position[0], position[1] + bobY, position[2]]} rotation={[0, rotationY, 0]}>
      {/* Legs pivoted cleanly from hip joint y=0.81 down to shoe bottom y=0.00 */}
      <group position={[-0.105, 0.81, 0]} rotation={[leftLegRotX, 0, 0]}>
        <OutlinedCylinder
          position={[0, -0.18, 0]}
          radiusTop={0.044}
          radiusBottom={0.04}
          height={0.36}
          color={limbColor}
        />
        <group position={[0, -0.36, 0]} rotation={[Math.max(0, -leftLegRotX * 0.45), 0, 0]}>
          <OutlinedCylinder
            position={[0, -0.18, 0]}
            radiusTop={0.039}
            radiusBottom={0.035}
            height={0.36}
            color={limbColor}
          />
          <OutlinedSphere
            position={[0, -0.39, 0.048]}
            radius={0.06}
            scale={[0.92, 0.72, 1.48]}
            color={limbColor}
            outlineScale={[1.1, 1.12, 1.09]}
          />
        </group>
      </group>

      <group position={[0.105, 0.81, 0]} rotation={[rightLegRotX, 0, 0]}>
        <OutlinedCylinder
          position={[0, -0.18, 0]}
          radiusTop={0.044}
          radiusBottom={0.04}
          height={0.36}
          color={limbColor}
        />
        <group position={[0, -0.36, 0]} rotation={[Math.max(0, -rightLegRotX * 0.45), 0, 0]}>
          <OutlinedCylinder
            position={[0, -0.18, 0]}
            radiusTop={0.039}
            radiusBottom={0.035}
            height={0.36}
            color={limbColor}
          />
          <OutlinedSphere
            position={[0, -0.39, 0.048]}
            radius={0.06}
            scale={[0.92, 0.72, 1.48]}
            color={limbColor}
            outlineScale={[1.1, 1.12, 1.09]}
          />
        </group>
      </group>

      {/* Upper body pivoted from hips */}
      <group position={[0, 0.81, 0]} rotation={[torsoLeanX, 0, 0]}>
        {/* Rounded pill torso (cylinder + top/bottom spheres, fully outlined) */}
        <group position={[0, 0.30, 0]}>
          <OutlinedCylinder
            radiusTop={0.21}
            radiusBottom={0.225}
            height={0.42}
            segments={24}
            color={vestColor ? vestColor : shirtColor}
            outlineScale={[1.06, 1.03, 1.06]}
          />
          <OutlinedSphere
            position={[0, 0.21, 0]}
            radius={0.21}
            color={vestColor ? vestColor : shirtColor}
            outlineScale={[1.06, 1.06, 1.06]}
          />
          <OutlinedSphere
            position={[0, -0.21, 0]}
            radius={0.225}
            color={vestColor ? vestColor : shirtColor}
            outlineScale={[1.06, 1.06, 1.06]}
          />

          {/* White shirt V-front when wearing dark clerk vest */}
          {vestColor && (
            <mesh position={[0, 0.14, 0.195]} rotation={[0.08, 0, 0]}>
              <boxGeometry args={[0.14, 0.26, 0.045]} />
              <meshStandardMaterial
                color={shirtColor}
                roughness={0.75}
                depthWrite={true}
                depthTest={true}
              />
            </mesh>
          )}

          {/* Crisp Shirt Collar flaps */}
          <mesh position={[-0.075, 0.34, 0.155]} rotation={[0.25, 0.28, -0.45]}>
            <boxGeometry args={[0.11, 0.07, 0.03]} />
            <meshStandardMaterial
              color={shirtColor}
              roughness={0.7}
              depthWrite={true}
              depthTest={true}
            />
          </mesh>
          <mesh position={[0.075, 0.34, 0.155]} rotation={[0.25, -0.28, 0.45]}>
            <boxGeometry args={[0.11, 0.07, 0.03]} />
            <meshStandardMaterial
              color={shirtColor}
              roughness={0.7}
              depthWrite={true}
              depthTest={true}
            />
          </mesh>

          {/* Simple center shirt seam & 3 buttons */}
          {[0.18, 0.06, -0.06].map((by, idx) => (
            <mesh key={idx} position={[0, by, 0.222]}>
              <sphereGeometry args={[0.017, 10, 10]} />
              <meshBasicMaterial
                color={vestColor ? '#d8b45c' : '#26211e'}
                depthWrite={true}
                depthTest={true}
              />
            </mesh>
          ))}
        </group>

        {/* Left Arm */}
        <group position={[-0.24, 0.54, 0]} rotation={leftArmRot}>
          <OutlinedCylinder
            position={[0, -0.15, 0]}
            radiusTop={0.038}
            radiusBottom={0.034}
            height={0.30}
            color={limbColor}
          />
          <group position={[0, -0.30, 0]} rotation={[leftForearmRotX, 0, 0]}>
            <OutlinedCylinder
              position={[0, -0.145, 0]}
              radiusTop={0.034}
              radiusBottom={0.03}
              height={0.29}
              color={limbColor}
            />
            <OutlinedSphere
              position={[0, -0.31, 0]}
              radius={0.056}
              color="#f3efe8"
              outlineScale={[1.14, 1.14, 1.14]}
            />
          </group>
        </group>

        {/* Right Arm */}
        <group position={[0.24, 0.54, 0]} rotation={rightArmRot}>
          <OutlinedCylinder
            position={[0, -0.15, 0]}
            radiusTop={0.038}
            radiusBottom={0.034}
            height={0.30}
            color={limbColor}
          />
          <group position={[0, -0.30, 0]} rotation={[rightForearmRotX, 0, 0]}>
            <OutlinedCylinder
              position={[0, -0.145, 0]}
              radiusTop={0.034}
              radiusBottom={0.03}
              height={0.29}
              color={limbColor}
            />
            <OutlinedSphere
              position={[0, -0.31, 0]}
              radius={0.056}
              color="#f3efe8"
              outlineScale={[1.14, 1.14, 1.14]}
            />
          </group>
        </group>

        {/* Neck */}
        <OutlinedCylinder
          position={[0, 0.69, 0]}
          radiusTop={0.068}
          radiusBottom={0.072}
          height={0.11}
          color={limbColor}
          outlineScale={[1.09, 1.03, 1.09]}
        />

        {/* Oversized White Sphere Head */}
        <group
          position={[0, 1.04, 0]}
          rotation={[headTiltX, headTurnY, headTiltZ]}
        >
          <OutlinedSphere
            radius={0.34}
            segments={28}
            color={expression === 'terrified' ? '#edf2f4' : '#f7f4ee'}
            outlineScale={[1.055, 1.055, 1.055]}
          />

          {/* Stylized Dark Hair Cap (Cloned Silhouette) */}
          <group position={[0, 0.095, -0.045]}>
            <OutlinedSphere
              radius={0.335}
              scale={[1.02, 0.85, 1.0]}
              color={hairColor}
              outlineScale={[1.05, 1.05, 1.05]}
            />
            {/* Front neat hair fringe tuft */}
            <OutlinedSphere
              position={[-0.08, 0.14, 0.24]}
              radius={0.11}
              scale={[1.3, 0.62, 0.72]}
              rotation={[0, 0, 0.16]}
              color={hairColor}
              outlineScale={[1.08, 1.08, 1.08]}
            />
            <OutlinedSphere
              position={[0.10, 0.15, 0.22]}
              radius={0.10}
              scale={[1.2, 0.56, 0.72]}
              rotation={[0, 0, -0.2]}
              color={hairColor}
              outlineScale={[1.08, 1.08, 1.08]}
            />
          </group>

          {/* 2D-Style Expressive Eyes on Front Surface */}
          {[-0.105, 0.105].map((ex, i) => (
            <group key={i} position={[ex, 0.02, 0.308]}>
              {/* Sclera ring */}
              <mesh scale={[1.0, eyeScaleY, 0.35]}>
                <sphereGeometry args={[0.064, 16, 16]} />
                <meshBasicMaterial
                  color="#ffffff"
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
              <mesh scale={[1.14, eyeScaleY * 1.14, 0.32]} position={[0, 0, -0.006]}>
                <sphereGeometry args={[0.064, 16, 16]} />
                <meshBasicMaterial
                  color={OUTLINE_COLOR}
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
              {/* Pupil */}
              <mesh position={[tremor * (i === 0 ? 1 : -1), 0, 0.028]}>
                <sphereGeometry args={[pupilRadius, 14, 14]} />
                <meshBasicMaterial
                  color={OUTLINE_COLOR}
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
            </group>
          ))}

          {/* Optional Clerk Round Glasses */}
          {hasGlasses && (
            <group position={[0, 0.02, 0.345]}>
              <mesh position={[-0.105, 0, 0]}>
                <torusGeometry args={[0.088, 0.011, 10, 24]} />
                <meshStandardMaterial
                  color="#1e1b18"
                  metalness={0.6}
                  roughness={0.3}
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
              <mesh position={[0.105, 0, 0]}>
                <torusGeometry args={[0.088, 0.011, 10, 24]} />
                <meshStandardMaterial
                  color="#1e1b18"
                  metalness={0.6}
                  roughness={0.3}
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
              <mesh rotation={[0, 0, Math.PI / 2]}>
                <cylinderGeometry args={[0.009, 0.009, 0.055, 8]} />
                <meshStandardMaterial
                  color="#1e1b18"
                  metalness={0.6}
                  roughness={0.3}
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
            </group>
          )}

          {/* Expressive Eyebrows */}
          <mesh
            position={[-0.108, browY, 0.322]}
            rotation={[0, -0.18, leftBrowRot]}
          >
            <boxGeometry args={[0.115, 0.024, 0.02]} />
            <meshBasicMaterial
              color={OUTLINE_COLOR}
              depthWrite={true}
              depthTest={true}
            />
          </mesh>
          <mesh
            position={[0.108, browY, 0.322]}
            rotation={[0, 0.18, rightBrowRot]}
          >
            <boxGeometry args={[0.115, 0.024, 0.02]} />
            <meshBasicMaterial
              color={OUTLINE_COLOR}
              depthWrite={true}
              depthTest={true}
            />
          </mesh>

          {/* Optional Mustache for Ticket Seller */}
          {hasMustache && (
            <group position={[0, -0.072, 0.328]}>
              <mesh position={[-0.042, 0, 0]} rotation={[0, 0, 0.24]}>
                <boxGeometry args={[0.088, 0.03, 0.022]} />
                <meshBasicMaterial
                  color="#26201c"
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
              <mesh position={[0.042, 0, 0]} rotation={[0, 0, -0.24]}>
                <boxGeometry args={[0.088, 0.03, 0.022]} />
                <meshBasicMaterial
                  color="#26201c"
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
            </group>
          )}

          {/* Expressive Dynamic Mouth */}
          <group position={[0, -0.132, 0.315]}>
            {expression === 'casual' && talkAmount < 0.05 ? (
              <mesh rotation={[0, 0, 0]}>
                <torusGeometry args={[0.055, 0.011, 8, 16, Math.PI]} />
                <meshBasicMaterial
                  color={OUTLINE_COLOR}
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
            ) : (
              <>
                <mesh
                  scale={[mouthWidth, mouthHeight, 0.025]}
                  rotation={[0, 0, 0]}
                >
                  <sphereGeometry args={[0.5, 16, 12]} />
                  <meshBasicMaterial
                    color={isShocked || talkAmount > 0.15 ? '#260d10' : OUTLINE_COLOR}
                    depthWrite={true}
                    depthTest={true}
                  />
                </mesh>
                {isShocked && (
                  <mesh position={[0, -0.032, 0.016]} scale={[0.046, 0.028, 0.012]}>
                    <sphereGeometry args={[0.5, 10, 10]} />
                    <meshBasicMaterial
                      color="#d95367"
                      depthWrite={true}
                      depthTest={true}
                    />
                  </mesh>
                )}
              </>
            )}
          </group>

          {/* Animated Sweat Drop on Temple */}
          {sweatAmount > 0.01 && (
            <group
              position={[0.25, 0.14 - sweatAmount * 0.12, 0.22]}
              rotation={[0, 0.35, -0.1]}
              scale={[sweatAmount, sweatAmount, sweatAmount]}
            >
              <mesh>
                <sphereGeometry args={[0.034, 12, 12]} />
                <meshBasicMaterial
                  color="#64b5f6"
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
              <mesh position={[0, 0.036, 0]}>
                <coneGeometry args={[0.032, 0.068, 10]} />
                <meshBasicMaterial
                  color="#64b5f6"
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
            </group>
          )}
        </group>
      </group>
    </group>
  );
};

// ---------------------------------------------------------------------------
// Atmospheric Dust Motes (Deterministic Frame-Driven)
// ---------------------------------------------------------------------------

const DustMotes: React.FC<{
  frame: number;
  count?: number;
  centerX?: number;
  spreadX?: number;
  spreadY?: number;
  centerZ?: number;
  color?: string;
}> = ({
  frame,
  count = 42,
  centerX = 0,
  spreadX = 7.5,
  spreadY = 3.6,
  centerZ = -0.3,
  color = '#ffe8a8',
}) => {
  const motes = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        x: (seeded(i * 11 + 1) - 0.5) * spreadX,
        y: 0.4 + seeded(i * 17 + 2) * spreadY,
        z: (seeded(i * 23 + 3) - 0.5) * 3.8,
        speed: 0.008 + seeded(i * 29 + 4) * 0.014,
        phase: seeded(i * 31 + 5) * Math.PI * 2,
        size: 0.016 + seeded(i * 37 + 6) * 0.018,
      })),
    [count, spreadX, spreadY]
  );

  return (
    <group>
      {motes.map((m, i) => {
        const dx = Math.sin(frame * m.speed + m.phase) * 0.16;
        const dy = Math.cos(frame * m.speed * 0.8 + m.phase) * 0.14;
        return (
          <mesh
            key={i}
            position={[centerX + m.x + dx, m.y + dy, centerZ + m.z]}
          >
            <sphereGeometry args={[m.size, 6, 6]} />
            <meshBasicMaterial
              color={color}
              transparent
              opacity={0.42}
              depthWrite={false}
            />
          </mesh>
        );
      })}
    </group>
  );
};

// ---------------------------------------------------------------------------
// Hanging Enamel Railway Lamp
// ---------------------------------------------------------------------------

const HangingLamp: React.FC<{ position: [number, number, number]; intensity?: number }> = ({
  position,
  intensity = 2.6,
}) => (
  <group position={position}>
    {/* Cord from ceiling */}
    <mesh position={[0, 0.55, 0]}>
      <cylinderGeometry args={[0.014, 0.014, 1.1, 8]} />
      <meshStandardMaterial
        color="#141414"
        depthWrite={true}
        depthTest={true}
      />
    </mesh>
    {/* Shade dome */}
    <mesh position={[0, 0, 0]}>
      <coneGeometry args={[0.38, 0.24, 18, 1, false]} />
      <meshStandardMaterial
        color="#1f3a2e"
        roughness={0.4}
        metalness={0.5}
        depthWrite={true}
        depthTest={true}
      />
    </mesh>
    {/* Warm glowing bulb */}
    <mesh position={[0, -0.1, 0]}>
      <sphereGeometry args={[0.095, 14, 14]} />
      <meshBasicMaterial color="#ffe8a6" />
    </mesh>
    {/* Light pool cone (soft transparent accent) */}
    <mesh position={[0, -1.55, 0]}>
      <coneGeometry args={[1.95, 2.9, 20, 1, true]} />
      <meshBasicMaterial
        color="#ffdf94"
        transparent
        opacity={0.055}
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </mesh>
    <pointLight
      position={[0, -0.22, 0]}
      color="#ffd585"
      intensity={intensity}
      distance={9.5}
      decay={1.7}
    />
  </group>
);

// ---------------------------------------------------------------------------
// Station Ticket Hall World & Props
// ---------------------------------------------------------------------------

const StationHallWorld: React.FC<{
  floorTex: THREE.CanvasTexture;
  wallTex: THREE.CanvasTexture;
  darkWoodTex: THREE.CanvasTexture;
  counterWoodTex: THREE.CanvasTexture;
  clockTex: THREE.CanvasTexture;
  scheduleTex: THREE.CanvasTexture;
  ticketSignTex: THREE.CanvasTexture;
  ledgerTex: THREE.CanvasTexture;
  drawerOpenZ: number;
  fogOpacity: number;
  frame: number;
}> = ({
  floorTex,
  wallTex,
  darkWoodTex,
  counterWoodTex,
  clockTex,
  scheduleTex,
  ticketSignTex,
  ledgerTex,
  drawerOpenZ,
  fogOpacity,
  frame,
}) => {
  return (
    <group>
      {/* Hall Floor (top surface exact y = 0) */}
      <mesh position={[0, -0.05, 0]} receiveShadow>
        <boxGeometry args={[16, 0.1, 14]} />
        <meshStandardMaterial
          map={floorTex}
          roughness={0.82}
          metalness={0.08}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Ceiling Slab */}
      <mesh position={[0, 4.35, -0.5]}>
        <boxGeometry args={[16, 0.2, 14]} />
        <meshStandardMaterial
          color="#1e2220"
          roughness={0.95}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Back Booth Interior Wall (z = -3.8) */}
      <mesh position={[0, 2.2, -3.8]} receiveShadow>
        <boxGeometry args={[14, 4.5, 0.22]} />
        <meshStandardMaterial
          color="#283532"
          roughness={0.92}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>
      {/* Wooden filing shelf inside booth */}
      <mesh position={[-1.4, 1.4, -3.52]} receiveShadow>
        <boxGeometry args={[1.4, 2.2, 0.4]} />
        <meshStandardMaterial
          map={darkWoodTex}
          roughness={0.85}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>
      {/* Stacked archival ticket boxes on booth shelf */}
      {[-1.7, -1.35, -1.0].map((bx, i) => (
        <mesh key={i} position={[bx, 1.65 + (i % 2) * 0.22, -3.45]}>
          <boxGeometry args={[0.3, 0.24, 0.28]} />
          <meshStandardMaterial
            color={i % 2 === 0 ? '#7c6244' : '#5e4b38'}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      ))}

      {/* Main Ticket Counter Partition Wall (z = -1.48) with Window Opening x=[-1.15..1.15], y=[1.095..2.65] */}
      {/* Left Wall */}
      <mesh position={[-4.575, 2.2, COUNTER_BARS_Z]} receiveShadow castShadow>
        <boxGeometry args={[6.85, 4.4, 0.28]} />
        <meshStandardMaterial
          map={wallTex}
          roughness={0.88}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>
      {/* Right Wall */}
      <mesh position={[4.575, 2.2, COUNTER_BARS_Z]} receiveShadow castShadow>
        <boxGeometry args={[6.85, 4.4, 0.28]} />
        <meshStandardMaterial
          map={wallTex}
          roughness={0.88}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>
      {/* Header Wall above Window */}
      <mesh position={[0, 3.525, COUNTER_BARS_Z]} receiveShadow castShadow>
        <boxGeometry args={[2.3, 1.75, 0.28]} />
        <meshStandardMaterial
          map={wallTex}
          roughness={0.88}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Dark Wooden Window Trim Frame */}
      <mesh position={[0, 2.66, -1.32]} castShadow>
        <boxGeometry args={[2.52, 0.14, 0.18]} />
        <meshStandardMaterial
          map={darkWoodTex}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>
      <mesh position={[-1.18, 1.88, -1.32]} castShadow>
        <boxGeometry args={[0.14, 1.65, 0.18]} />
        <meshStandardMaterial
          map={darkWoodTex}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>
      <mesh position={[1.18, 1.88, -1.32]} castShadow>
        <boxGeometry args={[0.14, 1.65, 0.18]} />
        <meshStandardMaterial
          map={darkWoodTex}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Solid Lower Counter Body (z from -1.62 to -0.94) */}
      <mesh position={[0, 0.505, -1.28]} receiveShadow castShadow>
        <boxGeometry args={[2.52, 1.01, 0.68]} />
        <meshStandardMaterial
          map={darkWoodTex}
          roughness={0.78}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Flat Wooden Counter Top Ledge (exact top surface y = 1.095, front lip z = -0.82) */}
      <mesh position={[0, 1.05, -1.35]} receiveShadow castShadow>
        <boxGeometry args={[2.72, 0.09, 1.06]} />
        <meshStandardMaterial
          map={counterWoodTex}
          roughness={0.62}
          metalness={0.08}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Seller Side Dusty Pull-Out Drawer beneath Counter */}
      <group position={[0.0, 0.88, -1.70 + drawerOpenZ]}>
        <mesh castShadow>
          <boxGeometry args={[0.72, 0.16, 0.42]} />
          <meshStandardMaterial
            map={darkWoodTex}
            roughness={0.85}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        <mesh position={[0, 0, -0.22]}>
          <sphereGeometry args={[0.032, 10, 10]} />
          <meshStandardMaterial
            color="#c2a35d"
            metalness={0.7}
            roughness={0.3}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      </group>

      {/* Wrought-Iron Security Bars (Flanking sides only + crossbar above serving gap!) */}
      {[-0.96, -0.74, -0.52, 0.52, 0.74, 0.96].map((bx, i) => (
        <mesh key={i} position={[bx, 1.88, COUNTER_BARS_Z]} castShadow>
          <cylinderGeometry args={[0.018, 0.018, 1.56, 10]} />
          <meshStandardMaterial
            color="#191b1f"
            metalness={0.65}
            roughness={0.4}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      ))}
      {/* Horizontal crossbar leaving huge clear view window + bottom pass-through gap */}
      <mesh position={[0, 1.52, COUNTER_BARS_Z]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.02, 0.02, 2.28, 10]} />
        <meshStandardMaterial
          color="#191b1f"
          metalness={0.65}
          roughness={0.4}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>
      <mesh position={[0, 2.38, COUNTER_BARS_Z]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.02, 0.02, 2.28, 10]} />
        <meshStandardMaterial
          color="#191b1f"
          metalness={0.65}
          roughness={0.4}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* TICKETS Counter Sign Above Window */}
      <mesh position={[0, 3.06, -1.28]} castShadow>
        <boxGeometry args={[2.12, 0.58, 0.08]} />
        <meshStandardMaterial
          map={ticketSignTex}
          roughness={0.55}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Vintage Wall Clock (Left of Window) */}
      <group position={[-2.25, 2.9, -1.28]}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.48, 0.48, 0.1, 28]} />
          <meshStandardMaterial
            color="#5c4928"
            metalness={0.55}
            roughness={0.35}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        <mesh position={[0, 0, 0.056]}>
          <circleGeometry args={[0.42, 28]} />
          <meshBasicMaterial
            map={clockTex}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      </group>

      {/* Hanging Railway Schedule Board (Right of Window) */}
      <group position={[2.45, 2.65, -1.28]}>
        <mesh>
          <boxGeometry args={[2.1, 1.05, 0.08]} />
          <meshStandardMaterial
            map={scheduleTex}
            roughness={0.65}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      </group>

      {/* Clerk Props Strictly Grounded at Counter Surface y = 1.095 */}
      {/* Open Ledger Book */}
      <group position={[-0.36, COUNTER_LEDGE_TOP_Y + 0.02, -1.62]} rotation={[0, 0.18, 0]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.46, 0.04, 0.34]} />
          <meshStandardMaterial
            color="#3e2723"
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        <mesh position={[0, 0.022, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.42, 0.30]} />
          <meshStandardMaterial
            map={ledgerTex}
            roughness={0.9}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      </group>

      {/* Green Banker's Desk Lamp */}
      <group position={[0.68, COUNTER_LEDGE_TOP_Y, -1.62]}>
        <mesh position={[0, 0.025, 0]}>
          <cylinderGeometry args={[0.1, 0.12, 0.05, 16]} />
          <meshStandardMaterial
            color="#a68a44"
            metalness={0.75}
            roughness={0.3}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        <mesh position={[0, 0.18, 0]}>
          <cylinderGeometry args={[0.02, 0.022, 0.30, 10]} />
          <meshStandardMaterial
            color="#a68a44"
            metalness={0.75}
            roughness={0.3}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        <mesh position={[0, 0.34, 0.05]} rotation={[0.35, 0, 0]}>
          <cylinderGeometry args={[0.06, 0.14, 0.16, 12, 1, false]} />
          <meshStandardMaterial
            color="#1b7a43"
            emissive="#145c32"
            emissiveIntensity={0.6}
            roughness={0.25}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        <pointLight
          position={[0, 0.28, 0.08]}
          color="#a8ffb8"
          intensity={1.5}
          distance={3.6}
          decay={1.8}
        />
      </group>

      {/* Ink Pad + Rubber Stamp */}
      <mesh position={[-0.78, COUNTER_LEDGE_TOP_Y + 0.015, -1.6]}>
        <boxGeometry args={[0.16, 0.03, 0.11]} />
        <meshStandardMaterial
          color="#6c1414"
          depthWrite={true}
          depthTest={true}
        />
      </mesh>
      <group position={[-0.78, COUNTER_LEDGE_TOP_Y + 0.03, -1.44]}>
        <mesh position={[0, 0.02, 0]}>
          <boxGeometry args={[0.09, 0.04, 0.06]} />
          <meshStandardMaterial
            color="#4a3122"
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        <mesh position={[0, 0.075, 0]}>
          <cylinderGeometry args={[0.016, 0.022, 0.09, 10]} />
          <meshStandardMaterial
            color="#2b1b12"
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      </group>

      {/* Wooden Station Waiting Bench (far left, grounded at y = 0) */}
      <group position={[-3.35, 0, 0.75]} rotation={[0, 0.2, 0]}>
        <mesh position={[0, 0.48, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.9, 0.08, 0.56]} />
          <meshStandardMaterial
            map={darkWoodTex}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        <mesh position={[0, 0.78, -0.24]} castShadow>
          <boxGeometry args={[1.9, 0.42, 0.06]} />
          <meshStandardMaterial
            map={darkWoodTex}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        {[-0.82, 0.82].map((lx, i) => (
          <mesh key={i} position={[lx, 0.24, 0]} castShadow>
            <boxGeometry args={[0.08, 0.48, 0.48]} />
            <meshStandardMaterial
              color="#1d2023"
              metalness={0.6}
              depthWrite={true}
              depthTest={true}
            />
          </mesh>
        ))}
      </group>

      {/* Side Walls Framing the Hall */}
      <mesh position={[-5.2, 2.2, 0.8]} rotation={[0, Math.PI / 2, 0]}>
        <boxGeometry args={[8.5, 4.4, 0.2]} />
        <meshStandardMaterial
          map={wallTex}
          roughness={0.9}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>
      <mesh position={[5.2, 2.2, 0.8]} rotation={[0, -Math.PI / 2, 0]}>
        <boxGeometry args={[8.5, 4.4, 0.2]} />
        <meshStandardMaterial
          map={wallTex}
          roughness={0.9}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Cold Moonlight Beam from Side Archway (Scene 4 Drama) */}
      <pointLight
        position={[-4.2, 2.2, 0.8]}
        color="#66a6ff"
        intensity={1.75}
        distance={8.5}
        decay={1.6}
      />

      {/* Overhead Hanging Warm Station Lamps */}
      <HangingLamp position={[-1.4, 3.25, 0.55]} intensity={2.9} />
      <HangingLamp position={[1.7, 3.25, 0.75]} intensity={2.5} />
      <pointLight
        position={[0, 2.65, -2.5]}
        color="#ffdfa0"
        intensity={2.2}
        distance={5.5}
        decay={1.8}
      />

      {/* Eerie Rolling Fog Clouds (Activated in Scene 6b terror reveal) */}
      {fogOpacity > 0.01 && (
        <group>
          {[0, 1, 2, 3, 4].map((i) => (
            <mesh
              key={i}
              position={[
                -3.5 + i * 1.8 + Math.sin(frame * 0.05 + i) * 0.6,
                0.75 + (i % 2) * 0.45,
                -0.9 + (i % 3) * 0.4,
              ]}
            >
              <sphereGeometry args={[1.35 + (i % 2) * 0.45, 12, 12]} />
              <meshBasicMaterial
                color="#8da9c4"
                transparent
                opacity={fogOpacity * 0.28}
                depthWrite={false}
              />
            </mesh>
          ))}
        </group>
      )}

      <DustMotes frame={frame} count={44} centerX={0} centerZ={0.1} />
    </group>
  );
};

// ---------------------------------------------------------------------------
// Exterior Night Platform & Ghostly Train Stage (Scene 7 Finale)
// ---------------------------------------------------------------------------

const PlatformGhostTrainStage: React.FC<{
  platformSignTex: THREE.CanvasTexture;
  trainZ: number;
  frame: number;
}> = ({ platformSignTex, trainZ, frame }) => {
  const ox = PLATFORM_ORIGIN_X;

  return (
    <group position={[ox, 0, 0]}>
      {/* Dark Night Sky Moon */}
      <mesh position={[5.5, 8.2, -21]}>
        <sphereGeometry args={[2.1, 24, 24]} />
        <meshBasicMaterial color="#e8eef7" />
      </mesh>
      <mesh position={[5.5, 8.2, -21.2]}>
        <sphereGeometry args={[3.4, 24, 24]} />
        <meshBasicMaterial
          color="#6d92c4"
          transparent
          opacity={0.16}
          depthWrite={false}
        />
      </mesh>

      {/* Concrete Station Platform Slab (top surface exact y = 0, edge x = +2.8) */}
      <mesh position={[-1.2, -0.45, -4]} receiveShadow>
        <boxGeometry args={[8.0, 0.9, 30]} />
        <meshStandardMaterial
          color="#3b3e42"
          roughness={0.92}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Yellow Tactile Platform Safety Line */}
      <mesh position={[2.45, 0.008, -4]} receiveShadow>
        <boxGeometry args={[0.24, 0.016, 30]} />
        <meshStandardMaterial
          color="#d9a520"
          roughness={0.7}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Track Gravel Bed */}
      <mesh position={[5.0, -1.0, -4]} receiveShadow>
        <boxGeometry args={[6.4, 0.3, 34]} />
        <meshStandardMaterial
          color="#232220"
          roughness={1}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Wooden Sleepers & Twin Steel Rails */}
      {Array.from({ length: 24 }, (_, i) => (
        <mesh key={i} position={[4.8, -0.82, -18 + i * 1.25]}>
          <boxGeometry args={[2.6, 0.09, 0.22]} />
          <meshStandardMaterial
            color="#36281c"
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      ))}
      {[4.0, 5.6].map((rx, idx) => (
        <mesh key={idx} position={[rx, -0.74, -4]}>
          <boxGeometry args={[0.1, 0.08, 34]} />
          <meshStandardMaterial
            color="#8e9aa6"
            metalness={0.85}
            roughness={0.28}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      ))}

      {/* Station Iron Canopy Roof & Pillars */}
      <mesh position={[-0.6, 4.1, -5]}>
        <boxGeometry args={[7.2, 0.22, 24]} />
        <meshStandardMaterial
          color="#202a2e"
          roughness={0.8}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>
      {[-9, -3.5, 2.0].map((pz, idx) => (
        <group key={idx} position={[-0.9, 0, pz]}>
          <mesh position={[0, 2.05, 0]} castShadow>
            <cylinderGeometry args={[0.12, 0.14, 4.1, 12]} />
            <meshStandardMaterial
              color="#1b2024"
              metalness={0.5}
              roughness={0.5}
              depthWrite={true}
              depthTest={true}
            />
          </mesh>
          {/* Vintage Platform Lamp */}
          <mesh position={[1.1, 3.65, 0]}>
            <sphereGeometry args={[0.16, 12, 12]} />
            <meshBasicMaterial color="#ffe8a1" />
          </mesh>
          <pointLight
            position={[1.1, 3.4, 0]}
            color="#ffd380"
            intensity={2.4}
            distance={10}
            decay={1.6}
          />
        </group>
      ))}

      {/* Hanging PLATFORM 4 Sign */}
      <mesh position={[0.45, 3.25, -2.5]}>
        <boxGeometry args={[1.95, 0.56, 0.08]} />
        <meshStandardMaterial
          map={platformSignTex}
          depthWrite={true}
          depthTest={true}
        />
      </mesh>

      {/* Ghostly Vintage Train Pulling Into the Station */}
      <group position={[4.8, -0.7, trainZ]}>
        {/* Locomotive Base Chassis */}
        <mesh position={[0, 0.55, 0]} castShadow>
          <boxGeometry args={[2.35, 0.65, 6.2]} />
          <meshStandardMaterial
            color="#191b1f"
            roughness={0.7}
            metalness={0.5}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        {/* Boiler Cylinder */}
        <mesh position={[0, 1.82, 0.65]} rotation={[Math.PI / 2, 0, 0]} castShadow>
          <cylinderGeometry args={[0.98, 1.0, 4.5, 22]} />
          <meshStandardMaterial
            color="#20252c"
            roughness={0.6}
            metalness={0.45}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        {/* Rear Engineer Cab */}
        <mesh position={[0, 2.35, -2.05]} castShadow>
          <boxGeometry args={[2.38, 2.25, 2.15]} />
          <meshStandardMaterial
            color="#1b2228"
            roughness={0.7}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        {/* Glowing Warm Amber Cab Window */}
        <mesh position={[-1.2, 2.65, -2.05]} rotation={[0, -Math.PI / 2, 0]}>
          <planeGeometry args={[1.15, 0.85]} />
          <meshBasicMaterial color="#ffb84d" />
        </mesh>
        {/* Smokestack */}
        <mesh position={[0, 3.05, 1.95]}>
          <cylinderGeometry args={[0.3, 0.22, 1.25, 14]} />
          <meshStandardMaterial
            color="#14171a"
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        {/* Front Cowcatcher */}
        <mesh position={[0, 0.35, 3.35]} rotation={[0.45, 0, 0]}>
          <boxGeometry args={[2.2, 0.72, 0.62]} />
          <meshStandardMaterial
            color="#14161a"
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        {/* Steel Wheels resting cleanly on rail */}
        {[-2.2, -0.4, 1.4].map((wz, i) => (
          <group key={i}>
            <mesh position={[-1.08, 0.38, wz]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.38, 0.38, 0.18, 16]} />
              <meshStandardMaterial
                color="#333840"
                metalness={0.65}
                depthWrite={true}
                depthTest={true}
              />
            </mesh>
            <mesh position={[1.08, 0.38, wz]} rotation={[0, 0, Math.PI / 2]}>
              <cylinderGeometry args={[0.38, 0.38, 0.18, 16]} />
              <meshStandardMaterial
                color="#333840"
                metalness={0.65}
                depthWrite={true}
                depthTest={true}
              />
            </mesh>
          </group>
        ))}

        {/* Blazing Headlight & Volumetric Mist Cone */}
        <mesh position={[0, 2.02, 2.95]}>
          <sphereGeometry args={[0.36, 18, 18]} />
          <meshBasicMaterial color="#fff8d6" />
        </mesh>
        <mesh position={[0, 2.02, 2.92]}>
          <torusGeometry args={[0.39, 0.06, 10, 22]} />
          <meshStandardMaterial
            color="#1e2226"
            metalness={0.6}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        <mesh
          position={[0, 1.85, 8.1]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <coneGeometry args={[3.4, 10.2, 24, 1, true]} />
          <meshBasicMaterial
            color="#fff2ba"
            transparent
            opacity={0.14}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
        <pointLight
          position={[0, 2.1, 4.2]}
          color="#fff1b5"
          intensity={5.8}
          distance={18}
          decay={1.4}
        />

        {/* Passenger Carriage Behind Locomotive */}
        <group position={[0, 0, -7.2]}>
          <mesh position={[0, 1.88, 0]} castShadow>
            <boxGeometry args={[2.32, 2.45, 7.6]} />
            <meshStandardMaterial
              color="#252c33"
              roughness={0.78}
              depthWrite={true}
              depthTest={true}
            />
          </mesh>
          {[-2.4, -0.8, 0.8, 2.4].map((wz, i) => (
            <mesh key={i} position={[-1.175, 2.15, wz]} rotation={[0, -Math.PI / 2, 0]}>
              <planeGeometry args={[1.1, 0.9]} />
              <meshBasicMaterial color="#ffc970" />
            </mesh>
          ))}
        </group>

        {/* Billowing Ghostly Steam Wisps */}
        {[0, 1, 2, 3].map((i) => (
          <mesh
            key={i}
            position={[
              Math.sin(frame * 0.08 + i * 1.6) * 0.45,
              3.9 + i * 0.65,
              1.9 - i * 1.1,
            ]}
          >
            <sphereGeometry args={[0.72 + i * 0.34, 12, 12]} />
            <meshBasicMaterial
              color="#c8d8e8"
              transparent
              opacity={0.22 - i * 0.03}
              depthWrite={false}
            />
          </mesh>
        ))}
      </group>

      {/* Low Rolling Platform Mist */}
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <mesh
          key={i}
          position={[
            1.6 + (i % 2) * 1.4 + Math.sin(frame * 0.04 + i) * 0.5,
            0.35 + (i % 3) * 0.25,
            -9 + i * 3.0,
          ]}
        >
          <sphereGeometry args={[1.55, 12, 12]} />
          <meshBasicMaterial
            color="#98b4cf"
            transparent
            opacity={0.18}
            depthWrite={false}
          />
        </mesh>
      ))}

      <DustMotes
        frame={frame}
        count={36}
        centerX={1.6}
        spreadX={9}
        spreadY={4.2}
        centerZ={-1}
        color="#d4e4f7"
      />
    </group>
  );
};

// ---------------------------------------------------------------------------
// Subtitle HUD Component (Bold Black-Outlined Romanized Banglish Shorts Style)
// ---------------------------------------------------------------------------

interface SubtitlePart {
  text: string;
  color?: string;
}

interface SubtitleBeat {
  from: number;
  to: number;
  parts: SubtitlePart[];
}

const SUBTITLE_BEATS: SubtitleBeat[] = [
  {
    from: 0,
    to: 65,
    parts: [{ text: 'LOKTA TRAIN-ER TICKET KATTE GIYE DEKHLO,' }],
  },
  {
    from: 65,
    to: 141,
    parts: [
      { text: 'TICKET-E TAR ' },
      { text: 'MRITYUR TARIKH', color: '#ff4242' },
      { text: ' LEKHA.' },
    ],
  },
  {
    from: 143,
    to: 193,
    parts: [{ text: 'SE BHOYE COUNTER-E PHIRE GELO.' }],
  },
  {
    from: 194,
    to: 262,
    parts: [{ text: "KINTU TICKET BIKRETA BOLLO, 'SIR," }],
  },
  {
    from: 262,
    to: 354,
    parts: [
      { text: "EI TRAIN-ER TICKET TO APNI " },
      { text: 'GOTOKAL-I', color: '#ffd43b' },
      { text: " KETECHILEN.'" },
    ],
  },
  {
    from: 354,
    to: 469,
    parts: [{ text: "LOKTA BOLLO, 'KINTU AMI TO AAJ PROTHOM ELAM.'" }],
  },
  {
    from: 469,
    to: 583,
    parts: [
      { text: 'TICKET BIKRETA DHIRE DHIRE EKTA ' },
      { text: 'PURONO CHHOBI', color: '#ffd43b' },
      { text: ' BER KORLO.' },
    ],
  },
  {
    from: 583,
    to: 686,
    parts: [
      { text: 'CHHOBITE DEKHA GELO, ' },
      { text: 'BISH BOCHHOR AAGE', color: '#ffd43b' },
      { text: ' DURGHOTONAY' },
    ],
  },
  {
    from: 686,
    to: 790,
    parts: [
      { text: 'MARA JAOYA JATRIDERO MODHYE ' },
      { text: 'LOKTAO ACHHE.', color: '#ff4242' },
    ],
  },
  {
    from: 790,
    to: 864,
    parts: [
      { text: 'TUMI HOLE EI TRAIN-E UTH-TE? ' },
      { text: 'COMMENT-E JANAO.', color: '#ffd43b' },
    ],
  },
];

const SubtitleOverlay: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const active = SUBTITLE_BEATS.find((b) => frame >= b.from && frame < b.to);
  if (!active) return null;

  const localFrame = frame - active.from;
  const pop = spring({
    frame: localFrame,
    fps,
    config: { damping: 14, stiffness: 280, mass: 0.65 },
  });
  const scale = interpolate(pop, [0, 1], [0.84, 1.0]);
  const opacity = interpolate(localFrame, [0, 4], [0, 1], {
    extrapolateRight: 'clamp',
  });

  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 148,
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        paddingLeft: 56,
        paddingRight: 56,
        pointerEvents: 'none',
        zIndex: 20,
      }}
    >
      <div
        style={{
          fontFamily: "'Arial Black', Impact, 'Helvetica Neue', Arial, sans-serif",
          fontWeight: 900,
          fontSize: 56,
          lineHeight: 1.16,
          textAlign: 'center',
          textTransform: 'uppercase',
          letterSpacing: '0.015em',
          color: '#ffffff',
          WebkitTextStroke: '12px #000000',
          paintOrder: 'stroke fill',
          textShadow: '0 8px 20px rgba(0, 0, 0, 0.85)',
          transform: `scale(${scale})`,
          opacity,
          maxWidth: 960,
        }}
      >
        {active.parts.map((p, idx) => (
          <span key={idx} style={{ color: p.color ?? '#ffffff' }}>
            {p.text}
          </span>
        ))}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Complete Frame-Driven 3D Scene Orchestrator
// ---------------------------------------------------------------------------

export const Scene: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();

  // Procedural CanvasTextures (built once deterministically)
  const textures = useMemo(
    () => ({
      floor: createTiledFloorTexture(),
      wall: createWallPlasterTexture(),
      darkWood: createWoodTexture('#3b271c', '#21140d'),
      counterWood: createWoodTexture('#5c3d29', '#382316'),
      ticket: createTicketTexture(),
      clock: createClockTexture(),
      schedule: createScheduleBoardTexture(),
      ticketSign: createSignTexture('TICKETS', 'COUNTER NO. 1', '#1a2e26', '#f4d06f'),
      platformSign: createSignTexture('PLATFORM 4', 'MIDNIGHT LINE', '#1b263b', '#f4d06f'),
      ledger: createLedgerTexture(),
      oldPhoto: createOldPhotographTexture(),
    }),
    []
  );

  // Determine exact state for every beat (Frames 0 - 864)
  let camEye: [number, number, number] = [0.6, 1.85, 4.1];
  let camTarget: [number, number, number] = [0.1, 1.55, 0.3];
  let camRoll = 0;

  let bgColor = '#141918';
  let fogColor = '#161c1b';
  let fogNear = 8.5;
  let fogFar = 26;

  // Protagonist default state
  let proPos: [number, number, number] = [0.35, 0, 0.85];
  let proRotY = -0.15;
  let proExpr: ExpressionType = 'casual';
  let proTalk = 0;
  let proSweat = 0;
  let proHeadTiltX = 0.22;
  let proHeadTurnY = 0;
  let proHeadTiltZ = 0;
  let proTorsoLeanX = 0;
  let proBobY = 0;
  let proLeftArm: [number, number, number] = [-0.65, 0.22, 0.28];
  let proRightArm: [number, number, number] = [-0.65, -0.22, -0.28];
  let proLeftFore = -0.65;
  let proRightFore = -0.65;
  let proLeftLeg = 0;
  let proRightLeg = 0;

  // Ticket Seller default state (standing behind counter window, zero clipping!)
  let sellerPos: [number, number, number] = [0.0, 0.16, -2.18];
  let sellerExpr: ExpressionType = 'calm';
  let sellerTalk = 0;
  let sellerHeadTiltX = 0;
  let sellerHeadTurnY = 0;
  let sellerLeftArm: [number, number, number] = [-0.18, 0, 0.24];
  let sellerRightArm: [number, number, number] = [-0.22, 0, -0.22];
  let sellerLeftFore = -0.45;
  let sellerRightFore = -0.48;
  let sellerTorsoLeanX = 0;

  // Props state
  let showTicketInHand = false;
  let ticketPos: [number, number, number] = [0.35, 1.38, 1.24];
  let ticketRot: [number, number, number] = [-0.22, 0, 0];

  let drawerOpenZ = 0;
  let showPhoto = false;
  let photoPos: [number, number, number] = [0, COUNTER_LEDGE_TOP_Y + 0.008, -1.68];
  let photoRot: [number, number, number] = [-Math.PI / 2, 0, 0.04];

  let hallFogOpacity = 0;
  let trainZ = -14.5;
  let showHall = true;
  let showPlatform = false;

  // -------------------------------------------------------------------------
  // SCENE 1 (0 - 141): Discovering the Death Date on the Ticket
  // -------------------------------------------------------------------------
  if (frame < 141) {
    showTicketInHand = true;
    proPos = [0.35, 0, 0.85];
    proRotY = 0;
    ticketPos = [0.35, 1.44, 1.26];
    ticketRot = [-0.12, 0, Math.sin(frame * 0.2) * 0.02];

    if (frame < 58) {
      // Medium shot casually glancing down at ticket
      const t = smoothstep(frame / 58);
      camEye = lerpVec3([1.05, 1.98, 4.15], [0.65, 1.82, 3.15], t);
      camTarget = lerpVec3([0.15, 1.56, 0.3], [0.34, 1.58, 0.95], t);
      proExpr = 'casual';
      proHeadTiltX = 0.25;
      proBobY = Math.sin(frame * 0.14) * 0.012;
      proLeftArm = [-0.82, 0.25, 0.22];
      proRightArm = [-0.82, -0.25, -0.22];
      proLeftFore = -0.68;
      proRightFore = -0.68;
    } else if (frame < 98) {
      // Snappy macro punch-in onto ticket revealing "DEATH: TODAY"
      const t = smoothstep((frame - 58) / 14);
      const push = smoothstep((frame - 58) / 40);
      ticketRot = [-0.02, 0, Math.sin(frame * 1.4) * 0.022];
      ticketPos = [0.35 + Math.sin(frame * 1.9) * 0.004, 1.46, 1.28];
      camEye = lerpVec3([0.65, 1.82, 3.15], [0.35, 1.46, lerp(2.18, 2.02, push)], t);
      camTarget = lerpVec3([0.34, 1.58, 0.95], [0.35, 1.46, 1.28], t);
      proExpr = 'shock';
      proSweat = 0.4;
      proLeftArm = [-0.86, 0.24, 0.2];
      proRightArm = [-0.86, -0.24, -0.2];
    } else {
      // Quick punch-in cut to Protagonist's shocked face!
      const t = smoothstep((frame - 98) / 12);
      const shake = Math.sin(frame * 2.2) * 0.018 * (1 - clamp01((frame - 98) / 38));
      camEye = [0.35 + shake, 1.88, lerp(2.35, 1.98, t)];
      camTarget = [0.35, 1.84, 0.85];
      proExpr = 'shock';
      proHeadTiltX = -0.06;
      proSweat = clamp01((frame - 98) / 18);
      proLeftArm = [-0.85, 0.24, 0.22];
      proRightArm = [-0.85, -0.24, -0.22];
    }
  }
  // -------------------------------------------------------------------------
  // SCENE 2 (141 - 193): Rushing Back to the Counter in Fear
  // -------------------------------------------------------------------------
  else if (frame < 193) {
    const u = clamp01((frame - 141) / 35); // Reaches counter at frame 176
    const ease = smoothstep(u);
    proPos = lerpVec3([0.92, 0, 1.48], [0.0, 0, -0.22], ease);
    proRotY = Math.PI; // Facing counter (-Z)

    const running = frame < 176;
    const stride = running ? Math.sin(frame * 0.88) : 0;
    proLeftLeg = stride * 0.65;
    proRightLeg = -stride * 0.65;
    proBobY = running ? Math.abs(Math.sin(frame * 0.88)) * 0.09 : 0;
    proTorsoLeanX = running ? 0.24 : 0.34;
    proExpr = 'shock';
    proSweat = 0.85;

    if (running) {
      proLeftArm = [-stride * 0.55 - 0.3, 0, 0.26];
      proRightArm = [stride * 0.55 - 0.3, 0, -0.26];
      proLeftFore = -0.7;
      proRightFore = -0.7;
    } else {
      // Slams both hands cleanly down onto outer counter ledge (-0.82..-1.08)
      proLeftArm = [-1.08, 0.14, 0.18];
      proRightArm = [-1.08, -0.14, -0.18];
      proLeftFore = -0.18;
      proRightFore = -0.18;
    }

    // Impact shake at ledge slam frame 176
    const slamShake =
      frame >= 175 && frame <= 185
        ? Math.sin((frame - 175) * 2.8) * 0.065 * (1 - (frame - 175) / 10)
        : 0;

    camEye = lerpVec3([3.45, 2.02, 2.35], [2.42, 1.88, 1.48], smoothstep((frame - 141) / 52));
    camEye = [camEye[0], camEye[1] + slamShake, camEye[2]];
    camTarget = lerpVec3([0.45, 1.35, 0.5], [0.0, 1.42, -0.78], smoothstep((frame - 141) / 52));
    sellerExpr = 'calm';
  }
  // -------------------------------------------------------------------------
  // SCENE 3 (193 - 354): The Ticket Seller's Chilling Reply
  // -------------------------------------------------------------------------
  else if (frame < 354) {
    // Protagonist leaning on counter, framed at right edge for OTS shot
    proPos = [0.46, 0, -0.22];
    proRotY = Math.PI + 0.24;
    proTorsoLeanX = 0.22;
    proExpr = 'shock';
    proLeftArm = [-0.95, 0.12, 0.16];
    proRightArm = [-0.95, -0.12, -0.16];

    sellerExpr = 'stern';
    sellerPos = [0.0, 0.16, -2.18];
    sellerHeadTurnY = 0.08;
    sellerTalk =
      frame >= 202 && frame <= 346
        ? 0.25 + Math.abs(Math.sin(frame * 0.52)) * 0.72
        : 0;

    if (frame < 245) {
      // Calmly adjusts his round glasses
      const raise = smoothstep((frame - 193) / 18);
      sellerRightArm = [-0.55 - raise * 0.62, 0.12, -0.18];
      sellerRightFore = -0.75 - raise * 0.35;
      sellerLeftArm = [-0.28, 0, 0.22];
    } else {
      // Points down steadily at his ledger book
      const pt = smoothstep((frame - 245) / 22);
      sellerRightArm = [lerp(-1.17, -0.45, pt), 0, -0.2];
      sellerRightFore = lerp(-1.1, -0.5, pt);
      sellerLeftArm = [-0.88, -0.18, 0.15];
      sellerLeftFore = -0.22;
    }

    const push = smoothstep((frame - 193) / 160);
    camEye = lerpVec3([0.86, 1.98, 0.85], [0.58, 1.96, 0.15], push);
    camTarget = lerpVec3([-0.06, 1.92, -2.18], [-0.04, 1.98, -2.18], push);
  }
  // -------------------------------------------------------------------------
  // SCENE 4 (354 - 469): The Protagonist's Confusion
  // -------------------------------------------------------------------------
  else if (frame < 469) {
    proPos = [0.0, 0, -0.22];
    proRotY = 0; // Facing camera / side reaction with dramatic blue rim light
    proExpr = 'confused';
    proSweat = 0.55;
    proTalk =
      frame >= 364 && frame <= 456
        ? 0.2 + Math.abs(Math.sin(frame * 0.58)) * 0.72
        : 0;
    proHeadTurnY = Math.sin((frame - 354) * 0.11) * 0.16;
    proHeadTiltZ = Math.sin((frame - 354) * 0.08) * 0.07;

    // Hands raised defensively in front of chest
    proLeftArm = [-0.62, 0.26, 0.42];
    proRightArm = [-0.62, -0.26, -0.42];
    proLeftFore = -0.95;
    proRightFore = -0.95;

    const push = smoothstep((frame - 354) / 115);
    camEye = lerpVec3([-0.34, 1.94, 1.55], [-0.18, 1.89, 1.24], push);
    camTarget = [0.0, 1.82, -0.22];
  }
  // -------------------------------------------------------------------------
  // SCENE 5 (469 - 583): Pulling Out the Old Photograph
  // -------------------------------------------------------------------------
  else if (frame < 583) {
    proPos = [0.58, 0, -0.18];
    proRotY = Math.PI + 0.35;
    proExpr = 'confused';

    sellerExpr = 'stern';
    sellerPos = [0.0, 0.16, -2.18];

    if (frame < 510) {
      // Slow drawer opening & clerk leaning down into dusty drawer
      const t = smoothstep((frame - 469) / 38);
      drawerOpenZ = -0.32 * t;
      sellerTorsoLeanX = 0.28 * t;
      sellerLeftArm = [-0.35 * t, 0, 0.2];
      sellerRightArm = [-0.35 * t, 0, -0.2];
      sellerHeadTiltX = 0.25 * t;
      showPhoto = false;
    } else if (frame < 542) {
      // Pulling vintage photo up & placing it at serving slot
      const t = smoothstep((frame - 510) / 32);
      drawerOpenZ = -0.32 * (1 - t * 0.5);
      sellerTorsoLeanX = 0.28 * (1 - t);
      sellerRightArm = [-0.95 * t - 0.15, -0.1, -0.18];
      sellerRightFore = -0.35;
      showPhoto = true;
      photoPos = [0, lerp(0.95, COUNTER_LEDGE_TOP_Y + 0.008, t), -1.68];
    } else {
      // Sliding yellowed photo smoothly across wooden ledge toward protagonist
      const t = smoothstep((frame - 542) / 38);
      drawerOpenZ = -0.16 * (1 - t);
      sellerRightArm = [-1.1, 0, -0.15];
      sellerRightFore = -0.18;
      showPhoto = true;
      photoPos = [0, COUNTER_LEDGE_TOP_Y + 0.008, lerp(-1.68, -1.14, t)];
    }

    const push = smoothstep((frame - 469) / 114);
    camEye = lerpVec3([0.62, 1.92, 0.92], [0.22, 1.66, -0.12], push);
    camTarget = lerpVec3([0.0, 1.48, -1.65], [0.0, 1.24, -1.25], push);
  }
  // -------------------------------------------------------------------------
  // SCENE 6 (583 - 790): The 20-Year-Old Train Crash Reveal
  // -------------------------------------------------------------------------
  else if (frame < 790) {
    showPhoto = true;
    photoPos = [0, COUNTER_LEDGE_TOP_Y + 0.008, -1.14];
    photoRot = [-Math.PI / 2, 0, 0.03];

    if (frame < 710) {
      // Macro top-down zoom filling vertical frame with vintage sepia photograph
      const z = smoothstep((frame - 583) / 120);
      camEye = lerpVec3([0.0, 2.24, -0.92], [0.0, 1.66, -1.03], z);
      camTarget = lerpVec3([0.0, COUNTER_LEDGE_TOP_Y, -1.14], [-0.02, COUNTER_LEDGE_TOP_Y, -1.11], z);
      camRoll = lerp(0.03, -0.02, z);
      proPos = [0.65, 0, -0.12];
      proRotY = Math.PI + 0.4;
    } else {
      // Whip-zoom out to Protagonist's horrified face stepping back in eerie fog!
      const whip = smoothstep((frame - 710) / 14);
      const stepBack = smoothstep((frame - 710) / 70);
      hallFogOpacity = smoothstep((frame - 715) / 55);

      proPos = [0.0, 0, lerp(-0.18, 0.42, stepBack)];
      proRotY = 0;
      proExpr = 'terrified';
      proSweat = 1.0;
      proBobY = Math.abs(Math.sin(frame * 0.42)) * 0.025;
      proLeftArm = [-0.58, 0.35, 0.48];
      proRightArm = [-0.58, -0.35, -0.48];
      proLeftFore = -0.82;
      proRightFore = -0.82;
      proLeftLeg = Math.sin(stepBack * Math.PI * 2) * 0.18;
      proRightLeg = -Math.sin(stepBack * Math.PI * 2) * 0.18;

      const shake = Math.sin(frame * 2.1) * 0.015;
      camEye = lerpVec3([0.0, 1.68, -0.88], [shake, 1.88, 2.15 + stepBack * 0.65], whip);
      camTarget = lerpVec3([0.0, 1.12, -1.14], [0.0, 1.80, proPos[2]], whip);
    }
  }
  // -------------------------------------------------------------------------
  // SCENE 7 (790 - 864): Final Hook Question (Ghostly Train Arriving)
  // -------------------------------------------------------------------------
  else {
    showHall = false;
    showPlatform = true;
    bgColor = '#0c1322';
    fogColor = '#142136';
    fogNear = 8;
    fogFar = 28;

    const u = clamp01((frame - 790) / 74);
    const arrive = 1 - Math.pow(1 - u, 2.1);
    trainZ = lerp(-15.5, -2.0, arrive);

    proPos = [PLATFORM_ORIGIN_X + 1.38, 0, -0.55];
    // Frozen facing slightly toward train, glancing back toward camera in horror
    proRotY = 0.52;
    proHeadTurnY = -0.48;
    proExpr = 'terrified';
    proSweat = 0.9;
    proLeftArm = [0.05, 0, 0.25];
    proRightArm = [0.05, 0, -0.25];
    proLeftFore = -0.22;
    proRightFore = -0.22;

    camEye = lerpVec3(
      [PLATFORM_ORIGIN_X - 1.55, 1.62, 3.65],
      [PLATFORM_ORIGIN_X - 2.35, 2.55, 6.25],
      smoothstep(u)
    );
    camTarget = lerpVec3(
      [PLATFORM_ORIGIN_X + 2.35, 1.65, -2.2],
      [PLATFORM_ORIGIN_X + 2.55, 1.75, -1.8],
      smoothstep(u)
    );
  }

  // Convert camera eye/target into rigid inverse world transform (zero R3F hooks!)
  const camTransform = computeInverseCameraTransform(camEye, camTarget, camRoll);

  // Brief crisp dark cut pulse entering Scene 7
  const scene7Flash =
    frame >= 790 && frame <= 795
      ? interpolate(frame, [790, 795], [0.65, 0], { extrapolateRight: 'clamp' })
      : 0;

  return (
    <div
      style={{
        width,
        height,
        position: 'relative',
        backgroundColor: '#000000',
        overflow: 'hidden',
      }}
    >
      {/* Root Audio Track */}
      <Audio src={staticFile('audio.mp3')} />

      {/* Explicit Frame-Accurate Sequence Blocks for Timeline Clarity */}
      <Sequence from={0} durationInFrames={141} name="Scene 1 - Death Date Ticket" />
      <Sequence from={141} durationInFrames={52} name="Scene 2 - Run to Counter" />
      <Sequence from={193} durationInFrames={161} name="Scene 3 - Seller Reply" />
      <Sequence from={354} durationInFrames={115} name="Scene 4 - Confusion" />
      <Sequence from={469} durationInFrames={114} name="Scene 5 - Pull Old Photo" />
      <Sequence from={583} durationInFrames={207} name="Scene 6 - 20-Year Crash Photo" />
      <Sequence from={790} durationInFrames={74} name="Scene 7 - Ghost Train Hook" />

      {/* Main 3D/2.5D ThreeCanvas */}
      <ThreeCanvas
        width={width}
        height={height}
        shadows
        camera={{ position: [0, 0, 0], fov: 50, near: 0.1, far: 90 }}
      >
        <color attach="background" args={[bgColor]} />
        <fog attach="fog" args={[fogColor, fogNear, fogFar]} />

        {/* Root world group inverted to realize exact deterministic camera rig */}
        <group position={camTransform.position} quaternion={camTransform.quaternion}>
          {/* Balanced Ambient / Rim Lighting for Headless Swangle Clarity */}
          <hemisphereLight
            color={showPlatform ? '#8eb4e6' : '#f2dfc0'}
            groundColor={showPlatform ? '#1a2030' : '#2f261e'}
            intensity={showPlatform ? 0.95 : 1.05}
          />
          <directionalLight
            position={showPlatform ? [-6, 12, 6] : [4, 7, 5]}
            color={showPlatform ? '#b8d4ff' : '#ffe9c6'}
            intensity={showPlatform ? 0.85 : 0.9}
            castShadow
            shadow-mapSize-width={1024}
            shadow-mapSize-height={1024}
          />

          {/* INTERIOR TICKET HALL (Scenes 1 - 6) */}
          {showHall && (
            <group>
              <StationHallWorld
                floorTex={textures.floor}
                wallTex={textures.wall}
                darkWoodTex={textures.darkWood}
                counterWoodTex={textures.counterWood}
                clockTex={textures.clock}
                scheduleTex={textures.schedule}
                ticketSignTex={textures.ticketSign}
                ledgerTex={textures.ledger}
                drawerOpenZ={drawerOpenZ}
                fogOpacity={hallFogOpacity}
                frame={frame}
              />

              {/* Secondary Character: Ticket Seller behind Counter (z = -2.18) */}
              <StationCharacter
                position={sellerPos}
                rotationY={0}
                shirtColor="#ede9df"
                vestColor="#232c3d"
                hairColor="#2b2623"
                hasGlasses={true}
                hasMustache={true}
                expression={sellerExpr}
                talkAmount={sellerTalk}
                headTiltX={sellerHeadTiltX}
                headTurnY={sellerHeadTurnY}
                torsoLeanX={sellerTorsoLeanX}
                leftArmRot={sellerLeftArm}
                rightArmRot={sellerRightArm}
                leftForearmRotX={sellerLeftFore}
                rightForearmRotX={sellerRightFore}
                frame={frame}
              />

              {/* Primary Character: Protagonist (strictly in front of counter lip z = -0.82) */}
              <StationCharacter
                position={proPos}
                rotationY={proRotY}
                shirtColor="#f6f3ec"
                hairColor="#1c1714"
                expression={proExpr}
                talkAmount={proTalk}
                sweatAmount={proSweat}
                headTiltX={proHeadTiltX}
                headTurnY={proHeadTurnY}
                headTiltZ={proHeadTiltZ}
                torsoLeanX={proTorsoLeanX}
                bobY={proBobY}
                leftArmRot={proLeftArm}
                rightArmRot={proRightArm}
                leftForearmRotX={proLeftFore}
                rightForearmRotX={proRightFore}
                leftLegRotX={proLeftLeg}
                rightLegRotX={proRightLeg}
                frame={frame}
              />

              {/* Paper Train Ticket with "DEATH: TODAY" Stamp (Scene 1) */}
              {showTicketInHand && (
                <group position={ticketPos} rotation={ticketRot}>
                  <mesh castShadow>
                    <boxGeometry args={[0.42, 0.25, 0.008]} />
                    <meshStandardMaterial
                      map={textures.ticket}
                      roughness={0.85}
                      depthWrite={true}
                      depthTest={true}
                    />
                  </mesh>
                  {/* Crisp dark ink outline around paper edge */}
                  <mesh scale={[1.03, 1.04, 1.2]}>
                    <boxGeometry args={[0.42, 0.25, 0.008]} />
                    <meshBasicMaterial
                      color={OUTLINE_COLOR}
                      side={THREE.BackSide}
                      depthWrite={true}
                      depthTest={true}
                    />
                  </mesh>
                  {/* Hands gripping both sides of ticket during macro close-up */}
                  {frame >= 58 && frame < 98 && (
                    <>
                      <OutlinedSphere
                        position={[-0.22, -0.02, 0.015]}
                        radius={0.048}
                        color="#f4f0e8"
                        outlineScale={[1.14, 1.14, 1.14]}
                      />
                      <OutlinedSphere
                        position={[0.22, -0.02, 0.015]}
                        radius={0.048}
                        color="#f4f0e8"
                        outlineScale={[1.14, 1.14, 1.14]}
                      />
                    </>
                  )}
                </group>
              )}

              {/* Yellowed Sepia 20-Year-Old Train Crash Photograph (Scenes 5 & 6) */}
              {showPhoto && (
                <group position={photoPos} rotation={photoRot}>
                  <mesh castShadow receiveShadow>
                    <boxGeometry args={[0.44, 0.55, 0.008]} />
                    <meshStandardMaterial
                      map={textures.oldPhoto}
                      roughness={0.88}
                      depthWrite={true}
                      depthTest={true}
                    />
                  </mesh>
                  <mesh scale={[1.03, 1.03, 1.3]}>
                    <boxGeometry args={[0.44, 0.55, 0.008]} />
                    <meshBasicMaterial
                      color="#261c12"
                      side={THREE.BackSide}
                      depthWrite={true}
                      depthTest={true}
                    />
                  </mesh>
                </group>
              )}
            </group>
          )}

          {/* EXTERIOR NIGHT PLATFORM & GHOST TRAIN (Scene 7 Finale) */}
          {showPlatform && (
            <group>
              <PlatformGhostTrainStage
                platformSignTex={textures.platformSign}
                trainZ={trainZ}
                frame={frame}
              />
              <StationCharacter
                position={proPos}
                rotationY={proRotY}
                shirtColor="#f6f3ec"
                hairColor="#1c1714"
                expression={proExpr}
                sweatAmount={proSweat}
                headTurnY={proHeadTurnY}
                leftArmRot={proLeftArm}
                rightArmRot={proRightArm}
                leftForearmRotX={proLeftFore}
                rightForearmRotX={proRightFore}
                frame={frame}
              />
            </group>
          )}
        </group>
      </ThreeCanvas>

      {/* Subtle Cinematic Vignette Overlay */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'radial-gradient(circle at center, rgba(0,0,0,0) 56%, rgba(0,0,0,0.48) 100%)',
          pointerEvents: 'none',
          zIndex: 10,
        }}
      />

      {/* Quick Dark Cut Fade into Scene 7 */}
      {scene7Flash > 0 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: '#000000',
            opacity: scene7Flash,
            pointerEvents: 'none',
            zIndex: 15,
          }}
        />
      )}

      {/* Synced Bold Banglish Subtitles */}
      <SubtitleOverlay />
    </div>
  );
};
