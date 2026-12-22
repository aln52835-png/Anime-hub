import React, { useLayoutEffect, useMemo, useRef } from 'react';
import {
  Audio,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { ThreeCanvas } from '@remotion/three';
import * as THREE from 'three';

// ---------------------------------------------------------------------------
// DETERMINISTIC HELPERS & CAMERA RIG
// ---------------------------------------------------------------------------

function seededRandom(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function clampLerp(frame: number, input: number[], output: number[]): number {
  return interpolate(frame, input, output, {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
}

function smoothStep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function shakeOffset(frame: number, trigger: number, duration: number, amp: number): [number, number, number] {
  const local = frame - trigger;
  if (local < 0 || local > duration) return [0, 0, 0];
  const decay = Math.pow(1 - local / duration, 2.2) * amp;
  return [
    Math.sin(local * 2.9 + 0.7) * decay,
    Math.cos(local * 3.7 + 1.3) * decay * 0.85,
    Math.sin(local * 4.3 + 2.1) * decay * 0.4,
  ];
}

const _camMat = new THREE.Matrix4();
const _viewMat = new THREE.Matrix4();
const _camShift = new THREE.Matrix4().makeTranslation(0, 0, 10);
const _upVec = new THREE.Vector3(0, 1, 0);
const _eyeVec = new THREE.Vector3();
const _tgtVec = new THREE.Vector3();
const _outPos = new THREE.Vector3();
const _outQuat = new THREE.Quaternion();
const _outScale = new THREE.Vector3();

function computeWorldTransform(
  eye: [number, number, number],
  target: [number, number, number]
): { position: [number, number, number]; quaternion: [number, number, number, number] } {
  _eyeVec.set(eye[0], eye[1], eye[2]);
  _tgtVec.set(target[0], target[1], target[2]);
  _camMat.lookAt(_eyeVec, _tgtVec, _upVec);
  _camMat.setPosition(_eyeVec);
  _viewMat.copy(_camMat).invert();
  _viewMat.premultiply(_camShift);
  _viewMat.decompose(_outPos, _outQuat, _outScale);
  return {
    position: [_outPos.x, _outPos.y, _outPos.z],
    quaternion: [_outQuat.x, _outQuat.y, _outQuat.z, _outQuat.w],
  };
}

// ---------------------------------------------------------------------------
// PROCEDURAL CANVAS TEXTURES (100% OFFLINE / HEADLESS SAFE)
// ---------------------------------------------------------------------------

function makeTextBadgeTexture(
  text: string,
  subtext: string,
  bgColor: string,
  borderColor: string,
  textColor: string,
  width = 512,
  height = 192
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, width, height);
    const pad = 12;
    const r = 28;
    ctx.beginPath();
    ctx.moveTo(pad + r, pad);
    ctx.lineTo(width - pad - r, pad);
    ctx.quadraticCurveTo(width - pad, pad, width - pad, pad + r);
    ctx.lineTo(width - pad, height - pad - r);
    ctx.quadraticCurveTo(width - pad, height - pad, width - pad - r, height - pad);
    ctx.lineTo(pad + r, height - pad);
    ctx.quadraticCurveTo(pad, height - pad, pad, height - pad - r);
    ctx.lineTo(pad, pad + r);
    ctx.quadraticCurveTo(pad, pad, pad + r, pad);
    ctx.closePath();
    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.lineWidth = 10;
    ctx.strokeStyle = borderColor;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (subtext) {
      ctx.font = '900 58px Arial, Helvetica, sans-serif';
      ctx.fillStyle = textColor;
      ctx.fillText(text, width / 2, height * 0.4);
      ctx.font = '800 34px Arial, Helvetica, sans-serif';
      ctx.fillStyle = borderColor;
      ctx.fillText(subtext, width / 2, height * 0.72);
    } else {
      ctx.font = '900 76px Arial, Helvetica, sans-serif';
      ctx.fillStyle = textColor;
      ctx.fillText(text, width / 2, height / 2 + 4);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function makeFloorMarkerTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 160);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.roundRect(12, 16, 232, 128, 22);
    ctx.fill();
    ctx.stroke();

    ctx.font = '900 84px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e0f2fe';
    ctx.fillText(label, 128, 84);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function makeChalkboardTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 700;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Deep slate chalkboard surface
    const grad = ctx.createRadialGradient(512, 320, 60, 512, 350, 620);
    grad.addColorStop(0, '#1e352f');
    grad.addColorStop(1, '#12221e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 700);

    // Subtle chalk dust streaks
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 18;
    for (let i = 0; i < 12; i++) {
      ctx.beginPath();
      ctx.moveTo(40 + i * 75, 40 + (i % 3) * 140);
      ctx.lineTo(180 + i * 70, 220 + (i % 2) * 280);
      ctx.stroke();
    }

    // Top chalk header
    ctx.font = 'bold 50px Arial, Helvetica, sans-serif';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'center';
    ctx.fillText('“JUST JUMP!” MYTH', 512, 86);

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.5)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(220, 112);
    ctx.lineTo(804, 112);
    ctx.stroke();

    // Falling elevator box
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 10;
    ctx.strokeRect(260, 175, 310, 390);

    // Speed lines beside falling box
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 6;
    [210, 232, 602, 624].forEach((x, idx) => {
      ctx.beginPath();
      ctx.moveTo(x, 190 + (idx % 2) * 40);
      ctx.lineTo(x, 380 + (idx % 2) * 50);
      ctx.stroke();
    });

    // Stickman jumping inside box
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(415, 290, 36, 0, Math.PI * 2);
    ctx.stroke();
    // Body
    ctx.beginPath();
    ctx.moveTo(415, 326);
    ctx.lineTo(415, 425);
    // Arms up
    ctx.moveTo(415, 355);
    ctx.lineTo(355, 310);
    ctx.moveTo(415, 355);
    ctx.lineTo(475, 310);
    // Bent jumping legs
    ctx.moveTo(415, 425);
    ctx.lineTo(368, 480);
    ctx.lineTo(385, 515);
    ctx.moveTo(415, 425);
    ctx.lineTo(462, 478);
    ctx.lineTo(448, 515);
    ctx.stroke();

    // Small upward jump arrow
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(310, 485);
    ctx.lineTo(310, 415);
    ctx.lineTo(290, 440);
    ctx.moveTo(310, 415);
    ctx.lineTo(330, 440);
    ctx.stroke();
    ctx.font = 'bold 30px Arial, Helvetica, sans-serif';
    ctx.fillStyle = '#4ade80';
    ctx.fillText('↑ JUMP', 330, 388);

    // Big downward velocity arrow on right
    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.moveTo(745, 200);
    ctx.lineTo(745, 495);
    ctx.lineTo(695, 435);
    ctx.moveTo(745, 495);
    ctx.lineTo(795, 435);
    ctx.stroke();

    ctx.font = '900 72px Arial, Helvetica, sans-serif';
    ctx.fillStyle = '#fca5a5';
    ctx.fillText('60 MPH', 745, 578);

    ctx.font = 'bold 36px Arial, Helvetica, sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText('FLOOR IMPACT', 745, 628);

    // Ground concrete bar
    ctx.fillStyle = '#64748b';
    ctx.fillRect(190, 588, 450, 26);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function makeSteelWallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 512, 512);

    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 6;
    for (let y = 0; y <= 512; y += 128) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(512, y);
      ctx.stroke();
    }
    for (let x = 0; x <= 512; x += 256) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 512);
      ctx.stroke();
    }
    // Rivets
    ctx.fillStyle = '#334155';
    for (let y = 16; y < 512; y += 128) {
      for (let x = 18; x < 512; x += 48) {
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y + 96, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 4);
  tex.needsUpdate = true;
  return tex;
}

function makeCableTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#475569';
    ctx.fillRect(0, 0, 128, 256);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 10;
    for (let i = -256; i < 384; i += 28) {
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(128, i + 72);
      ctx.stroke();
    }
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 6;
    for (let i = -256; i < 384; i += 28) {
      ctx.beginPath();
      ctx.moveTo(0, i + 12);
      ctx.lineTo(128, i + 84);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 6);
  tex.needsUpdate = true;
  return tex;
}

function makeWoodPanelTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#3b2416';
    ctx.fillRect(0, 0, 512, 512);
    for (let x = 0; x < 512; x += 64) {
      ctx.fillStyle = x % 128 === 0 ? '#452b1b' : '#352014';
      ctx.fillRect(x, 0, 62, 512);
      ctx.strokeStyle = '#1f120b';
      ctx.lineWidth = 3;
      ctx.strokeRect(x, 0, 64, 512);
    }
    // Art Deco brass inlay trim lines
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 8;
    ctx.strokeRect(24, 24, 464, 464);
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 3;
    ctx.strokeRect(36, 36, 440, 440);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// RICK'S CLIPS 3D OUTLINE CAPSULE STICKMAN CHARACTER
// ---------------------------------------------------------------------------

interface StickmanMeshPartProps {
  geometry: React.ReactNode;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number];
  color: string;
  outlineScale?: number;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
}

const OutlinedPart: React.FC<StickmanMeshPartProps> = ({
  geometry,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = [1, 1, 1],
  color,
  outlineScale = 1.09,
  roughness = 0.45,
  metalness = 0.05,
  emissive = '#000000',
  emissiveIntensity = 0,
}) => (
  <group position={position} rotation={rotation} scale={scale}>
    <mesh castShadow receiveShadow>
      {geometry}
      <meshStandardMaterial
        color={color}
        roughness={roughness}
        metalness={metalness}
        emissive={emissive}
        emissiveIntensity={emissiveIntensity}
        depthWrite={true}
        depthTest={true}
      />
    </mesh>
    <mesh scale={[outlineScale, outlineScale, outlineScale]}>
      {geometry}
      <meshBasicMaterial
        color="#05070b"
        side={THREE.BackSide}
        depthWrite={true}
        depthTest={true}
      />
    </mesh>
  </group>
);

interface StickmanProps {
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number;
  bodyColor?: string;
  torsoColor?: string;
  expression?: 'smug' | 'shock' | 'scared' | 'happy';
  glasses?: boolean;
  isBetty?: boolean;
  bandage?: boolean;
  pose?: 'stand' | 'point' | 'recoil' | 'brace' | 'celebrate';
  frame?: number;
}

const Stickman: React.FC<StickmanProps> = ({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = 1,
  bodyColor = '#f4f6fa',
  torsoColor = '#e2e8f0',
  expression = 'smug',
  glasses = false,
  isBetty = false,
  bandage = false,
  pose = 'stand',
  frame = 0,
}) => {
  const breathe = Math.sin(frame * 0.12) * 0.02;
  const tremble = pose === 'brace' ? Math.sin(frame * 1.9) * 0.018 : 0;

  // Pose joint rotations
  let torsoRot: [number, number, number] = [0, 0, 0];
  let torsoY = 1.15 + breathe;
  let headRot: [number, number, number] = [0, 0, 0];
  let lShoulderRot: [number, number, number] = [0.05, 0, 0.18];
  let lElbowRot: [number, number, number] = [-0.2, 0, 0];
  let rShoulderRot: [number, number, number] = [0.05, 0, -0.18];
  let rElbowRot: [number, number, number] = [-0.2, 0, 0];
  let lHipRot: [number, number, number] = [0, 0, 0.06];
  let lKneeRot: [number, number, number] = [0, 0, 0];
  let rHipRot: [number, number, number] = [0, 0, -0.06];
  let rKneeRot: [number, number, number] = [0, 0, 0];

  if (pose === 'point') {
    torsoRot = [0.04, 0.12, 0];
    headRot = [-0.08, 0.12, 0];
    lShoulderRot = [-0.25, 0, 0.35];
    lElbowRot = [-0.8, 0, 0];
    rShoulderRot = [-2.05, 0.1, -0.25];
    rElbowRot = [-0.35, 0, 0];
  } else if (pose === 'recoil') {
    torsoRot = [-0.18, -0.1, 0];
    torsoY = 1.1;
    headRot = [-0.15, 0.05, 0.08];
    lShoulderRot = [-1.1, 0, 0.7];
    lElbowRot = [-0.9, 0, 0];
    rShoulderRot = [-1.15, 0, -0.75];
    rElbowRot = [-0.95, 0, 0];
    lHipRot = [-0.15, 0, 0.1];
    lKneeRot = [0.25, 0, 0];
    rHipRot = [-0.05, 0, -0.1];
    rKneeRot = [0.15, 0, 0];
  } else if (pose === 'brace') {
    // Grounded curled-up tucked pose inside corner
    torsoY = 0.62 + tremble * 0.5;
    torsoRot = [0.42, 0, 0];
    headRot = [0.32, 0.15, tremble * 2];
    lHipRot = [-1.72, -0.14, 0.12];
    lKneeRot = [1.85, 0, 0];
    rHipRot = [-1.72, 0.14, -0.12];
    rKneeRot = [1.85, 0, 0];
    lShoulderRot = [-1.15, -0.28, 0.25];
    lElbowRot = [-1.05, 0, 0];
    rShoulderRot = [-1.15, 0.28, -0.25];
    rElbowRot = [-1.05, 0, 0];
  } else if (pose === 'celebrate') {
    const bob = Math.abs(Math.sin(frame * 0.16)) * 0.06;
    torsoY = 1.18 + bob;
    headRot = [-0.06, 0, 0];
    lShoulderRot = [-0.3, 0, 0.38];
    lElbowRot = [-0.55, 0, 0];
    // Right arm lifted holding golden trophy
    rShoulderRot = [-2.25, 0.05, -0.15];
    rElbowRot = [-0.45, 0, 0];
    lHipRot = [0, 0, 0.08];
    rHipRot = [0, 0, -0.08];
  }

  return (
    <group position={[position[0] + tremble, position[1], position[2]]} rotation={rotation} scale={scale}>
      {/* Torso root */}
      <group position={[0, torsoY, 0]} rotation={torsoRot}>
        {/* Rounded pill torso */}
        <OutlinedPart
          geometry={<capsuleGeometry args={[0.25, 0.48, 12, 18]} />}
          color={torsoColor}
          outlineScale={1.08}
        />

        {/* Betty Lou Vintage Operator Uniform Accents */}
        {isBetty && (
          <>
            {/* Red/burgundy bowtie / scarf accent */}
            <mesh position={[0, 0.26, 0.24]} castShadow>
              <boxGeometry args={[0.22, 0.07, 0.05]} />
              <meshStandardMaterial color="#dc2626" roughness={0.5} depthWrite={true} depthTest={true} />
            </mesh>
            {/* Brass uniform buttons */}
            {[0.12, -0.04, -0.18].map((by) => (
              <mesh key={by} position={[0, by, 0.255]}>
                <sphereGeometry args={[0.028, 10, 10]} />
                <meshStandardMaterial
                  color="#facc15"
                  metalness={0.8}
                  roughness={0.25}
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
            ))}
            {/* Flared operator skirt hem */}
            <OutlinedPart
              position={[0, -0.34, 0]}
              geometry={<cylinderGeometry args={[0.26, 0.36, 0.28, 18]} />}
              color="#1e3a5f"
              outlineScale={1.06}
            />
          </>
        )}

        {/* Head */}
        <group position={[0, 0.72, 0]} rotation={headRot}>
          <OutlinedPart
            geometry={<sphereGeometry args={[0.37, 22, 18]} />}
            color={bodyColor}
            outlineScale={1.07}
            roughness={0.35}
          />

          {/* Betty hair bob + vintage operator pillbox cap */}
          {isBetty && (
            <>
              <OutlinedPart
                position={[0, 0.08, -0.1]}
                geometry={<sphereGeometry args={[0.36, 18, 14]} />}
                color="#451a03"
                outlineScale={1.06}
              />
              {/* Side curls */}
              <OutlinedPart
                position={[-0.31, -0.1, -0.06]}
                geometry={<sphereGeometry args={[0.14, 12, 12]} />}
                color="#451a03"
                outlineScale={1.08}
              />
              <OutlinedPart
                position={[0.31, -0.1, -0.06]}
                geometry={<sphereGeometry args={[0.14, 12, 12]} />}
                color="#451a03"
                outlineScale={1.08}
              />
              {/* Operator hat */}
              <OutlinedPart
                position={[0, 0.31, 0.02]}
                rotation={[-0.12, 0, 0]}
                geometry={<cylinderGeometry args={[0.21, 0.23, 0.14, 16]} />}
                color="#1e3a5f"
                outlineScale={1.08}
              />
              <mesh position={[0, 0.31, 0.21]}>
                <boxGeometry args={[0.11, 0.05, 0.03]} />
                <meshStandardMaterial color="#facc15" metalness={0.8} roughness={0.25} depthWrite={true} depthTest={true} />
              </mesh>
              {bandage && (
                <mesh position={[0.18, 0.2, 0.29]} rotation={[0.1, 0.45, -0.35]}>
                  <boxGeometry args={[0.22, 0.075, 0.04]} />
                  <meshStandardMaterial color="#fef3c7" roughness={0.85} depthWrite={true} depthTest={true} />
                </mesh>
              )}
            </>
          )}

          {/* Expressive Eyes & Eyebrows */}
          {expression === 'scared' ? (
            <>
              {/* Squeezed shut anxious eyes */}
              <mesh position={[-0.12, 0.04, 0.34]} rotation={[0, 0, 0.32]}>
                <boxGeometry args={[0.11, 0.028, 0.02]} />
                <meshBasicMaterial color="#09090b" depthWrite={true} depthTest={true} />
              </mesh>
              <mesh position={[0.12, 0.04, 0.34]} rotation={[0, 0, -0.32]}>
                <boxGeometry args={[0.11, 0.028, 0.02]} />
                <meshBasicMaterial color="#09090b" depthWrite={true} depthTest={true} />
              </mesh>
              {/* Worried angled brows */}
              <mesh position={[-0.12, 0.14, 0.33]} rotation={[0, 0, 0.4]}>
                <boxGeometry args={[0.12, 0.026, 0.02]} />
                <meshBasicMaterial color="#09090b" depthWrite={true} depthTest={true} />
              </mesh>
              <mesh position={[0.12, 0.14, 0.33]} rotation={[0, 0, -0.4]}>
                <boxGeometry args={[0.12, 0.026, 0.02]} />
                <meshBasicMaterial color="#09090b" depthWrite={true} depthTest={true} />
              </mesh>
              {/* Grimace mouth */}
              <mesh position={[0, -0.1, 0.34]}>
                <boxGeometry args={[0.13, 0.036, 0.02]} />
                <meshBasicMaterial color="#09090b" depthWrite={true} depthTest={true} />
              </mesh>
            </>
          ) : (
            <>
              {/* Pupils */}
              <mesh position={[-0.115, 0.04, 0.345]}>
                <sphereGeometry args={[expression === 'shock' ? 0.052 : 0.038, 12, 12]} />
                <meshBasicMaterial color="#05070b" depthWrite={true} depthTest={true} />
              </mesh>
              <mesh position={[0.115, 0.04, 0.345]}>
                <sphereGeometry args={[expression === 'shock' ? 0.052 : 0.038, 12, 12]} />
                <meshBasicMaterial color="#05070b" depthWrite={true} depthTest={true} />
              </mesh>
              {/* Eyebrows */}
              <mesh
                position={[-0.115, expression === 'shock' ? 0.18 : 0.135, 0.335]}
                rotation={[0, 0, expression === 'smug' ? -0.2 : expression === 'shock' ? 0.25 : 0.12]}
              >
                <boxGeometry args={[0.12, 0.028, 0.02]} />
                <meshBasicMaterial color="#05070b" depthWrite={true} depthTest={true} />
              </mesh>
              <mesh
                position={[0.115, expression === 'shock' ? 0.18 : 0.135, 0.335]}
                rotation={[0, 0, expression === 'smug' ? 0.22 : expression === 'shock' ? -0.25 : -0.12]}
              >
                <boxGeometry args={[0.12, 0.028, 0.02]} />
                <meshBasicMaterial color="#05070b" depthWrite={true} depthTest={true} />
              </mesh>
              {/* Mouth */}
              {expression === 'smug' && (
                <mesh position={[0.02, -0.11, 0.34]} rotation={[0, 0, 0.18]}>
                  <boxGeometry args={[0.15, 0.028, 0.02]} />
                  <meshBasicMaterial color="#05070b" depthWrite={true} depthTest={true} />
                </mesh>
              )}
              {expression === 'shock' && (
                <mesh position={[0, -0.12, 0.335]}>
                  <sphereGeometry args={[0.068, 14, 14]} />
                  <meshBasicMaterial color="#05070b" depthWrite={true} depthTest={true} />
                </mesh>
              )}
              {expression === 'happy' && (
                <mesh position={[0, -0.1, 0.34]} rotation={[0, 0, Math.PI]}>
                  <torusGeometry args={[0.085, 0.02, 8, 16, Math.PI]} />
                  <meshBasicMaterial color="#05070b" depthWrite={true} depthTest={true} />
                </mesh>
              )}
            </>
          )}

          {/* Optional thick black glasses (Scene 3 smug explainer) */}
          {glasses && (
            <group position={[0, 0.04, 0.36]}>
              <mesh position={[-0.12, 0, 0]}>
                <torusGeometry args={[0.095, 0.022, 8, 18]} />
                <meshStandardMaterial color="#09090b" roughness={0.3} depthWrite={true} depthTest={true} />
              </mesh>
              <mesh position={[0.12, 0, 0]}>
                <torusGeometry args={[0.095, 0.022, 8, 18]} />
                <meshStandardMaterial color="#09090b" roughness={0.3} depthWrite={true} depthTest={true} />
              </mesh>
              <mesh position={[0, 0.01, 0]}>
                <boxGeometry args={[0.08, 0.025, 0.025]} />
                <meshStandardMaterial color="#09090b" roughness={0.3} depthWrite={true} depthTest={true} />
              </mesh>
              {/* Side temples */}
              <mesh position={[-0.25, 0.01, -0.12]} rotation={[0, 0.38, 0]}>
                <boxGeometry args={[0.022, 0.022, 0.25]} />
                <meshStandardMaterial color="#09090b" roughness={0.3} depthWrite={true} depthTest={true} />
              </mesh>
              <mesh position={[0.25, 0.01, -0.12]} rotation={[0, -0.38, 0]}>
                <boxGeometry args={[0.022, 0.022, 0.25]} />
                <meshStandardMaterial color="#09090b" roughness={0.3} depthWrite={true} depthTest={true} />
              </mesh>
            </group>
          )}
        </group>

        {/* Left Arm Hierarchical Pivot */}
        <group position={[-0.31, 0.22, 0]} rotation={lShoulderRot}>
          <OutlinedPart
            position={[0, -0.19, 0]}
            geometry={<capsuleGeometry args={[0.068, 0.26, 8, 12]} />}
            color={bodyColor}
            outlineScale={1.14}
          />
          <group position={[0, -0.36, 0]} rotation={lElbowRot}>
            <OutlinedPart
              position={[0, -0.17, 0]}
              geometry={<capsuleGeometry args={[0.062, 0.24, 8, 12]} />}
              color={bodyColor}
              outlineScale={1.14}
            />
            {bandage && (
              <mesh position={[0, -0.15, 0]}>
                <cylinderGeometry args={[0.072, 0.072, 0.14, 12]} />
                <meshStandardMaterial color="#fef3c7" roughness={0.85} depthWrite={true} depthTest={true} />
              </mesh>
            )}
            <OutlinedPart
              position={[0, -0.34, 0]}
              geometry={<sphereGeometry args={[0.082, 12, 12]} />}
              color={bodyColor}
              outlineScale={1.14}
            />
          </group>
        </group>

        {/* Right Arm Hierarchical Pivot */}
        <group position={[0.31, 0.22, 0]} rotation={rShoulderRot}>
          <OutlinedPart
            position={[0, -0.19, 0]}
            geometry={<capsuleGeometry args={[0.068, 0.26, 8, 12]} />}
            color={bodyColor}
            outlineScale={1.14}
          />
          <group position={[0, -0.36, 0]} rotation={rElbowRot}>
            <OutlinedPart
              position={[0, -0.17, 0]}
              geometry={<capsuleGeometry args={[0.062, 0.24, 8, 12]} />}
              color={bodyColor}
              outlineScale={1.14}
            />
            <OutlinedPart
              position={[0, -0.34, 0]}
              geometry={<sphereGeometry args={[0.082, 12, 12]} />}
              color={bodyColor}
              outlineScale={1.14}
            />
          </group>
        </group>

        {/* Left Leg Hierarchical Pivot */}
        <group position={[-0.14, -0.34, 0]} rotation={lHipRot}>
          <OutlinedPart
            position={[0, -0.22, 0]}
            geometry={<capsuleGeometry args={[0.08, 0.3, 8, 12]} />}
            color={isBetty ? '#334155' : bodyColor}
            outlineScale={1.12}
          />
          <group position={[0, -0.4, 0]} rotation={lKneeRot}>
            <OutlinedPart
              position={[0, -0.2, 0]}
              geometry={<capsuleGeometry args={[0.072, 0.28, 8, 12]} />}
              color={isBetty ? '#f4f6fa' : bodyColor}
              outlineScale={1.12}
            />
            <OutlinedPart
              position={[0, -0.39, 0.08]}
              geometry={<boxGeometry args={[0.16, 0.1, 0.26]} />}
              color="#0f172a"
              outlineScale={1.12}
            />
          </group>
        </group>

        {/* Right Leg Hierarchical Pivot */}
        <group position={[0.14, -0.34, 0]} rotation={rHipRot}>
          <OutlinedPart
            position={[0, -0.22, 0]}
            geometry={<capsuleGeometry args={[0.08, 0.3, 8, 12]} />}
            color={isBetty ? '#334155' : bodyColor}
            outlineScale={1.12}
          />
          <group position={[0, -0.4, 0]} rotation={rKneeRot}>
            <OutlinedPart
              position={[0, -0.2, 0]}
              geometry={<capsuleGeometry args={[0.072, 0.28, 8, 12]} />}
              color={isBetty ? '#f4f6fa' : bodyColor}
              outlineScale={1.12}
            />
            <OutlinedPart
              position={[0, -0.39, 0.08]}
              geometry={<boxGeometry args={[0.16, 0.1, 0.26]} />}
              color="#0f172a"
              outlineScale={1.12}
            />
          </group>
        </group>
      </group>
    </group>
  );
};

// ---------------------------------------------------------------------------
// INSTANCED SPARK BURST & SPEED LINES
// ---------------------------------------------------------------------------

interface SparkBurstProps {
  frame: number;
  triggerFrame: number;
  origin: [number, number, number];
  count?: number;
  color?: string;
  speed?: number;
  seedOffset?: number;
}

const SparkBurst: React.FC<SparkBurstProps> = ({
  frame,
  triggerFrame,
  origin,
  count = 60,
  color = '#fb923c',
  speed = 0.24,
  seedOffset = 0,
}) => {
  const meshRef = useRef<THREE.InstancedMesh | null>(null);
  const local = frame - triggerFrame;

  const particles = useMemo(() => {
    return Array.from({ length: count }, (_, i) => {
      const theta = seededRandom(i * 7.1 + seedOffset) * Math.PI * 2;
      const phi = (seededRandom(i * 11.3 + seedOffset) - 0.35) * Math.PI;
      const spd = speed * (0.45 + seededRandom(i * 17.9 + seedOffset) * 1.15);
      return {
        vx: Math.cos(theta) * Math.cos(phi) * spd,
        vy: Math.sin(phi) * spd + 0.06,
        vz: Math.sin(theta) * Math.cos(phi) * spd,
        size: 0.05 + seededRandom(i * 23.1 + seedOffset) * 0.09,
        life: 24 + seededRandom(i * 31.7 + seedOffset) * 32,
      };
    });
  }, [count, speed, seedOffset]);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      if (local < 0 || local > p.life) {
        dummy.scale.set(0, 0, 0);
        dummy.position.set(0, -100, 0);
      } else {
        const t = local;
        const px = origin[0] + p.vx * t;
        const py = origin[1] + p.vy * t - 0.008 * t * t;
        const pz = origin[2] + p.vz * t;
        const fade = Math.max(0, 1 - t / p.life);
        dummy.position.set(px, py, pz);
        dummy.lookAt(px + p.vx, py + p.vy - 0.016 * t, pz + p.vz);
        dummy.scale.set(p.size * fade, p.size * fade, p.size * 4.5 * fade);
      }
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [frame, local, origin, particles, count]);

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial color={color} depthWrite={true} depthTest={true} />
    </instancedMesh>
  );
};

interface SpeedLinesProps {
  frame: number;
  count?: number;
  radiusX?: number;
  radiusZ?: number;
  heightSpan?: number;
  speed?: number;
  color?: string;
}

const SpeedLines: React.FC<SpeedLinesProps> = ({
  frame,
  count = 54,
  radiusX = 2.6,
  radiusZ = 1.6,
  heightSpan = 12,
  speed = 0.85,
  color = '#bae6fd',
}) => {
  const meshRef = useRef<THREE.InstancedMesh | null>(null);

  const lines = useMemo(() => {
    return Array.from({ length: count }, (_, i) => ({
      x: (seededRandom(i * 13.3 + 5) - 0.5) * 2 * radiusX,
      y0: seededRandom(i * 19.7 + 9) * heightSpan,
      z: -0.6 + seededRandom(i * 29.1 + 3) * radiusZ,
      len: 0.9 + seededRandom(i * 37.9 + 1) * 1.4,
      spd: speed * (0.7 + seededRandom(i * 41.3 + 2) * 0.7),
      thick: 0.018 + seededRandom(i * 53.7 + 4) * 0.025,
    }));
  }, [count, radiusX, radiusZ, heightSpan, speed]);

  useLayoutEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const l = lines[i];
      const y = ((l.y0 + frame * l.spd) % heightSpan) - heightSpan * 0.5;
      dummy.position.set(l.x, y, l.z);
      dummy.scale.set(l.thick, l.len, l.thick);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [frame, lines, count, heightSpan]);

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, count]} frustumCulled={false}>
      <boxGeometry args={[1, 1, 1]} />
      <meshBasicMaterial color={color} transparent opacity={0.62} depthWrite={false} depthTest={true} />
    </instancedMesh>
  );
};

// ---------------------------------------------------------------------------
// SCENE 1 [0–228]: BOMBER IMPACT & SEVERED STEEL CABLES
// ---------------------------------------------------------------------------

const Scene1BomberImpact: React.FC<{ frame: number }> = ({ frame }) => {
  const steelTex = useMemo(() => makeSteelWallTexture(), []);
  const cableTex = useMemo(() => makeCableTexture(), []);

  // Impact at frame 43, cables snap at frame 138
  const planeX = clampLerp(frame, [0, 32, 43, 62], [-9.5, -5.2, -0.35, 0.25]);
  const planeY = clampLerp(frame, [0, 43, 65], [4.15, 3.65, 3.45]);
  const planeTilt = clampLerp(frame, [0, 43, 60], [-0.08, -0.14, -0.32]);

  const fireballScale = frame < 42
    ? 0
    : clampLerp(frame, [42, 47, 74], [0.2, 2.3, 0.01]);
  const fireballOpacity = clampLerp(frame, [42, 46, 74], [0, 0.92, 0]);

  const cablesSnapped = frame >= 138;
  const snapDrop = frame < 138 ? 0 : Math.pow((frame - 138) / 28, 2) * 0.55;
  const elevatorY = -0.35 - (frame < 138 ? 0 : Math.pow((frame - 138) / 38, 2.15) * 3.8);
  const whipAngle = frame < 138 ? 0 : clampLerp(frame, [138, 152, 185], [0, 0.45, 0.18]);

  const s1 = shakeOffset(frame, 43, 30, 0.38);
  const s2 = shakeOffset(frame, 138, 26, 0.32);

  const camEye: [number, number, number] = [
    clampLerp(frame, [0, 43, 130, 228], [1.1, 0.65, 0.25, 0.5]) + s1[0] + s2[0],
    clampLerp(frame, [0, 43, 130, 228], [1.7, 2.85, 1.55, 0.25]) + s1[1] + s2[1],
    clampLerp(frame, [0, 43, 130, 228], [8.8, 9.2, 7.6, 8.6]) + s1[2] + s2[2],
  ];
  const camTarget: [number, number, number] = [
    s1[0] * 0.3,
    clampLerp(frame, [0, 43, 130, 228], [1.5, 2.8, 1.3, -0.5]),
    0,
  ];
  const worldXform = computeWorldTransform(camEye, camTarget);

  const cableXs = [-0.72, -0.24, 0.24, 0.72];

  return (
    <group position={worldXform.position} quaternion={worldXform.quaternion}>
      {/* Lighting */}
      <ambientLight intensity={0.48} color="#cbd5e1" />
      <directionalLight position={[5, 8, 7]} intensity={1.3} color="#e2e8f0" castShadow />
      <pointLight position={[-2.5, 3.6, 2.2]} intensity={frame >= 42 && frame < 95 ? 8 : 1.5} color="#fb923c" distance={14} />
      <pointLight position={[2.8, 1.5, 4.0]} intensity={2.2} color="#38bdf8" distance={12} />

      {/* Back & Side Steel Elevator Shaft Walls */}
      <mesh position={[0, 1.5, -2.1]} receiveShadow>
        <boxGeometry args={[6.2, 16, 0.4]} />
        <meshStandardMaterial map={steelTex} color="#334155" roughness={0.78} metalness={0.5} depthWrite={true} depthTest={true} />
      </mesh>
      <mesh position={[-2.6, 1.5, -0.3]} receiveShadow>
        <boxGeometry args={[0.45, 16, 4.0]} />
        <meshStandardMaterial map={steelTex} color="#1e293b" roughness={0.75} metalness={0.55} depthWrite={true} depthTest={true} />
      </mesh>
      <mesh position={[2.6, 1.5, -0.3]} receiveShadow>
        <boxGeometry args={[0.45, 16, 4.0]} />
        <meshStandardMaterial map={steelTex} color="#1e293b" roughness={0.75} metalness={0.55} depthWrite={true} depthTest={true} />
      </mesh>

      {/* Horizontal steel I-beams */}
      {[-2.5, 0.5, 3.5, 6.2].map((by) => (
        <mesh key={by} position={[0, by, -1.8]} castShadow>
          <boxGeometry args={[5.2, 0.24, 0.26]} />
          <meshStandardMaterial color="#475569" metalness={0.72} roughness={0.4} depthWrite={true} depthTest={true} />
        </mesh>
      ))}

      {/* Stylized 3D Bomber Silhouette Crashing into Upper Shaft Wall */}
      <group position={[planeX, planeY, -0.45]} rotation={[0.1, 0.12, planeTilt]}>
        {/* Fuselage */}
        <OutlinedPart
          rotation={[0, 0, Math.PI / 2]}
          geometry={<capsuleGeometry args={[0.38, 2.2, 10, 16]} />}
          color="#3f4c3d"
          outlineScale={1.06}
          metalness={0.55}
          roughness={0.45}
        />
        {/* Nose cone */}
        <mesh position={[1.4, -0.02, 0]} rotation={[0, 0, -Math.PI / 2]}>
          <coneGeometry args={[0.34, 0.55, 12]} />
          <meshStandardMaterial color="#4b5563" metalness={0.65} roughness={0.35} depthWrite={true} depthTest={true} />
        </mesh>
        {/* Main Wings */}
        <OutlinedPart
          position={[0.15, 0.05, 0]}
          geometry={<boxGeometry args={[0.92, 0.12, 4.2]} />}
          color="#364234"
          outlineScale={1.05}
          metalness={0.45}
        />
        {/* Twin engines */}
        <mesh position={[0.55, -0.06, 0.95]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.2, 0.22, 0.65, 12]} />
          <meshStandardMaterial color="#1f2937" metalness={0.7} roughness={0.35} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[0.55, -0.06, -0.95]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.2, 0.22, 0.65, 12]} />
          <meshStandardMaterial color="#1f2937" metalness={0.7} roughness={0.35} depthWrite={true} depthTest={true} />
        </mesh>
        {/* Tail fin */}
        <OutlinedPart
          position={[-1.15, 0.42, 0]}
          geometry={<boxGeometry args={[0.62, 0.72, 0.1]} />}
          color="#2f3a2d"
          outlineScale={1.06}
        />
      </group>

      {/* Orange emissive impact hole & fireball */}
      {frame >= 42 && (
        <group position={[-1.4, 3.65, -0.35]}>
          <mesh scale={[fireballScale, fireballScale * 0.85, fireballScale * 0.85]}>
            <sphereGeometry args={[0.72, 16, 14]} />
            <meshBasicMaterial
              color="#fb923c"
              transparent
              opacity={fireballOpacity}
              depthWrite={false}
              depthTest={true}
            />
          </mesh>
          <mesh scale={[fireballScale * 0.58, fireballScale * 0.58, fireballScale * 0.58]}>
            <sphereGeometry args={[0.56, 14, 12]} />
            <meshBasicMaterial
              color="#fef08a"
              transparent
              opacity={fireballOpacity}
              depthWrite={false}
              depthTest={true}
            />
          </mesh>
          {/* Glowing debris crack ring on wall */}
          <mesh position={[-1.02, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
            <circleGeometry args={[1.05, 16]} />
            <meshBasicMaterial color="#0b0f19" depthWrite={true} depthTest={true} />
          </mesh>
          <mesh position={[-0.99, 0, 0]} rotation={[0, Math.PI / 2, 0]}>
            <ringGeometry args={[0.88, 1.15, 16]} />
            <meshBasicMaterial
              color="#f97316"
              transparent
              opacity={clampLerp(frame, [42, 60, 140], [0.95, 0.7, 0.25])}
              depthWrite={false}
              depthTest={true}
            />
          </mesh>
        </group>
      )}

      {/* Braided Steel Cables */}
      {cableXs.map((cx, i) => {
        if (!cablesSnapped) {
          return (
            <mesh key={cx} position={[cx, 3.85, -0.15]} castShadow>
              <cylinderGeometry args={[0.068, 0.068, 7.6, 12]} />
              <meshStandardMaterial
                map={cableTex}
                metalness={0.85}
                roughness={0.32}
                depthWrite={true}
                depthTest={true}
              />
            </mesh>
          );
        }
        const dir = i % 2 === 0 ? 1 : -1;
        return (
          <group key={cx}>
            {/* Upper whipping stub */}
            <group position={[cx, 7.6, -0.15]} rotation={[0, 0, whipAngle * dir]}>
              <mesh position={[0, -2.5, 0]}>
                <cylinderGeometry args={[0.068, 0.068, 5.0, 12]} />
                <meshStandardMaterial
                  map={cableTex}
                  metalness={0.85}
                  roughness={0.32}
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
            </group>
            {/* Lower falling recoiled stub */}
            <group position={[cx, elevatorY + 1.55 - snapDrop * 0.2, -0.15]} rotation={[0.08 * dir, 0, -whipAngle * 0.85 * dir]}>
              <mesh position={[0, 0.75, 0]}>
                <cylinderGeometry args={[0.068, 0.068, 1.55, 12]} />
                <meshStandardMaterial
                  map={cableTex}
                  metalness={0.85}
                  roughness={0.32}
                  depthWrite={true}
                  depthTest={true}
                />
              </mesh>
              {/* Glowing white-hot severed tip */}
              <mesh position={[0, 1.55, 0]}>
                <sphereGeometry args={[0.095, 10, 10]} />
                <meshBasicMaterial color="#fde047" depthWrite={true} depthTest={true} />
              </mesh>
            </group>
          </group>
        );
      })}

      {/* Elevator Car Top & Frame */}
      <group position={[0, elevatorY, -0.15]}>
        <OutlinedPart
          position={[0, 0, 0]}
          geometry={<boxGeometry args={[2.5, 2.7, 2.1]} />}
          color="#374151"
          outlineScale={1.03}
          metalness={0.62}
          roughness={0.4}
        />
        {/* Brass roof crossbar & shackles */}
        <mesh position={[0, 1.44, 0]}>
          <boxGeometry args={[2.3, 0.2, 0.52]} />
          <meshStandardMaterial color="#b45309" metalness={0.78} roughness={0.3} depthWrite={true} depthTest={true} />
        </mesh>
        {cableXs.map((cx) => (
          <mesh key={cx} position={[cx, 1.58, 0]}>
            <cylinderGeometry args={[0.11, 0.13, 0.24, 12]} />
            <meshStandardMaterial color="#94a3b8" metalness={0.85} roughness={0.25} depthWrite={true} depthTest={true} />
          </mesh>
        ))}
        {/* Amber front window glow */}
        <mesh position={[0, 0.25, 1.07]}>
          <boxGeometry args={[1.6, 1.25, 0.04]} />
          <meshStandardMaterial
            color="#f59e0b"
            emissive="#f59e0b"
            emissiveIntensity={0.65}
            roughness={0.2}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      </group>

      {/* Spark Bursts */}
      <SparkBurst frame={frame} triggerFrame={43} origin={[-1.0, 3.65, -0.1]} count={68} color="#fb923c" speed={0.28} seedOffset={1} />
      <SparkBurst frame={frame} triggerFrame={138} origin={[0, 1.35, 0.15]} count={62} color="#fde047" speed={0.24} seedOffset={40} />
    </group>
  );
};

// ---------------------------------------------------------------------------
// SCENE 2 [229–388]: WIDE 75-STORY SKYSCRAPER PLUNGE
// ---------------------------------------------------------------------------

const Scene2WidePlunge: React.FC<{ frame: number }> = ({ frame }) => {
  const local = frame - 229;
  const scrollDist = Math.pow(local / 12, 1.35) * 1.45;

  const markerTextures = useMemo(() => {
    return ['75', '60', '45', '30', '15'].map((lbl) => ({
      label: lbl,
      tex: makeFloorMarkerTexture(lbl),
    }));
  }, []);

  const jitter = Math.sin(local * 1.8) * 0.055;
  const camEye: [number, number, number] = [
    clampLerp(local, [0, 80, 160], [1.4, -0.8, 0.35]) + jitter * 0.4,
    clampLerp(local, [0, 80, 160], [1.2, 0.6, 0.25]),
    clampLerp(local, [0, 80, 160], [11.8, 10.6, 9.8]),
  ];
  const worldXform = computeWorldTransform(camEye, [0, 0.3, 0]);

  return (
    <group position={worldXform.position} quaternion={worldXform.quaternion}>
      <ambientLight intensity={0.45} color="#cbd5e1" />
      <directionalLight position={[6, 6, 8]} intensity={1.2} color="#93c5fd" castShadow />
      <pointLight position={[0, -0.2, 2.5]} intensity={3.8} color="#f97316" distance={10} />
      <pointLight position={[0, 2.5, 4.0]} intensity={2.4} color="#38bdf8" distance={14} />

      {/* Tall Empire State Inspired Cutaway Skyscraper Flanks */}
      {[-3.2, 3.2].map((sx, sideIdx) => (
        <group key={sx} position={[sx, 0, -0.4]}>
          <mesh>
            <boxGeometry args={[2.1, 24, 3.2]} />
            <meshStandardMaterial color="#1e293b" roughness={0.7} metalness={0.45} depthWrite={true} depthTest={true} />
          </mesh>
          {/* Scrolling office floor slabs & glowing windows */}
          {Array.from({ length: 12 }, (_, r) => {
            const wy = ((r * 2.1 + scrollDist) % 25.2) - 12.6;
            const lit = seededRandom(r * 17 + sideIdx * 99) > 0.45;
            return (
              <group key={r} position={[0, wy, 1.62]}>
                <mesh>
                  <boxGeometry args={[2.15, 0.22, 0.14]} />
                  <meshStandardMaterial color="#0f172a" depthWrite={true} depthTest={true} />
                </mesh>
                {lit && (
                  <mesh position={[sideIdx === 0 ? -0.25 : 0.25, 0.9, 0.02]}>
                    <planeGeometry args={[0.9, 0.65]} />
                    <meshBasicMaterial color="#fde68a" transparent opacity={0.4} depthWrite={false} />
                  </mesh>
                )}
              </group>
            );
          })}
        </group>
      ))}

      {/* Dark recessed center shaft back wall */}
      <mesh position={[0, 0, -2.1]}>
        <boxGeometry args={[4.4, 24, 0.35]} />
        <meshStandardMaterial color="#0b1120" roughness={0.85} depthWrite={true} depthTest={true} />
      </mesh>

      {/* Scrolling horizontal steel shaft beams */}
      {Array.from({ length: 10 }, (_, idx) => {
        const y = ((idx * 2.4 + scrollDist) % 24) - 12;
        return (
          <mesh key={idx} position={[0, y, -1.7]}>
            <boxGeometry args={[4.2, 0.22, 0.28]} />
            <meshStandardMaterial color="#334155" metalness={0.7} roughness={0.35} depthWrite={true} depthTest={true} />
          </mesh>
        );
      })}

      {/* Glowing 3D Floor Marker Sprites scrolling past 75 -> 60 -> 45 -> 30 -> 15 */}
      {markerTextures.map((m, idx) => {
        const passFrame = 18 + idx * 32;
        const y = (passFrame - local) * -0.26;
        if (y < -8 || y > 9) return null;
        return (
          <sprite key={m.label} position={[1.75, y, 0.85]} scale={[1.38, 0.86, 1]}>
            <spriteMaterial map={m.tex} transparent depthTest={false} />
          </sprite>
        );
      })}

      {/* Plunging Elevator Car */}
      <group position={[jitter * 0.6, 0.4 + Math.sin(local * 0.35) * 0.14, -0.3]}>
        <OutlinedPart
          geometry={<boxGeometry args={[2.1, 2.35, 1.75]} />}
          color="#374151"
          outlineScale={1.04}
          metalness={0.62}
          roughness={0.38}
        />
        {/* Brass Art Deco trim */}
        <mesh position={[0, 1.05, 0.88]}>
          <boxGeometry args={[2.1, 0.16, 0.08]} />
          <meshStandardMaterial color="#d97706" metalness={0.8} roughness={0.28} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[0, -1.05, 0.88]}>
          <boxGeometry args={[2.1, 0.16, 0.08]} />
          <meshStandardMaterial color="#d97706" metalness={0.8} roughness={0.28} depthWrite={true} depthTest={true} />
        </mesh>
        {/* Red-orange emergency window glow */}
        <mesh position={[0, 0.05, 0.9]}>
          <boxGeometry args={[1.35, 1.15, 0.04]} />
          <meshBasicMaterial color={Math.sin(local * 0.7) > 0 ? '#fb923c' : '#ef4444'} depthWrite={true} depthTest={true} />
        </mesh>
        {/* Trailing broken cable ends whipping above car roof */}
        {[-0.55, 0, 0.55].map((cx, i) => (
          <mesh key={cx} position={[cx, 1.85, 0]} rotation={[0.1, 0, Math.sin(local * 0.9 + i * 2) * 0.28]}>
            <cylinderGeometry args={[0.045, 0.045, 1.45, 8]} />
            <meshStandardMaterial color="#64748b" metalness={0.8} roughness={0.35} depthWrite={true} depthTest={true} />
          </mesh>
        ))}
      </group>

      {/* High-speed upward wind streaks */}
      <SpeedLines frame={local} count={60} radiusX={2.9} radiusZ={1.8} heightSpan={15} speed={1.15} color="#7dd3fc" />
    </group>
  );
};

// ---------------------------------------------------------------------------
// SCENE 3 [389–569]: THE JUMP MYTH — SMUG STICKMAN & CHALKBOARD
// ---------------------------------------------------------------------------

const Scene3ChalkboardMyth: React.FC<{ frame: number }> = ({ frame }) => {
  const local = frame - 389;
  const boardTex = useMemo(() => makeChalkboardTexture(), []);

  const hitX = frame >= 466;
  const xSpring = spring({
    frame: Math.max(0, frame - 466),
    fps: 30,
    config: { damping: 10, stiffness: 260, mass: 0.7 },
  });
  const xZ = hitX ? interpolate(xSpring, [0, 1], [5.8, -0.22]) : 99;
  const xScale = hitX ? interpolate(xSpring, [0, 1], [2.4, 1.0]) : 0;

  const xShake = shakeOffset(frame, 466, 22, 0.3);

  const camEye: [number, number, number] = [
    clampLerp(local, [0, 77, 180], [-0.35, -0.15, 0.2]) + xShake[0],
    clampLerp(local, [0, 77, 180], [2.45, 2.55, 2.4]) + xShake[1],
    clampLerp(local, [0, 77, 180], [11.6, 10.6, 11.0]) + xShake[2],
  ];
  const worldXform = computeWorldTransform(camEye, [0, 2.3, -0.1]);

  return (
    <group position={worldXform.position} quaternion={worldXform.quaternion}>
      <ambientLight intensity={0.62} color="#e2e8f0" />
      <directionalLight position={[4, 8, 8]} intensity={1.25} color="#fff7ed" castShadow />
      <pointLight position={[-2.5, 4.5, 3.5]} intensity={2.2} color="#38bdf8" distance={14} />

      {/* Grounded Studio Floor */}
      <mesh position={[0, -0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[18, 18]} />
        <meshStandardMaterial color="#172033" roughness={0.85} metalness={0.12} depthWrite={true} depthTest={true} />
      </mesh>
      <mesh position={[0, -0.01, -0.5]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[2.1, 2.18, 32]} />
        <meshBasicMaterial color="#334155" depthWrite={true} depthTest={true} />
      </mesh>

      {/* Standing Wooden Chalkboard Easel (Cleanly elevated above stickman & below captions) */}
      <group position={[0.15, 0, -0.65]}>
        {/* Wooden easel legs grounded at y = 0 */}
        <mesh position={[-1.45, 1.85, 0]} rotation={[0, 0, -0.06]} castShadow>
          <boxGeometry args={[0.14, 3.7, 0.16]} />
          <meshStandardMaterial color="#78350f" roughness={0.75} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[1.45, 1.85, 0]} rotation={[0, 0, 0.06]} castShadow>
          <boxGeometry args={[0.14, 3.7, 0.16]} />
          <meshStandardMaterial color="#78350f" roughness={0.75} depthWrite={true} depthTest={true} />
        </mesh>
        {/* Board frame */}
        <OutlinedPart
          position={[0, 3.52, 0.05]}
          geometry={<boxGeometry args={[3.72, 2.58, 0.16]} />}
          color="#78350f"
          outlineScale={1.03}
          roughness={0.72}
        />
        {/* Chalkboard Canvas Front Face */}
        <mesh position={[0, 3.52, 0.145]}>
          <planeGeometry args={[3.44, 2.32]} />
          <meshStandardMaterial map={boardTex} roughness={0.92} depthWrite={true} depthTest={true} />
        </mesh>
      </group>

      {/* Giant 3D Red "X" Slamming onto Chalkboard at frame 466 */}
      {hitX && (
        <group position={[0.15, 3.52, xZ]} scale={[xScale, xScale, xScale]}>
          <OutlinedPart
            rotation={[0, 0, Math.PI / 4]}
            geometry={<boxGeometry args={[3.1, 0.42, 0.24]} />}
            color="#ef4444"
            outlineScale={1.06}
            emissive="#991b1b"
            emissiveIntensity={0.35}
            roughness={0.32}
          />
          <OutlinedPart
            rotation={[0, 0, -Math.PI / 4]}
            geometry={<boxGeometry args={[3.1, 0.42, 0.24]} />}
            color="#ef4444"
            outlineScale={1.06}
            emissive="#991b1b"
            emissiveIntensity={0.35}
            roughness={0.32}
          />
        </group>
      )}

      {/* Smug Explainer Stickman with Black Glasses (strictly in front of easel, feet grounded at y=0) */}
      <Stickman
        position={[-0.95, 0, 1.05]}
        rotation={[0, 0.28, 0]}
        scale={0.96}
        glasses={true}
        expression={hitX ? 'shock' : 'smug'}
        pose={hitX ? 'recoil' : 'point'}
        frame={local}
      />

      {/* Dust puff when X slams */}
      <SparkBurst frame={frame} triggerFrame={466} origin={[0.15, 3.52, -0.15]} count={36} color="#f8fafc" speed={0.14} seedOffset={77} />
    </group>
  );
};

// ---------------------------------------------------------------------------
// SCENE 4 [570–780]: INSIDE THE ELEVATOR — BETTY LOU BRACING
// ---------------------------------------------------------------------------

const Scene4BettyInside: React.FC<{ frame: number }> = ({ frame }) => {
  const local = frame - 570;
  const woodTex = useMemo(() => makeWoodPanelTexture(), []);

  const vibX = Math.sin(local * 2.1) * 0.032;
  const vibY = Math.cos(local * 2.7) * 0.024;
  const bulbFlicker = 1.65 + (Math.sin(local * 1.1) > 0.72 ? -0.95 : 0.25);

  const camEye: [number, number, number] = [
    clampLerp(local, [0, 210], [0.65, 0.28]) + vibX,
    clampLerp(local, [0, 210], [1.65, 1.25]) + vibY,
    clampLerp(local, [0, 210], [6.4, 5.25]),
  ];
  const worldXform = computeWorldTransform(camEye, [-0.35, 0.92, -0.45]);

  return (
    <group position={worldXform.position} quaternion={worldXform.quaternion}>
      <ambientLight intensity={0.34} color="#94a3b8" />
      {/* Flickering warm vintage overhead bulb */}
      <pointLight position={[0, 2.55, 0.1]} intensity={bulbFlicker * 1.8} color="#fbbf24" distance={9} />
      <pointLight position={[-1.4, 1.1, 1.8]} intensity={1.8} color="#38bdf8" distance={8} />

      {/* Elevator Box Interior Cutaway */}
      <group position={[vibX * 0.35, vibY * 0.35, 0]}>
        {/* Steel checkered floor */}
        <mesh position={[0, 0, 0]} receiveShadow>
          <boxGeometry args={[2.8, 0.18, 2.6]} />
          <meshStandardMaterial color="#1e293b" metalness={0.6} roughness={0.55} depthWrite={true} depthTest={true} />
        </mesh>
        {/* Ceiling */}
        <mesh position={[0, 2.85, 0]}>
          <boxGeometry args={[2.8, 0.2, 2.6]} />
          <meshStandardMaterial color="#1e293b" metalness={0.5} roughness={0.6} depthWrite={true} depthTest={true} />
        </mesh>
        {/* Back paneled wood wall */}
        <mesh position={[0, 1.42, -1.25]} receiveShadow>
          <boxGeometry args={[2.8, 2.8, 0.14]} />
          <meshStandardMaterial map={woodTex} roughness={0.68} depthWrite={true} depthTest={true} />
        </mesh>
        {/* Left paneled wood wall */}
        <mesh position={[-1.35, 1.42, 0]} receiveShadow>
          <boxGeometry args={[0.14, 2.8, 2.6]} />
          <meshStandardMaterial map={woodTex} roughness={0.68} depthWrite={true} depthTest={true} />
        </mesh>
        {/* Brass handrails */}
        <mesh position={[0, 0.95, -1.08]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.04, 0.04, 2.4, 12]} />
          <meshStandardMaterial color="#f59e0b" metalness={0.85} roughness={0.22} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[-1.18, 0.95, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.04, 0.04, 2.2, 12]} />
          <meshStandardMaterial color="#f59e0b" metalness={0.85} roughness={0.22} depthWrite={true} depthTest={true} />
        </mesh>

        {/* Overhead caged bulb */}
        <mesh position={[0, 2.64, 0]}>
          <sphereGeometry args={[0.14, 12, 12]} />
          <meshBasicMaterial color={bulbFlicker > 1.2 ? '#fef08a' : '#f59e0b'} depthWrite={true} depthTest={true} />
        </mesh>

        {/* Right edge grated iron scissor gate framing cutaway opening */}
        {Array.from({ length: 7 }, (_, i) => (
          <mesh key={i} position={[1.28, 1.42, -1.0 + i * 0.36]}>
            <cylinderGeometry args={[0.028, 0.028, 2.75, 8]} />
            <meshStandardMaterial color="#475569" metalness={0.8} roughness={0.35} depthWrite={true} depthTest={true} />
          </mesh>
        ))}

        {/* Stickman Betty Lou tucked tightly in back-left corner bracing */}
        <Stickman
          position={[-0.68, 0.08, -0.58]}
          rotation={[0, 0.62, 0]}
          scale={0.95}
          isBetty={true}
          bandage={true}
          expression="scared"
          pose="brace"
          frame={local}
        />
      </group>

      {/* Sparks & dust streaks hurtling past open right side / outside gate */}
      <SpeedLines frame={local} count={40} radiusX={1.2} radiusZ={1.2} heightSpan={8} speed={0.95} color="#fdba74" />
      <group position={[1.85, 0, 0.2]}>
        <SpeedLines frame={local + 19} count={32} radiusX={0.8} radiusZ={1.5} heightSpan={8} speed={1.1} color="#e2e8f0" />
      </group>
    </group>
  );
};

// ---------------------------------------------------------------------------
// SCENE 5 [781–1026]: PHYSICS DIAGRAM — COILED CABLE SPRING
// ---------------------------------------------------------------------------

const Scene5CableSpring: React.FC<{ frame: number }> = ({ frame }) => {
  const local = frame - 781;
  const cableTex = useMemo(() => makeCableTexture(), []);
  const springLabelTex = useMemo(
    () => makeTextBadgeTexture('CABLE SPRING', 'SHOCK ABSORBER', '#0f172a', '#facc15', '#fef9c3'),
    []
  );

  // Cable loops begin piling up at frame 858 (local = 77)
  const pileProgress = clampLerp(frame, [852, 922], [0, 1]);

  // Helical 3D spring geometry built procedurally once
  const helixGeo = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    const turns = 5.5;
    const steps = 90;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const angle = t * turns * Math.PI * 2;
      const r = 1.15;
      pts.push(new THREE.Vector3(Math.cos(angle) * r, t * 2.1, Math.sin(angle) * r));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    return new THREE.TubeGeometry(curve, 96, 0.085, 10, false);
  }, []);

  // Coil loops deterministic layout
  const cableLoops = useMemo(() => {
    return Array.from({ length: 18 }, (_, i) => ({
      x: (seededRandom(i * 11.1 + 3) - 0.5) * 1.15,
      y: 0.14 + i * 0.095,
      z: (seededRandom(i * 17.7 + 8) - 0.5) * 0.85,
      rx: Math.PI / 2 + (seededRandom(i * 23.9) - 0.5) * 0.35,
      ry: (seededRandom(i * 31.3) - 0.5) * 0.35,
      r: 0.65 + seededRandom(i * 41.7) * 0.48,
      tube: 0.068 + seededRandom(i * 53.3) * 0.022,
    }));
  }, []);

  const springShow = clampLerp(frame, [925, 955], [0, 1]);
  const compressCycle = frame < 955
    ? 1.0
    : 1.0 - 0.46 * Math.pow(Math.sin(Math.min(Math.PI, ((frame - 955) / 68) * Math.PI)), 1.2);
  const carY = 2.68 + (compressCycle - 1.0) * 1.95 + (frame < 955 ? clampLerp(frame, [890, 955], [2.4, 0]) : 0);

  const camEye: [number, number, number] = [
    clampLerp(local, [0, 120, 245], [0.95, 0.35, -0.4]),
    clampLerp(local, [0, 120, 245], [2.35, 2.15, 2.3]),
    clampLerp(local, [0, 120, 245], [10.4, 9.5, 9.8]),
  ];
  const worldXform = computeWorldTransform(camEye, [0, 1.85, 0]);

  return (
    <group position={worldXform.position} quaternion={worldXform.quaternion}>
      <ambientLight intensity={0.58} color="#cbd5e1" />
      <directionalLight position={[4, 9, 8]} intensity={1.35} color="#f8fafc" castShadow />
      <pointLight position={[0, 1.6, 3.2]} intensity={3.2 * springShow + 1.0} color="#facc15" distance={10} />

      {/* Clean blueprint shaft backdrop */}
      <mesh position={[0, 3.2, -1.8]}>
        <planeGeometry args={[10, 12]} />
        <meshStandardMaterial color="#0b1222" roughness={0.9} depthWrite={true} depthTest={true} />
      </mesh>
      {/* Concrete basement floor */}
      <mesh position={[0, -0.3, 0]} receiveShadow>
        <boxGeometry args={[4.8, 0.6, 3.4]} />
        <meshStandardMaterial color="#475569" roughness={0.88} depthWrite={true} depthTest={true} />
      </mesh>
      {/* Shaft side walls */}
      {[-1.95, 1.95].map((wx) => (
        <mesh key={wx} position={[wx, 3.6, -0.2]}>
          <boxGeometry args={[0.35, 8.2, 2.9]} />
          <meshStandardMaterial color="#1e293b" roughness={0.65} metalness={0.35} depthWrite={true} depthTest={true} />
        </mesh>
      ))}
      {/* Thin blueprint horizontal guide bars */}
      {[1, 2, 3, 4, 5].map((hy) => (
        <mesh key={hy} position={[0, hy, -1.65]}>
          <boxGeometry args={[3.6, 0.025, 0.02]} />
          <meshBasicMaterial color="#1e3a5f" depthWrite={true} depthTest={true} />
        </mesh>
      ))}

      {/* Coiled Steel Cable Pile */}
      <group scale={[1, Math.max(0.01, compressCycle * 0.92 + 0.08), 1]}>
        {cableLoops.map((loop, idx) => {
          const threshold = idx / cableLoops.length;
          if (pileProgress < threshold) return null;
          const dropT = Math.min(1, (pileProgress - threshold) * 8);
          const loopY = loop.y + (1 - easeOutCubic(dropT)) * 4.5;
          return (
            <mesh
              key={idx}
              position={[loop.x, loopY, loop.z]}
              rotation={[loop.rx, loop.ry, 0]}
              castShadow
            >
              <torusGeometry args={[loop.r, loop.tube, 10, 22]} />
              <meshStandardMaterial
                map={cableTex}
                color="#94a3b8"
                metalness={0.82}
                roughness={0.36}
                depthWrite={true}
                depthTest={true}
              />
            </mesh>
          );
        })}
      </group>

      {/* Glowing 3D Helical Spring Icon Overlay */}
      {springShow > 0.01 && (
        <mesh geometry={helixGeo} position={[0, 0.05, 0.15]} scale={[1, Math.max(0.25, compressCycle), 1]}>
          <meshStandardMaterial
            color="#facc15"
            emissive="#eab308"
            emissiveIntensity={0.85 * springShow}
            transparent
            opacity={0.78 * springShow}
            metalness={0.6}
            roughness={0.2}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
      )}

      {/* Descending Elevator Car Silhouette Testing the Spring */}
      <group position={[0, carY, 0]}>
        <OutlinedPart
          geometry={<boxGeometry args={[2.55, 1.45, 1.9]} />}
          color="#334155"
          outlineScale={1.04}
          metalness={0.6}
          roughness={0.38}
        />
        <mesh position={[0, -0.74, 0]}>
          <boxGeometry args={[2.55, 0.12, 1.92]} />
          <meshStandardMaterial color="#f59e0b" metalness={0.75} roughness={0.3} depthWrite={true} depthTest={true} />
        </mesh>
      </group>

      {/* Crisp Offline Sprite Label */}
      {springShow > 0.15 && (
        <sprite position={[0, 4.18, 1.1]} scale={[2.8, 1.05, 1]}>
          <spriteMaterial map={springLabelTex} transparent opacity={springShow} depthTest={false} />
        </sprite>
      )}
    </group>
  );
};

// ---------------------------------------------------------------------------
// SCENE 6 [1027–1228]: TIGHT-CLEARANCE AIR CUSHION PISTON
// ---------------------------------------------------------------------------

const Scene6AirCushion: React.FC<{ frame: number }> = ({ frame }) => {
  const local = frame - 1027;
  const airLabelTex = useMemo(
    () => makeTextBadgeTexture('AIR CUSHION', 'PISTON EFFECT', '#0f172a', '#22d3ee', '#cffafe'),
    []
  );

  // Strong ease-out deceleration mimicking pneumatic air cushion
  const fallT = easeOutCubic(Math.min(1, local / 165));
  const carY = 4.6 - fallT * 2.75;
  const cushionHeight = Math.max(0.55, carY - 0.72);
  const arrowShow = clampLerp(frame, [1095, 1125], [0, 1]);
  const pressureGlow = clampLerp(frame, [1050, 1130, 1200], [0.22, 0.65, 0.88]);

  const camEye: [number, number, number] = [
    clampLerp(local, [0, 100, 202], [-0.45, 0.15, 0.35]),
    clampLerp(local, [0, 100, 202], [2.45, 2.05, 1.9]),
    clampLerp(local, [0, 100, 202], [10.6, 9.6, 9.2]),
  ];
  const worldXform = computeWorldTransform(camEye, [0, 1.85, 0]);

  const arrowXs = [-1.02, -0.34, 0.34, 1.02];

  return (
    <group position={worldXform.position} quaternion={worldXform.quaternion}>
      <ambientLight intensity={0.55} color="#cbd5e1" />
      <directionalLight position={[4, 8, 8]} intensity={1.25} color="#f8fafc" castShadow />
      <pointLight position={[0, 1.0, 2.8]} intensity={3.2 * pressureGlow + 1.0} color="#22d3ee" distance={10} />

      {/* Concrete basement floor */}
      <mesh position={[0, -0.3, 0]} receiveShadow>
        <boxGeometry args={[4.6, 0.6, 3.2]} />
        <meshStandardMaterial color="#475569" roughness={0.88} depthWrite={true} depthTest={true} />
      </mesh>

      {/* Ultra-tight shaft walls (inner width = 3.04 vs car width = 2.74 -> 0.15 gap!) */}
      {[-1.7, 1.7].map((wx) => (
        <mesh key={wx} position={[wx, 3.4, -0.1]}>
          <boxGeometry args={[0.36, 7.8, 2.6]} />
          <meshStandardMaterial color="#1e293b" roughness={0.62} metalness={0.45} depthWrite={true} depthTest={true} />
        </mesh>
      ))}
      {/* Glowing cyan gap markers highlighting tight clearance */}
      {[-1.47, 1.47].map((gx) => (
        <mesh key={gx} position={[gx, 2.6, 1.24]}>
          <boxGeometry args={[0.045, 5.2, 0.04]} />
          <meshBasicMaterial color="#38bdf8" transparent opacity={0.75} depthWrite={false} />
        </mesh>
      ))}

      {/* Back dark slate wall */}
      <mesh position={[0, 3.4, -1.6]}>
        <planeGeometry args={[8.5, 10.5]} />
        <meshStandardMaterial color="#09101f" roughness={0.92} depthWrite={true} depthTest={true} />
      </mesh>

      {/* Compressed Glowing Cyan Air Cushion Volume */}
      <mesh position={[0, cushionHeight / 2, 0]}>
        <boxGeometry args={[2.86, cushionHeight, 1.85]} />
        <meshStandardMaterial
          color="#06b6d4"
          emissive="#22d3ee"
          emissiveIntensity={pressureGlow * 1.1}
          transparent
          opacity={0.18 + pressureGlow * 0.28}
          depthWrite={false}
          depthTest={true}
        />
      </mesh>

      {/* Glowing Cyan Upward Pressure Arrows */}
      {arrowShow > 0.01 &&
        arrowXs.map((ax, i) => {
          const pulse = Math.sin(local * 0.25 + i * 0.9) * 0.08;
          const aH = Math.max(0.45, Math.min(1.45, cushionHeight * 0.72 + pulse));
          const baseY = 0.14;
          return (
            <group key={ax} position={[ax, baseY, 0.65]} scale={[arrowShow, arrowShow, arrowShow]}>
              <mesh position={[0, aH * 0.42, 0]}>
                <cylinderGeometry args={[0.068, 0.068, aH * 0.8, 10]} />
                <meshBasicMaterial color="#22d3ee" depthWrite={true} depthTest={true} />
              </mesh>
              <mesh position={[0, aH * 0.9, 0]}>
                <coneGeometry args={[0.17, 0.34, 12]} />
                <meshBasicMaterial color="#a5f3fc" depthWrite={true} depthTest={true} />
              </mesh>
            </group>
          );
        })}

      {/* Tiny cyan air slip particles squeezing through tight side gaps */}
      <group position={[-1.46, 2.2, 0.55]}>
        <SpeedLines frame={local} count={14} radiusX={0.04} radiusZ={0.2} heightSpan={3.8} speed={0.22} color="#67e8f9" />
      </group>
      <group position={[1.46, 2.2, 0.55]}>
        <SpeedLines frame={local + 9} count={14} radiusX={0.04} radiusZ={0.2} heightSpan={3.8} speed={0.22} color="#67e8f9" />
      </group>

      {/* Tight-fitting Elevator Car Decelerating Smoothly */}
      <group position={[0, carY, 0]}>
        <OutlinedPart
          geometry={<boxGeometry args={[2.74, 1.48, 1.95]} />}
          color="#334155"
          outlineScale={1.03}
          metalness={0.62}
          roughness={0.36}
        />
        {/* Brass trim & glowing cyan bottom reflection */}
        <mesh position={[0, -0.73, 0]}>
          <boxGeometry args={[2.76, 0.12, 1.98]} />
          <meshStandardMaterial
            color="#22d3ee"
            emissive="#06b6d4"
            emissiveIntensity={pressureGlow * 0.9}
            depthWrite={true}
            depthTest={true}
          />
        </mesh>
        <mesh position={[0, 0.1, 0.99]}>
          <boxGeometry args={[1.45, 0.88, 0.04]} />
          <meshStandardMaterial color="#f59e0b" emissive="#d97706" emissiveIntensity={0.45} depthWrite={true} depthTest={true} />
        </mesh>
      </group>

      {/* Sprite Badge */}
      {arrowShow > 0.1 && (
        <sprite position={[0, 4.15, 1.1]} scale={[2.8, 1.05, 1]}>
          <spriteMaterial map={airLabelTex} transparent opacity={arrowShow} depthTest={false} />
        </sprite>
      )}
    </group>
  );
};

// ---------------------------------------------------------------------------
// SCENE 7 [1229–1380]: SOFT LANDING, TROPHY & WORLD RECORD
// ---------------------------------------------------------------------------

const GoldenTrophy: React.FC<{ position: [number, number, number]; scale?: number }> = ({
  position,
  scale = 1,
}) => (
  <group position={position} scale={scale}>
    {/* Base pedestal */}
    <OutlinedPart
      position={[0, 0.06, 0]}
      geometry={<boxGeometry args={[0.28, 0.12, 0.28]} />}
      color="#78350f"
      outlineScale={1.08}
    />
    {/* Stem */}
    <mesh position={[0, 0.22, 0]} castShadow>
      <cylinderGeometry args={[0.045, 0.07, 0.22, 12]} />
      <meshStandardMaterial color="#facc15" metalness={0.9} roughness={0.18} depthWrite={true} depthTest={true} />
    </mesh>
    {/* Cup bowl */}
    <OutlinedPart
      position={[0, 0.44, 0]}
      geometry={<cylinderGeometry args={[0.2, 0.11, 0.3, 16]} />}
      color="#facc15"
      metalness={0.9}
      roughness={0.18}
      emissive="#ca8a04"
      emissiveIntensity={0.35}
      outlineScale={1.07}
    />
    {/* Side handles */}
    <mesh position={[-0.21, 0.45, 0]} rotation={[0, 0, Math.PI / 2]}>
      <torusGeometry args={[0.09, 0.022, 8, 14, Math.PI]} />
      <meshStandardMaterial color="#fde047" metalness={0.9} roughness={0.18} depthWrite={true} depthTest={true} />
    </mesh>
    <mesh position={[0.21, 0.45, 0]} rotation={[0, 0, -Math.PI / 2]}>
      <torusGeometry args={[0.09, 0.022, 8, 14, Math.PI]} />
      <meshStandardMaterial color="#fde047" metalness={0.9} roughness={0.18} depthWrite={true} depthTest={true} />
    </mesh>
  </group>
);

const Scene7WorldRecord: React.FC<{ frame: number }> = ({ frame }) => {
  const local = frame - 1229;
  const cableTex = useMemo(() => makeCableTexture(), []);
  const badgeTex = useMemo(
    () => makeTextBadgeTexture('WORLD RECORD', '1,000 FT FREE FALL', '#0f172a', '#facc15', '#ffffff'),
    []
  );

  // Soft landing onto coiled cables at frame 1237 (local = 8)
  const settleSpring = spring({
    frame: Math.max(0, frame - 1237),
    fps: 30,
    config: { damping: 11, stiffness: 120, mass: 1.1 },
  });
  const carY = frame < 1237
    ? clampLerp(frame, [1229, 1237], [3.0, 2.2])
    : interpolate(settleSpring, [0, 1], [2.2, 1.98]);

  const doorOpen = clampLerp(frame, [1252, 1286], [0, 0.85]);
  const bettyWalk = smoothStep(clampLerp(frame, [1262, 1300], [0, 1]));
  const bettyZ = interpolate(bettyWalk, [0, 1], [0.05, 1.58]);
  const badgeSpring = spring({
    frame: Math.max(0, frame - 1272),
    fps: 30,
    config: { damping: 10, stiffness: 190, mass: 0.7 },
  });

  const landShake = shakeOffset(frame, 1237, 16, 0.14);

  const camEye: [number, number, number] = [
    clampLerp(local, [0, 150], [0.55, -0.35]) + landShake[0],
    clampLerp(local, [0, 150], [2.15, 2.55]) + landShake[1],
    clampLerp(local, [0, 150], [9.8, 8.2]),
  ];
  const worldXform = computeWorldTransform(camEye, [0, 1.9, 0.4]);

  const pileLoops = useMemo(
    () =>
      Array.from({ length: 12 }, (_, i) => ({
        x: (seededRandom(i * 15.1 + 4) - 0.5) * 1.1,
        y: 0.12 + i * 0.068,
        z: (seededRandom(i * 21.3 + 6) - 0.5) * 0.75,
        r: 0.75 + seededRandom(i * 33.7) * 0.35,
      })),
    []
  );

  return (
    <group position={worldXform.position} quaternion={worldXform.quaternion}>
      <ambientLight intensity={0.6} color="#e2e8f0" />
      <directionalLight position={[4, 9, 8]} intensity={1.45} color="#fef3c7" castShadow />
      <pointLight position={[0, 2.4, 3.2]} intensity={3.2} color="#facc15" distance={11} />
      <pointLight position={[-3.0, 2.5, 2.0]} intensity={2.0} color="#38bdf8" distance={10} />

      {/* Basement concrete floor */}
      <mesh position={[0, -0.25, 0]} receiveShadow>
        <boxGeometry args={[12, 0.5, 10]} />
        <meshStandardMaterial color="#334155" roughness={0.88} depthWrite={true} depthTest={true} />
      </mesh>
      {/* Front landing step where Betty steps cleanly at y = 0 */}
      <mesh position={[0, 0.02, 1.7]} receiveShadow>
        <boxGeometry args={[2.6, 0.06, 1.3]} />
        <meshStandardMaterial color="#475569" roughness={0.75} depthWrite={true} depthTest={true} />
      </mesh>

      {/* Dark recessed basement shaft wall */}
      <mesh position={[0, 3.8, -1.7]}>
        <boxGeometry args={[6.4, 9.2, 0.4]} />
        <meshStandardMaterial color="#0f172a" roughness={0.88} depthWrite={true} depthTest={true} />
      </mesh>

      {/* Soft coiled steel cable cushion resting cleanly on floor */}
      <group position={[0, 0, -0.2]}>
        {pileLoops.map((lp, idx) => (
          <mesh key={idx} position={[lp.x, lp.y, lp.z]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[lp.r, 0.065, 8, 20]} />
            <meshStandardMaterial map={cableTex} color="#94a3b8" metalness={0.82} roughness={0.35} depthWrite={true} depthTest={true} />
          </mesh>
        ))}
      </group>

      {/* Brass & Steel Elevator Car Resting Softly on Cable Cushion */}
      <group position={[0, carY, -0.2]}>
        {/* Back/side housing */}
        <OutlinedPart
          position={[0, 0, -0.75]}
          geometry={<boxGeometry args={[2.8, 2.7, 0.4]} />}
          color="#374151"
          outlineScale={1.02}
          metalness={0.6}
        />
        <mesh position={[-1.32, 0, 0]}>
          <boxGeometry args={[0.2, 2.7, 1.7]} />
          <meshStandardMaterial color="#374151" metalness={0.6} roughness={0.4} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[1.32, 0, 0]}>
          <boxGeometry args={[0.2, 2.7, 1.7]} />
          <meshStandardMaterial color="#374151" metalness={0.6} roughness={0.4} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[0, 1.32, 0]}>
          <boxGeometry args={[2.85, 0.22, 1.78]} />
          <meshStandardMaterial color="#b45309" metalness={0.8} roughness={0.28} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[0, -1.26, 0]}>
          <boxGeometry args={[2.85, 0.2, 1.78]} />
          <meshStandardMaterial color="#374151" metalness={0.7} roughness={0.38} depthWrite={true} depthTest={true} />
        </mesh>
        {/* Warm golden interior glow */}
        <mesh position={[0, 0, -0.5]}>
          <planeGeometry args={[2.35, 2.3]} />
          <meshBasicMaterial color="#fde68a" depthWrite={true} depthTest={true} />
        </mesh>

        {/* Sliding Steel & Brass Doors */}
        <mesh position={[-0.64 - doorOpen, 0, 0.88]}>
          <boxGeometry args={[1.24, 2.38, 0.1]} />
          <meshStandardMaterial color="#d97706" metalness={0.78} roughness={0.3} depthWrite={true} depthTest={true} />
        </mesh>
        <mesh position={[0.64 + doorOpen, 0, 0.88]}>
          <boxGeometry args={[1.24, 2.38, 0.1]} />
          <meshStandardMaterial color="#d97706" metalness={0.78} roughness={0.3} depthWrite={true} depthTest={true} />
        </mesh>
      </group>

      {/* Betty Lou Stepping Out Holding Golden Trophy */}
      {frame >= 1254 && (
        <group position={[0, 0.05, bettyZ]}>
          <Stickman
            position={[0, 0, 0]}
            rotation={[0, 0, 0]}
            scale={0.96}
            isBetty={true}
            expression="happy"
            pose="celebrate"
            frame={local}
          />
          {/* Trophy raised in her right hand */}
          <GoldenTrophy position={[0.58, 1.76 + Math.abs(Math.sin(local * 0.16)) * 0.06, 0.28]} scale={0.96} />
        </group>
      )}

      {/* Glowing WORLD RECORD Badge Sprite */}
      {frame >= 1272 && (
        <sprite
          position={[0, 3.85, 1.65]}
          scale={[3.35 * badgeSpring, 1.26 * badgeSpring, 1]}
        >
          <spriteMaterial map={badgeTex} transparent depthTest={false} />
        </sprite>
      )}

      {/* Soft landing dust puff + celebratory gold sparkles */}
      <SparkBurst frame={frame} triggerFrame={1237} origin={[0, 0.45, 0.6]} count={36} color="#cbd5e1" speed={0.14} seedOffset={101} />
      <SparkBurst frame={frame} triggerFrame={1272} origin={[0, 2.6, 1.7]} count={48} color="#fde047" speed={0.18} seedOffset={202} />
    </group>
  );
};

// ---------------------------------------------------------------------------
// EXACT WORD-TIMESTAMP CAPTIONS (UPPER-CENTER SAFE ZONE: top 22%)
// ---------------------------------------------------------------------------

interface CaptionChunk {
  text: string;
  start: number;
  end: number;
  accent?: string;
}

const CAPTION_CHUNKS: CaptionChunk[] = [
  { text: 'IN 1945,', start: 0.06, end: 1.14, accent: '#facc15' },
  { text: 'A BOMBER PLANE', start: 1.28, end: 1.98, accent: '#fb923c' },
  { text: 'CRASHED STRAIGHT', start: 2.08, end: 3.04, accent: '#f87171' },
  { text: 'INTO THE EMPIRE', start: 3.10, end: 3.70 },
  { text: 'STATE BUILDING', start: 3.80, end: 4.34 },
  { text: 'AND SEVERED', start: 4.40, end: 4.90, accent: '#fb923c' },
  { text: 'EVERY CABLE', start: 4.98, end: 5.64, accent: '#facc15' },
  { text: 'ON BETTY LOU', start: 5.70, end: 6.26 },
  { text: "OLIVER'S ELEVATOR.", start: 6.38, end: 7.28 },
  { text: 'SHE WAS TRAPPED', start: 7.62, end: 8.12, accent: '#f87171' },
  { text: 'INSIDE, FALLING', start: 8.16, end: 9.02 },
  { text: '75 STORIES', start: 9.14, end: 10.28, accent: '#facc15' },
  { text: 'TOWARD A CONCRETE', start: 10.34, end: 11.04 },
  { text: 'BASEMENT AT', start: 11.10, end: 11.62 },
  { text: 'LETHAL SPEED.', start: 11.80, end: 12.62, accent: '#f87171' },
  { text: 'EVERYONE THINKS', start: 12.96, end: 13.44 },
  { text: 'YOU CAN JUST', start: 13.46, end: 13.84 },
  { text: 'JUMP RIGHT', start: 13.92, end: 14.32, accent: '#facc15' },
  { text: 'BEFORE IT HITS', start: 14.36, end: 14.82 },
  { text: 'THE BOTTOM.', start: 14.86, end: 15.30 },
  { text: 'TRY THAT,', start: 15.54, end: 15.92, accent: '#f87171' },
  { text: "AND YOU'RE STILL", start: 16.06, end: 16.58 },
  { text: 'HITTING THE FLOOR', start: 16.60, end: 17.12 },
  { text: 'AT 60 MILES', start: 17.16, end: 18.20, accent: '#facc15' },
  { text: 'AN HOUR.', start: 18.22, end: 18.62 },
  { text: "BETTY DIDN'T JUMP.", start: 19.00, end: 19.68, accent: '#38bdf8' },
  { text: "SHE COULDN'T", start: 19.88, end: 20.12 },
  { text: 'EVEN STAND.', start: 20.16, end: 20.78 },
  { text: 'WITH BROKEN BONES', start: 21.06, end: 21.82, accent: '#f87171' },
  { text: 'FROM THE INITIAL', start: 21.84, end: 22.36 },
  { text: 'CRASH, ALL SHE', start: 22.42, end: 23.14 },
  { text: 'COULD DO WAS', start: 23.18, end: 23.64 },
  { text: 'BRACE AGAINST', start: 23.70, end: 24.22, accent: '#facc15' },
  { text: 'THE CORNER', start: 24.26, end: 24.70 },
  { text: 'AND WAIT FOR', start: 24.74, end: 25.20 },
  { text: 'IMPACT.', start: 25.26, end: 25.66, accent: '#fb923c' },
  { text: 'YOU SEE,', start: 26.02, end: 26.28 },
  { text: 'SHE HAD TWO', start: 26.40, end: 26.94, accent: '#facc15' },
  { text: 'HIDDEN THINGS', start: 27.02, end: 27.56 },
  { text: 'SAVING HER LIFE.', start: 27.64, end: 28.26, accent: '#4ade80' },
  { text: 'THOUSANDS OF FEET', start: 28.60, end: 29.36, accent: '#facc15' },
  { text: 'OF SNAPPED STEEL', start: 29.40, end: 30.16 },
  { text: 'CABLE HAD PILED', start: 30.24, end: 30.98 },
  { text: 'UP AT THE', start: 31.04, end: 31.36 },
  { text: 'BOTTOM OF', start: 31.42, end: 31.70 },
  { text: 'THE SHAFT,', start: 31.74, end: 32.18 },
  { text: 'ACTING LIKE A', start: 32.48, end: 32.92 },
  { text: 'GIANT METAL', start: 32.98, end: 33.54 },
  { text: 'SPRING.', start: 33.66, end: 34.00, accent: '#facc15' },
  { text: 'PLUS, THE ELEVATOR', start: 34.22, end: 35.16 },
  { text: 'FIT THE SHAFT', start: 35.22, end: 35.84 },
  { text: 'SO TIGHTLY', start: 36.00, end: 36.88, accent: '#22d3ee' },
  { text: 'THAT TRAPPED AIR', start: 36.92, end: 37.58, accent: '#22d3ee' },
  { text: 'UNDERNEATH ACTED', start: 37.62, end: 38.36 },
  { text: 'LIKE A GIANT', start: 38.40, end: 39.02 },
  { text: 'CUSHION,', start: 39.12, end: 39.46, accent: '#22d3ee' },
  { text: 'SLOWING THE CRASH.', start: 39.70, end: 40.54 },
  { text: 'SHE SURVIVED A', start: 40.96, end: 41.90, accent: '#4ade80' },
  { text: '1,000-FOOT', start: 41.96, end: 42.74, accent: '#facc15' },
  { text: 'FREE FALL,', start: 42.82, end: 43.28 },
  { text: 'SETTING A', start: 43.42, end: 43.70 },
  { text: 'GUINNESS WORLD', start: 43.74, end: 44.22, accent: '#facc15' },
  { text: 'RECORD THAT', start: 44.28, end: 44.74 },
  { text: 'STILL STANDS', start: 44.86, end: 45.38 },
  { text: 'TODAY.', start: 45.42, end: 45.72, accent: '#facc15' },
];

const CaptionsOverlay: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  const sec = frame / fps;
  const active = CAPTION_CHUNKS.find((c) => sec >= c.start - 0.04 && sec <= c.end + 0.14);
  if (!active) return null;

  const startFrame = Math.round(active.start * fps);
  const pop = spring({
    frame: Math.max(0, frame - startFrame),
    fps,
    config: { damping: 12, stiffness: 280, mass: 0.6 },
  });
  const scale = interpolate(pop, [0, 1], [0.78, 1]);

  return (
    <div
      style={{
        position: 'absolute',
        top: '22%',
        left: '50%',
        transform: `translate(-50%, -50%) scale(${scale})`,
        maxWidth: '88%',
        textAlign: 'center',
        pointerEvents: 'none',
        zIndex: 20,
      }}
    >
      <span
        style={{
          fontFamily: '"Arial Black", Impact, Helvetica, sans-serif',
          fontSize: 66,
          fontWeight: 900,
          lineHeight: 1.08,
          letterSpacing: 1.5,
          color: active.accent ?? '#ffffff',
          WebkitTextStroke: '11px #000000',
          paintOrder: 'stroke fill',
          textShadow: '0 8px 22px rgba(0,0,0,0.68)',
          display: 'inline-block',
        }}
      >
        {active.text}
      </span>
    </div>
  );
};

// ---------------------------------------------------------------------------
// SFX CUES (HYGIENE CLAMPED, MAX 1 PER FRAME, BALANCED BELOW VOICEOVER)
// ---------------------------------------------------------------------------

interface SfxCue {
  from: number;
  file: string;
  volume: number;
  maxLen: number;
}

const SFX_CUES: SfxCue[] = [
  { from: 43, file: 'sfx/impact.wav', volume: 0.58, maxLen: 45 },
  { from: 138, file: 'sfx/impact.wav', volume: 0.52, maxLen: 45 },
  { from: 229, file: 'sfx/whoosh.wav', volume: 0.45, maxLen: 45 },
  { from: 389, file: 'sfx/pop.wav', volume: 0.48, maxLen: 45 },
  { from: 466, file: 'sfx/stamp.wav', volume: 0.60, maxLen: 45 },
  { from: 570, file: 'sfx/whoosh.wav', volume: 0.38, maxLen: 45 },
  { from: 858, file: 'sfx/whoosh.wav', volume: 0.48, maxLen: 45 },
  { from: 1027, file: 'sfx/whoosh.wav', volume: 0.40, maxLen: 45 },
  { from: 1237, file: 'sfx/impact.wav', volume: 0.52, maxLen: 45 },
  { from: 1272, file: 'sfx/ding.wav', volume: 0.55, maxLen: 45 },
];

// ---------------------------------------------------------------------------
// ROOT SCENE COMPONENT
// ---------------------------------------------------------------------------

export const Scene: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height, fps, durationInFrames } = useVideoConfig();

  // Brief dark vignette pulse on sharp story cuts
  const cutFlash =
    frame >= 227 && frame <= 232
      ? 0.25
      : frame >= 387 && frame <= 392
        ? 0.2
        : frame >= 568 && frame <= 573
          ? 0.22
          : frame >= 779 && frame <= 784
            ? 0.2
            : frame >= 1025 && frame <= 1030
              ? 0.18
              : frame >= 1227 && frame <= 1232
                ? 0.22
                : 0;

  return (
    <div style={{ width, height, position: 'relative', backgroundColor: '#0f172a', overflow: 'hidden' }}>
      {/* Primary Voiceover */}
      <Audio src={staticFile('voiceover.mp3')} volume={1.0} />

      {/* Synchronized SFX Sequences */}
      {SFX_CUES.map((cue, idx) => {
        const remaining = durationInFrames - cue.from;
        if (remaining < 5) return null;
        const len = Math.min(cue.maxLen, remaining);
        return (
          <Sequence key={`${cue.file}-${idx}`} from={cue.from} durationInFrames={len}>
            <Audio src={staticFile(cue.file)} volume={cue.volume} />
          </Sequence>
        );
      })}

      {/* 3D Canvas (Headless Chromium --gl=swangle Safe) */}
      <ThreeCanvas
        width={width}
        height={height}
        shadows
        dpr={1}
        camera={{ position: [0, 0, 10], fov: 44, near: 0.1, far: 180 }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
      >
        <color attach="background" args={['#0f172a']} />
        <fogExp2 attach="fog" args={['#0f172a', 0.022]} />

        {frame < 229 && <Scene1BomberImpact frame={frame} />}
        {frame >= 229 && frame < 389 && <Scene2WidePlunge frame={frame} />}
        {frame >= 389 && frame < 570 && <Scene3ChalkboardMyth frame={frame} />}
        {frame >= 570 && frame < 781 && <Scene4BettyInside frame={frame} />}
        {frame >= 781 && frame < 1027 && <Scene5CableSpring frame={frame} />}
        {frame >= 1027 && frame < 1229 && <Scene6AirCushion frame={frame} />}
        {frame >= 1229 && <Scene7WorldRecord frame={frame} />}
      </ThreeCanvas>

      {/* Subtle studio vignette framing */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          background:
            'radial-gradient(ellipse at center, rgba(15,23,42,0) 56%, rgba(2,6,23,0.58) 100%)',
        }}
      />

      {/* Micro cut-transition pulse */}
      {cutFlash > 0 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: '#020617',
            opacity: cutFlash,
            pointerEvents: 'none',
          }}
        />
      )}

      {/* High-Contrast Upper-Center Dynamic Captions */}
      <CaptionsOverlay frame={frame} fps={fps} />
    </div>
  );
};
