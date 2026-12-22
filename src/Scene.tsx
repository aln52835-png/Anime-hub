import React, { useMemo } from 'react';
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import * as THREE from 'three';
import { ThreeCanvas } from '@remotion/three';

const INK = '#0f1014';

const CLAMP = {
  extrapolateLeft: 'clamp' as const,
  extrapolateRight: 'clamp' as const,
};

type Vec3 = [number, number, number];
type Expression = 'sneaky' | 'greedy' | 'focus' | 'shock' | 'angry' | 'panic';

interface CameraSpec {
  eye: Vec3;
  target: Vec3;
  roll?: number;
}

interface SubtitleBeat {
  start: number;
  end: number;
  lines: { text: string; accent?: boolean }[];
}

const BEATS: SubtitleBeat[] = [
  {
    start: 0,
    end: 74,
    lines: [
      { text: '3:00 AM.' },
      { text: 'ONE SLICE LEFT.', accent: true },
    ],
  },
  {
    start: 75,
    end: 149,
    lines: [
      { text: 'ACT NATURAL...' },
      { text: 'JUST GRAB IT.', accent: true },
    ],
  },
  {
    start: 150,
    end: 224,
    lines: [
      { text: 'UH OH.' },
      { text: 'BUSTED.', accent: true },
    ],
  },
  {
    start: 225,
    end: 299,
    lines: [
      { text: 'RUN FOR', accent: false },
      { text: 'YOUR LIFE!!', accent: true },
    ],
  },
];

// Deterministic camera rig applied as inverse world transform (no useFrame / useThree needed)
const computeCameraTransform = (eye: Vec3, target: Vec3) => {
  const e = new THREE.Vector3(eye[0], eye[1], eye[2]);
  const t = new THREE.Vector3(target[0], target[1], target[2]);
  const up = new THREE.Vector3(0, 1, 0);
  const camMat = new THREE.Matrix4().lookAt(e, t, up);
  camMat.setPosition(e);
  const viewMat = camMat.clone().invert();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  viewMat.decompose(pos, quat, scl);
  return {
    position: [pos.x, pos.y, pos.z] as Vec3,
    quaternion: [quat.x, quat.y, quat.z, quat.w] as [number, number, number, number],
  };
};

// Reusable uniform thick-outline 3D primitives (inverted BackSide black ink shell)
const OutlinedBox: React.FC<{
  size: Vec3;
  position?: Vec3;
  rotation?: Vec3;
  color: string;
  outline?: number;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}> = ({
  size,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  color,
  outline = 0.032,
  roughness = 0.72,
  metalness = 0.05,
  emissive = '#000000',
  emissiveIntensity = 0,
  castShadow = true,
  receiveShadow = true,
}) => (
  <group position={position} rotation={rotation}>
    <mesh castShadow={castShadow} receiveShadow={receiveShadow}>
      <boxGeometry args={size} />
      <meshStandardMaterial
        color={color}
        roughness={roughness}
        metalness={metalness}
        emissive={emissive}
        emissiveIntensity={emissiveIntensity}
      />
    </mesh>
    {outline > 0 && (
      <mesh>
        <boxGeometry
          args={[
            size[0] + outline * 2,
            size[1] + outline * 2,
            size[2] + outline * 2,
          ]}
        />
        <meshBasicMaterial color={INK} side={THREE.BackSide} />
      </mesh>
    )}
  </group>
);

const OutlinedSphere: React.FC<{
  radius: number;
  position?: Vec3;
  scale?: Vec3;
  color: string;
  outline?: number;
  roughness?: number;
  emissive?: string;
  emissiveIntensity?: number;
  segments?: number;
  castShadow?: boolean;
}> = ({
  radius,
  position = [0, 0, 0],
  scale = [1, 1, 1],
  color,
  outline = 0.036,
  roughness = 0.62,
  emissive = '#000000',
  emissiveIntensity = 0,
  segments = 24,
  castShadow = true,
}) => (
  <group position={position} scale={scale}>
    <mesh castShadow={castShadow} receiveShadow>
      <sphereGeometry args={[radius, segments, segments]} />
      <meshStandardMaterial
        color={color}
        roughness={roughness}
        emissive={emissive}
        emissiveIntensity={emissiveIntensity}
      />
    </mesh>
    {outline > 0 && (
      <mesh>
        <sphereGeometry args={[radius + outline, segments, segments]} />
        <meshBasicMaterial color={INK} side={THREE.BackSide} />
      </mesh>
    )}
  </group>
);

const OutlinedCapsule: React.FC<{
  radius: number;
  length: number;
  position?: Vec3;
  rotation?: Vec3;
  color: string;
  outline?: number;
  roughness?: number;
  castShadow?: boolean;
}> = ({
  radius,
  length,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  color,
  outline = 0.032,
  roughness = 0.62,
  castShadow = true,
}) => (
  <group position={position} rotation={rotation}>
    <mesh castShadow={castShadow} receiveShadow>
      <capsuleGeometry args={[radius, length, 8, 20]} />
      <meshStandardMaterial color={color} roughness={roughness} />
    </mesh>
    {outline > 0 && (
      <mesh>
        <capsuleGeometry args={[radius + outline, length, 8, 20]} />
        <meshBasicMaterial color={INK} side={THREE.BackSide} />
      </mesh>
    )}
  </group>
);

const OutlinedCylinder: React.FC<{
  topRadius: number;
  bottomRadius: number;
  height: number;
  position?: Vec3;
  rotation?: Vec3;
  color: string;
  outline?: number;
  roughness?: number;
  metalness?: number;
  segments?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}> = ({
  topRadius,
  bottomRadius,
  height,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  color,
  outline = 0.028,
  roughness = 0.68,
  metalness = 0.05,
  segments = 20,
  castShadow = true,
  receiveShadow = true,
}) => (
  <group position={position} rotation={rotation}>
    <mesh castShadow={castShadow} receiveShadow>
      <cylinderGeometry args={[topRadius, bottomRadius, height, segments]} />
      <meshStandardMaterial
        color={color}
        roughness={roughness}
        metalness={metalness}
      />
    </mesh>
    {outline > 0 && (
      <mesh>
        <cylinderGeometry
          args={[
            topRadius + outline,
            bottomRadius + outline,
            height + outline * 1.8,
            segments,
          ]}
        />
        <meshBasicMaterial color={INK} side={THREE.BackSide} />
      </mesh>
    )}
  </group>
);

// Legendary golden last pizza slice
const PizzaSlice: React.FC<{
  position?: Vec3;
  rotation?: Vec3;
  scale?: number;
  showSparkles?: boolean;
  frame: number;
}> = ({ position = [0, 0, 0], rotation = [0, 0, 0], scale = 1, showSparkles = false, frame }) => {
  const sparkleCount = 4;
  return (
    <group position={position} rotation={rotation} scale={[scale, scale, scale]}>
      {/* Crispy crust rim */}
      <OutlinedCylinder
        topRadius={0.055}
        bottomRadius={0.055}
        height={0.34}
        position={[0, 0.045, -0.22]}
        rotation={[0, 0, Math.PI / 2]}
        color="#d98a36"
        outline={0.022}
        roughness={0.8}
      />
      {/* Cheesy triangular slice wedge */}
      <mesh position={[0, 0.032, 0.03]} rotation={[Math.PI / 2, 0, 0]} castShadow>
        <coneGeometry args={[0.21, 0.49, 3]} />
        <meshStandardMaterial
          color="#ffd147"
          roughness={0.55}
          emissive="#ffae00"
          emissiveIntensity={0.22}
        />
      </mesh>
      <mesh position={[0, 0.032, 0.03]} rotation={[Math.PI / 2, 0, 0]}>
        <coneGeometry args={[0.232, 0.53, 3]} />
        <meshBasicMaterial color={INK} side={THREE.BackSide} />
      </mesh>
      {/* Pepperoni discs */}
      {[
        [-0.04, 0.068, -0.06, 0.045],
        [0.05, 0.068, -0.02, 0.042],
        [0.0, 0.068, 0.1, 0.038],
      ].map(([x, y, z, r], i) => (
        <mesh key={i} position={[x, y, z]}>
          <cylinderGeometry args={[r, r, 0.018, 12]} />
          <meshStandardMaterial color="#e03131" roughness={0.5} />
        </mesh>
      ))}
      {/* Orbiting golden cartoon sparkles */}
      {showSparkles &&
        Array.from({ length: sparkleCount }).map((_, i) => {
          const ang = frame * 0.08 + (i * Math.PI * 2) / sparkleCount;
          const sx = Math.cos(ang) * 0.34;
          const sz = Math.sin(ang) * 0.32;
          const sy = 0.24 + Math.sin(frame * 0.14 + i * 1.7) * 0.08;
          const sc = 0.65 + 0.35 * Math.sin(frame * 0.22 + i * 2.1);
          return (
            <group key={i} position={[sx, sy, sz]} scale={[sc, sc, sc]}>
              <mesh>
                <octahedronGeometry args={[0.048, 0]} />
                <meshBasicMaterial color="#fff3a1" />
              </mesh>
              <mesh scale={[1.35, 1.35, 1.35]}>
                <octahedronGeometry args={[0.048, 0]} />
                <meshBasicMaterial color={INK} side={THREE.BackSide} />
              </mesh>
            </group>
          );
        })}
    </group>
  );
};

// Expressive Cartoon Face Rig (3D crisp geometry placed on front surface of head)
const CartoonFace: React.FC<{
  expression: Expression;
  blink: boolean;
  eyeShiftX?: number;
  eyeShiftY?: number;
  mouthOpen?: number;
}> = ({ expression, blink, eyeShiftX = 0, eyeShiftY = 0, mouthOpen = 1 }) => {
  const showWideSclera = expression === 'shock' || expression === 'panic';
  const leftBrowRot =
    expression === 'angry'
      ? -0.45
      : expression === 'sneaky'
      ? -0.2
      : expression === 'focus'
      ? -0.28
      : expression === 'shock' || expression === 'panic'
      ? 0.38
      : 0.1;
  const rightBrowRot = -leftBrowRot;

  const browY =
    expression === 'shock' || expression === 'panic'
      ? 0.175
      : expression === 'angry'
      ? 0.105
      : 0.135;

  const eyeScaleY = blink ? 0.14 : showWideSclera ? 1.15 : 1.0;

  return (
    <group position={[0, 0.02, 0.385]}>
      {/* Rosy Rix-Clips style cheek blushes */}
      <mesh position={[-0.2, -0.075, -0.015]} rotation={[0, -0.32, 0]}>
        <circleGeometry args={[0.055, 16]} />
        <meshBasicMaterial color="#ff9aa2" transparent opacity={0.62} />
      </mesh>
      <mesh position={[0.2, -0.075, -0.015]} rotation={[0, 0.32, 0]}>
        <circleGeometry args={[0.055, 16]} />
        <meshBasicMaterial color="#ff9aa2" transparent opacity={0.62} />
      </mesh>

      {/* Eyes */}
      {[-0.125, 0.125].map((ex, idx) => (
        <group
          key={idx}
          position={[ex, 0.035, 0.012]}
          scale={[1, eyeScaleY, 1]}
        >
          {showWideSclera ? (
            <>
              <mesh position={[0, 0, -0.008]}>
                <sphereGeometry args={[0.082, 16, 16]} />
                <meshBasicMaterial color="#ffffff" />
              </mesh>
              <mesh position={[0, 0, -0.01]}>
                <sphereGeometry args={[0.098, 16, 16]} />
                <meshBasicMaterial color={INK} side={THREE.BackSide} />
              </mesh>
              <mesh position={[eyeShiftX * 0.03, eyeShiftY * 0.03, 0.066]}>
                <sphereGeometry args={[0.028, 12, 12]} />
                <meshBasicMaterial color={INK} />
              </mesh>
            </>
          ) : (
            <>
              <mesh
                position={[eyeShiftX * 0.035, eyeShiftY * 0.02, 0]}
                scale={[0.85, 1.28, 0.6]}
              >
                <sphereGeometry args={[0.048, 14, 14]} />
                <meshBasicMaterial color={INK} />
              </mesh>
              {/* Glossy white glint dot */}
              {!blink && (
                <mesh
                  position={[
                    eyeShiftX * 0.035 + 0.014,
                    eyeShiftY * 0.02 + 0.025,
                    0.028,
                  ]}
                >
                  <sphereGeometry args={[0.015, 10, 10]} />
                  <meshBasicMaterial color="#ffffff" />
                </mesh>
              )}
            </>
          )}
        </group>
      ))}

      {/* Thick black eyebrows */}
      <mesh
        position={[-0.135, browY, 0.015]}
        rotation={[0, 0, leftBrowRot + Math.PI / 2]}
      >
        <capsuleGeometry args={[0.022, 0.105, 6, 10]} />
        <meshBasicMaterial color={INK} />
      </mesh>
      <mesh
        position={[0.135, browY, 0.015]}
        rotation={[0, 0, rightBrowRot + Math.PI / 2]}
      >
        <capsuleGeometry args={[0.022, 0.105, 6, 10]} />
        <meshBasicMaterial color={INK} />
      </mesh>

      {/* Expressive Mouth */}
      {expression === 'sneaky' && (
        <mesh position={[0.03, -0.105, 0.016]} rotation={[0, 0, 0.12]}>
          <torusGeometry args={[0.075, 0.019, 8, 16, Math.PI]} />
          <meshBasicMaterial color={INK} />
        </mesh>
      )}
      {expression === 'greedy' && (
        <group position={[0, -0.115, 0.016]} scale={[1, 0.72 + mouthOpen * 0.35, 1]}>
          <mesh scale={[1.25, 0.85, 0.45]}>
            <sphereGeometry args={[0.068, 14, 14]} />
            <meshBasicMaterial color={INK} />
          </mesh>
          <mesh position={[0, -0.024, 0.024]} scale={[0.9, 0.52, 0.3]}>
            <sphereGeometry args={[0.048, 10, 10]} />
            <meshBasicMaterial color="#ff6b81" />
          </mesh>
        </group>
      )}
      {expression === 'focus' && (
        <mesh position={[0, -0.105, 0.02]} rotation={[0, 0, Math.PI / 2]}>
          <capsuleGeometry args={[0.018, 0.085, 6, 10]} />
          <meshBasicMaterial color={INK} />
        </mesh>
      )}
      {expression === 'shock' && (
        <group position={[0, -0.125, 0.012]} scale={[0.9, 1.25 * mouthOpen, 0.4]}>
          <mesh>
            <sphereGeometry args={[0.085, 16, 16]} />
            <meshBasicMaterial color={INK} />
          </mesh>
          <mesh position={[0, -0.028, 0.04]} scale={[0.75, 0.45, 0.3]}>
            <sphereGeometry args={[0.055, 12, 12]} />
            <meshBasicMaterial color="#ff6b81" />
          </mesh>
        </group>
      )}
      {expression === 'panic' && (
        <group position={[0, -0.125, 0.014]} scale={[1.18, 1.38 * mouthOpen, 0.4]}>
          <mesh>
            <sphereGeometry args={[0.09, 16, 16]} />
            <meshBasicMaterial color={INK} />
          </mesh>
          {/* Upper white teeth bar */}
          <mesh position={[0, 0.044, 0.055]}>
            <boxGeometry args={[0.11, 0.026, 0.02]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
          <mesh position={[0, -0.036, 0.04]} scale={[0.78, 0.42, 0.3]}>
            <sphereGeometry args={[0.058, 12, 12]} />
            <meshBasicMaterial color="#ff6b81" />
          </mesh>
        </group>
      )}
      {expression === 'angry' && (
        <group position={[0, -0.118, 0.015]}>
          <mesh scale={[1.45, 0.68, 0.4]}>
            <boxGeometry args={[0.12, 0.1, 0.08]} />
            <meshBasicMaterial color={INK} />
          </mesh>
          <mesh position={[0, 0.018, 0.022]}>
            <boxGeometry args={[0.145, 0.028, 0.02]} />
            <meshBasicMaterial color="#ffffff" />
          </mesh>
        </group>
      )}
    </group>
  );
};

// Stylized Pill-Bodied Stickman Character with Thick Black Outlines
interface StickmanProps {
  position: Vec3;
  rotationY?: number;
  bodyLeanX?: number;
  bodyLeanZ?: number;
  headRotY?: number;
  headRotX?: number;
  headRotZ?: number;
  hipBob?: number;
  bodyColor: string;
  headColor?: string;
  shoeColor: string;
  armLRot: Vec3;
  armRRot: Vec3;
  legLRot: Vec3;
  legRRot: Vec3;
  expression: Expression;
  blink?: boolean;
  eyeShiftX?: number;
  eyeShiftY?: number;
  mouthOpen?: number;
  scale?: number;
  showChefHat?: boolean;
  showScarf?: boolean;
  showSweat?: boolean;
  sweatProgress?: number;
  showPan?: boolean;
  showHeldPizza?: boolean;
  frame: number;
}

const PillStickman: React.FC<StickmanProps> = ({
  position,
  rotationY = 0,
  bodyLeanX = 0,
  bodyLeanZ = 0,
  headRotY = 0,
  headRotX = 0,
  headRotZ = 0,
  hipBob = 0,
  bodyColor,
  headColor = '#ffffff',
  shoeColor,
  armLRot,
  armRRot,
  legLRot,
  legRRot,
  expression,
  blink = false,
  eyeShiftX = 0,
  eyeShiftY = 0,
  mouthOpen = 1,
  scale = 1,
  showChefHat = false,
  showScarf = false,
  showSweat = false,
  sweatProgress = 0,
  showPan = false,
  showHeldPizza = false,
  frame,
}) => {
  return (
    <group
      position={position}
      rotation={[0, rotationY, 0]}
      scale={[scale, scale, scale]}
    >
      {/* Subtle contact shadow disc on floor */}
      <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.42, 24]} />
        <meshBasicMaterial color="#0b0d14" transparent opacity={0.28} />
      </mesh>

      {/* Left Leg */}
      <group position={[-0.14, 0.56 + hipBob, 0]} rotation={legLRot}>
        <OutlinedCapsule
          radius={0.074}
          length={0.34}
          position={[0, -0.22, 0]}
          color="#242731"
          outline={0.026}
        />
        <OutlinedSphere
          radius={0.11}
          scale={[1.05, 0.65, 1.45]}
          position={[0, -0.46, 0.06]}
          color={shoeColor}
          outline={0.026}
        />
      </group>

      {/* Right Leg */}
      <group position={[0.14, 0.56 + hipBob, 0]} rotation={legRRot}>
        <OutlinedCapsule
          radius={0.074}
          length={0.34}
          position={[0, -0.22, 0]}
          color="#242731"
          outline={0.026}
        />
        <OutlinedSphere
          radius={0.11}
          scale={[1.05, 0.65, 1.45]}
          position={[0, -0.46, 0.06]}
          color={shoeColor}
          outline={0.026}
        />
      </group>

      {/* Upper Body Group */}
      <group
        position={[0, 0.6 + hipBob, 0]}
        rotation={[bodyLeanX, 0, bodyLeanZ]}
      >
        {/* Stylized Pill Torso */}
        <OutlinedCapsule
          radius={0.275}
          length={0.34}
          position={[0, 0.34, 0]}
          color={bodyColor}
          outline={0.036}
          roughness={0.58}
        />

        {/* Hero tiny red bandana / scarf collar accent */}
        {showScarf && (
          <group position={[0, 0.62, 0]}>
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.2, 0.055, 10, 22]} />
              <meshStandardMaterial color="#ef4444" roughness={0.65} />
            </mesh>
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.2, 0.074, 10, 22]} />
              <meshBasicMaterial color={INK} side={THREE.BackSide} />
            </mesh>
            <OutlinedBox
              size={[0.1, 0.22, 0.05]}
              position={[0.08, -0.09, 0.2]}
              rotation={[0.25, 0, -0.35]}
              color="#ef4444"
              outline={0.02}
            />
          </group>
        )}

        {/* Roommate apron pocket strap detail */}
        {showChefHat && (
          <OutlinedBox
            size={[0.38, 0.34, 0.06]}
            position={[0, 0.26, 0.255]}
            color="#f8fafc"
            outline={0.02}
          />
        )}

        {/* Left Arm */}
        <group position={[-0.29, 0.52, 0]} rotation={armLRot}>
          <OutlinedCapsule
            radius={0.068}
            length={0.32}
            position={[0, -0.2, 0]}
            color={bodyColor}
            outline={0.025}
          />
          <OutlinedSphere
            radius={0.1}
            position={[0, -0.44, 0]}
            color="#ffffff"
            outline={0.026}
          />
        </group>

        {/* Right Arm */}
        <group position={[0.29, 0.52, 0]} rotation={armRRot}>
          <OutlinedCapsule
            radius={0.068}
            length={0.32}
            position={[0, -0.2, 0]}
            color={bodyColor}
            outline={0.025}
          />
          <OutlinedSphere
            radius={0.1}
            position={[0, -0.44, 0]}
            color="#ffffff"
            outline={0.026}
          />

          {/* Giant Cast-Iron Frying Pan prop */}
          {showPan && (
            <group position={[0, -0.48, 0.06]} rotation={[-Math.PI / 2, 0.35, 0]}>
              <OutlinedCylinder
                topRadius={0.038}
                bottomRadius={0.044}
                height={0.42}
                position={[0, 0.2, 0]}
                color="#2c303a"
                outline={0.02}
              />
              <OutlinedCylinder
                topRadius={0.28}
                bottomRadius={0.25}
                height={0.08}
                position={[0, 0.62, 0]}
                rotation={[Math.PI / 2, 0, 0]}
                color="#272b34"
                outline={0.026}
                metalness={0.35}
                roughness={0.45}
              />
            </group>
          )}

          {/* Hero holding the stolen last pizza slice overhead! */}
          {showHeldPizza && (
            <group position={[0.0, -0.52, 0.14]} rotation={[1.3, 0, 0.25]}>
              <PizzaSlice scale={1.15} showSparkles frame={frame} />
            </group>
          )}
        </group>

        {/* Expressive Oversized Head */}
        <group
          position={[0, 0.98, 0]}
          rotation={[headRotX, headRotY, headRotZ]}
        >
          <OutlinedSphere
            radius={0.42}
            color={headColor}
            outline={0.04}
            roughness={0.52}
            segments={28}
          />

          <CartoonFace
            expression={expression}
            blink={blink}
            eyeShiftX={eyeShiftX}
            eyeShiftY={eyeShiftY}
            mouthOpen={mouthOpen}
          />

          {/* Tall Fluffy Chef Hat for Roommate */}
          {showChefHat && (
            <group position={[0, 0.36, -0.02]} rotation={[-0.08, 0, 0]}>
              <OutlinedCylinder
                topRadius={0.32}
                bottomRadius={0.3}
                height={0.22}
                position={[0, 0.08, 0]}
                color="#ffffff"
                outline={0.03}
              />
              <OutlinedSphere
                radius={0.24}
                position={[-0.14, 0.26, 0]}
                color="#ffffff"
                outline={0.028}
              />
              <OutlinedSphere
                radius={0.24}
                position={[0.14, 0.26, 0]}
                color="#ffffff"
                outline={0.028}
              />
              <OutlinedSphere
                radius={0.27}
                position={[0, 0.32, 0]}
                color="#ffffff"
                outline={0.028}
              />
            </group>
          )}

          {/* Sliding Cartoon Sweat Drop */}
          {showSweat && (
            <group
              position={[0.42, 0.16 - sweatProgress * 0.22, 0.16]}
              rotation={[0, 0, -0.25]}
              scale={[
                interpolate(sweatProgress, [0, 0.15, 0.85, 1], [0.1, 1.15, 1, 0.1], CLAMP),
                interpolate(sweatProgress, [0, 0.15, 0.85, 1], [0.1, 1.35, 1.15, 0.1], CLAMP),
                1,
              ]}
            >
              <mesh>
                <sphereGeometry args={[0.068, 12, 12]} />
                <meshBasicMaterial color="#4fc3f7" />
              </mesh>
              <mesh position={[0, 0.062, 0]}>
                <coneGeometry args={[0.055, 0.11, 12]} />
                <meshBasicMaterial color="#4fc3f7" />
              </mesh>
              <mesh scale={[1.28, 1.28, 1.28]}>
                <sphereGeometry args={[0.068, 12, 12]} />
                <meshBasicMaterial color={INK} side={THREE.BackSide} />
              </mesh>
            </group>
          )}
        </group>
      </group>
    </group>
  );
};

// Cartoon Comic Popups: Exclamation Mark (!) & Anger Vein (💢)
const ExclamationPopup: React.FC<{ position: Vec3; scale: number }> = ({
  position,
  scale,
}) => (
  <group position={position} scale={[scale, scale, scale]}>
    <OutlinedBox
      size={[0.14, 0.38, 0.1]}
      position={[0, 0.26, 0]}
      color="#ff3b5c"
      outline={0.032}
      emissive="#ff2a55"
      emissiveIntensity={0.4}
    />
    <OutlinedSphere
      radius={0.075}
      position={[0, -0.06, 0]}
      color="#ff3b5c"
      outline={0.03}
      emissive="#ff2a55"
      emissiveIntensity={0.4}
    />
  </group>
);

const AngerVeinPopup: React.FC<{ position: Vec3; scale: number }> = ({
  position,
  scale,
}) => (
  <group position={position} scale={[scale, scale, scale]}>
    {[0, Math.PI / 2, Math.PI, (Math.PI * 3) / 2].map((a, i) => (
      <mesh
        key={i}
        position={[Math.cos(a + Math.PI / 4) * 0.11, Math.sin(a + Math.PI / 4) * 0.11, 0]}
        rotation={[0, 0, a + Math.PI / 4 + Math.PI]}
      >
        <torusGeometry args={[0.068, 0.024, 8, 14, Math.PI * 0.85]} />
        <meshBasicMaterial color="#ff2a55" />
      </mesh>
    ))}
  </group>
);

// Soft-lit 3D Cozy Kitchen Environment (Rix Clips vibe)
const CozyKitchenRoom: React.FC<{ frame: number; lampBoost: number }> = ({
  frame,
  lampBoost,
}) => {
  // Alternating checkered floor tiles (10×8 grid, crisp 3D blocks, zero external textures)
  const tiles = useMemo(() => {
    const arr: { x: number; z: number; light: boolean }[] = [];
    for (let ix = -5; ix < 5; ix++) {
      for (let iz = -4; iz < 4; iz++) {
        arr.push({ x: ix + 0.5, z: iz + 0.5, light: (ix + iz) % 2 === 0 });
      }
    }
    return arr;
  }, []);

  // Deterministic floating warm dust motes catching light beams
  const motes = useMemo(() => {
    return Array.from({ length: 18 }).map((_, i) => ({
      x: ((i * 73) % 100) / 20 - 2.5,
      y: 0.7 + ((i * 41) % 100) / 40,
      z: ((i * 29) % 100) / 35 - 1.5,
      phase: i * 0.9,
      r: 0.02 + (i % 3) * 0.008,
    }));
  }, []);

  return (
    <group>
      {/* Checkered soft cream & sage kitchen floor */}
      {tiles.map((tile, idx) => (
        <mesh
          key={idx}
          position={[tile.x, -0.05, tile.z]}
          receiveShadow
        >
          <boxGeometry args={[0.996, 0.1, 0.996]} />
          <meshStandardMaterial
            color={tile.light ? '#f2e8d9' : '#b7c6bc'}
            roughness={0.85}
          />
        </mesh>
      ))}

      {/* Back Wall + Wainscoting */}
      <mesh position={[0, 2.8, -3.15]} receiveShadow>
        <boxGeometry args={[11, 5.8, 0.25]} />
        <meshStandardMaterial color="#f5e6cf" roughness={0.92} />
      </mesh>
      <mesh position={[0, 0.65, -3.0]} receiveShadow>
        <boxGeometry args={[11, 1.3, 0.12]} />
        <meshStandardMaterial color="#8fa89b" roughness={0.88} />
      </mesh>
      {/* Chair rail & baseboard trim */}
      <OutlinedBox
        size={[10.8, 0.08, 0.16]}
        position={[0, 1.32, -2.96]}
        color="#e6d2b5"
        outline={0.015}
      />
      <OutlinedBox
        size={[10.8, 0.14, 0.14]}
        position={[0, 0.07, -2.98]}
        color="#e6d2b5"
        outline={0.015}
      />

      {/* Side Walls */}
      <mesh position={[-4.5, 2.8, 0]} receiveShadow>
        <boxGeometry args={[0.25, 5.8, 8]} />
        <meshStandardMaterial color="#ead8be" roughness={0.92} />
      </mesh>
      <mesh position={[4.5, 2.8, 0]} receiveShadow>
        <boxGeometry args={[0.25, 5.8, 8]} />
        <meshStandardMaterial color="#ead8be" roughness={0.92} />
      </mesh>

      {/* Cozy Night Window on back-left wall */}
      <group position={[-1.95, 2.45, -2.98]}>
        <OutlinedBox size={[1.55, 1.72, 0.14]} color="#d8a878" outline={0.025} />
        <mesh position={[0, 0, 0.08]}>
          <planeGeometry args={[1.32, 1.48]} />
          <meshBasicMaterial color="#3c5e9c" />
        </mesh>
        {/* Glowing moon */}
        <mesh position={[-0.28, 0.36, 0.09]}>
          <circleGeometry args={[0.2, 20]} />
          <meshBasicMaterial color="#fff8d6" />
        </mesh>
        {/* Window muntin cross bars */}
        <OutlinedBox size={[1.38, 0.07, 0.1]} position={[0, 0, 0.11]} color="#f5e6cf" outline={0.014} />
        <OutlinedBox size={[0.07, 1.54, 0.1]} position={[0, 0, 0.11]} color="#f5e6cf" outline={0.014} />
        {/* Soft translucent moonlight shaft */}
        <mesh position={[0.45, -1.05, 1.25]} rotation={[0.55, 0.35, -0.2]}>
          <coneGeometry args={[1.15, 3.2, 16, 1, true]} />
          <meshBasicMaterial
            color="#a7c8ff"
            transparent
            opacity={0.06}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* Framed minimalist cozy art on back-right wall */}
      <group position={[1.95, 2.55, -2.98]}>
        <OutlinedBox size={[1.18, 1.38, 0.09]} color="#c9935f" outline={0.022} />
        <mesh position={[0, 0, 0.052]}>
          <planeGeometry args={[0.98, 1.18]} />
          <meshStandardMaterial color="#fff5e6" roughness={0.9} />
        </mesh>
        <mesh position={[0, 0.08, 0.06]}>
          <circleGeometry args={[0.26, 20]} />
          <meshBasicMaterial color="#ff9f68" />
        </mesh>
        <mesh position={[0, -0.26, 0.062]}>
          <planeGeometry args={[0.78, 0.34]} />
          <meshBasicMaterial color="#6d9283" />
        </mesh>
      </group>

      {/* Kitchen Counter Silhouette behind table (adds layered depth) */}
      <group position={[1.35, 0, -2.35]}>
        <OutlinedBox size={[2.9, 0.96, 0.92]} position={[0, 0.48, 0]} color="#789186" outline={0.025} />
        <OutlinedBox size={[3.04, 0.1, 1.02]} position={[0, 0.98, 0]} color="#f6efe2" outline={0.022} />
        {/* Tiny toaster */}
        <OutlinedBox size={[0.38, 0.24, 0.24]} position={[0.6, 1.14, 0.05]} color="#ef4444" outline={0.018} />
      </group>

      {/* Potted Cozy Plant in back-left corner */}
      <group position={[-2.9, 0, -2.1]}>
        <OutlinedCylinder topRadius={0.28} bottomRadius={0.2} height={0.48} position={[0, 0.24, 0]} color="#c9724e" outline={0.022} />
        {[
          [-0.14, 0.68, 0.05, 0.3],
          [0.14, 0.72, -0.05, -0.28],
          [0, 0.85, 0.06, 0.08],
          [-0.08, 0.95, -0.1, -0.12],
        ].map(([lx, ly, lz, rz], idx) => (
          <OutlinedSphere
            key={idx}
            radius={0.18}
            scale={[0.8, 1.45, 0.65]}
            position={[lx, ly, lz]}
            color={idx % 2 === 0 ? '#4e9f63' : '#65b877'}
            outline={0.02}
          />
        ))}
      </group>

      {/* Hanging Golden Pendant Lamp directly over the dining table */}
      <group position={[0, 3.05, 0]}>
        <mesh position={[0, 1.1, 0]}>
          <cylinderGeometry args={[0.025, 0.025, 2.2, 10]} />
          <meshBasicMaterial color={INK} />
        </mesh>
        <OutlinedCylinder
          topRadius={0.14}
          bottomRadius={0.58}
          height={0.34}
          color="#f4b942"
          outline={0.025}
        />
        <mesh position={[0, -0.15, 0]}>
          <sphereGeometry args={[0.14, 16, 16]} />
          <meshBasicMaterial color="#fff8c4" />
        </mesh>
        {/* Warm light cone pool */}
        <mesh position={[0, -1.25, 0]}>
          <coneGeometry args={[1.45, 2.2, 20, 1, true]} />
          <meshBasicMaterial
            color="#ffe599"
            transparent
            opacity={0.075 * lampBoost}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      </group>

      {/* Center Dining Table + Runner + Ceramic Plate */}
      <group position={[0, 0, 0]}>
        <OutlinedBox
          size={[2.0, 0.1, 1.24]}
          position={[0, 0.86, 0]}
          color="#c98e57"
          outline={0.026}
          roughness={0.76}
        />
        {/* Red-striped table runner */}
        <mesh position={[0, 0.914, 0]}>
          <boxGeometry args={[0.62, 0.012, 1.26]} />
          <meshStandardMaterial color="#e64949" roughness={0.85} />
        </mesh>
        {/* 4 chunky legs */}
        {[
          [-0.82, 0.42, -0.45],
          [0.82, 0.42, -0.45],
          [-0.82, 0.42, 0.45],
          [0.82, 0.42, 0.45],
        ].map(([lx, ly, lz], i) => (
          <OutlinedCylinder
            key={i}
            topRadius={0.07}
            bottomRadius={0.055}
            height={0.84}
            position={[lx, ly, lz]}
            color="#a36d3e"
            outline={0.022}
          />
        ))}
        {/* Ceramic Plate */}
        <OutlinedCylinder
          topRadius={0.44}
          bottomRadius={0.33}
          height={0.045}
          position={[0, 0.94, 0]}
          color="#f8fafc"
          outline={0.022}
          roughness={0.35}
        />
      </group>

      {/* Soft Floating Dust Motes */}
      {motes.map((m, i) => (
        <mesh
          key={i}
          position={[
            m.x + Math.sin(frame * 0.025 + m.phase) * 0.16,
            m.y + Math.cos(frame * 0.02 + m.phase * 1.3) * 0.12,
            m.z,
          ]}
        >
          <sphereGeometry args={[m.r, 8, 8]} />
          <meshBasicMaterial color="#fff6c7" transparent opacity={0.48} />
        </mesh>
      ))}
    </group>
  );
};

// Running dust puffs behind frantic feet (Beat 4)
const DustPuff: React.FC<{ position: Vec3; scale: number; opacity: number }> = ({
  position,
  scale,
  opacity,
}) => (
  <group position={position} scale={[scale, scale, scale]}>
    <mesh>
      <sphereGeometry args={[0.16, 12, 12]} />
      <meshBasicMaterial color="#ffffff" transparent opacity={opacity} />
    </mesh>
    <mesh scale={[1.18, 1.18, 1.18]}>
      <sphereGeometry args={[0.16, 12, 12]} />
      <meshBasicMaterial
        color={INK}
        side={THREE.BackSide}
        transparent
        opacity={opacity * 0.85}
      />
    </mesh>
  </group>
);

export const Scene: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();

  // Active Story Beat & Subtitle Pop-in
  const activeBeat =
    BEATS.find((b) => frame >= b.start && frame <= b.end) ?? BEATS[BEATS.length - 1];
  const beatFrame = frame - activeBeat.start;
  const subPop = spring({
    frame: beatFrame,
    fps,
    config: { damping: 12, stiffness: 260, mass: 0.7 },
  });

  // Blink windows (deterministic)
  const heroBlink = (frame >= 44 && frame <= 48) || (frame >= 118 && frame <= 122);
  const mateBlink = frame >= 205 && frame <= 209;

  // Dynamic Overhead Light Boost on "BUSTED!"
  const lampBoost =
    frame < 150
      ? 1.0
      : interpolate(frame, [150, 156, 224], [2.4, 1.85, 1.45], CLAMP);

  // =========================================================================
  // 4-BEAT MULTI-ANGLE CAMERA CUTS
  // =========================================================================
  const camSpec = ((): CameraSpec => {
    // Beat 1 (0–74): Soft cozy wide establishing shot pushing in on Hero & Pizza
    if (frame < 75) {
      const p = interpolate(frame, [0, 74], [0, 1], CLAMP);
      return {
        eye: [
          interpolate(p, [0, 1], [0.22, -0.05]),
          interpolate(p, [0, 1], [2.28, 1.98]),
          interpolate(p, [0, 1], [7.35, 6.15]),
        ],
        target: [-0.22, 1.08, 0],
        roll: 0,
      };
    }

    // Beat 2 (75–149): Tight suspense close-up over the golden pizza slice!
    if (frame < 150) {
      const p = interpolate(frame, [75, 149], [0, 1], CLAMP);
      return {
        eye: [
          interpolate(p, [0, 1], [0.95, 0.78]),
          interpolate(p, [0, 1], [1.66, 1.54]),
          interpolate(p, [0, 1], [2.85, 2.38]),
        ],
        target: [-0.45, 1.24, -0.05],
        roll: 0.035,
      };
    }

    // Beat 3 (150–224): Dramatic low-angle looming reveal + comic impact shake!
    if (frame < 225) {
      const impactShake =
        frame < 168
          ? Math.sin((frame - 150) * 2.1) *
            interpolate(frame, [150, 168], [0.16, 0], CLAMP)
          : 0;
      const pull = interpolate(frame, [150, 224], [0, 1], CLAMP);
      return {
        eye: [
          interpolate(pull, [0, 1], [-0.35, -0.18]) + impactShake,
          interpolate(pull, [0, 1], [1.22, 1.44]) + impactShake * 0.6,
          interpolate(pull, [0, 1], [4.65, 5.45]),
        ],
        target: [-0.08, 1.38, -0.25],
        roll: -0.04 + impactShake * 0.25,
      };
    }

    // Beat 4 (225–299): Wide frantic chase tracking left-to-right!
    const p = interpolate(frame, [225, 299], [0, 1], CLAMP);
    const chaseTargetX = interpolate(p, [0, 1], [-0.95, 1.1]);
    return {
      eye: [
        chaseTargetX + 0.15,
        2.12 + Math.sin(frame * 0.5) * 0.035,
        7.35,
      ],
      target: [chaseTargetX, 1.16, -0.1],
      roll: 0.048 * Math.sin(frame * 0.25),
    };
  })();

  const camXform = computeCameraTransform(camSpec.eye, camSpec.target);

  // =========================================================================
  // HERO ANIMATION CHOREOGRAPHY
  // =========================================================================
  const hero = (() => {
    // Beat 1: Sneaky tiptoeing toward the pizza slice
    if (frame < 75) {
      const walk = Math.sin(frame * 0.22);
      const x = interpolate(frame, [0, 74], [-1.82, -0.82], CLAMP);
      return {
        pos: [x, 0, 0.05] as Vec3,
        rotY: 1.15,
        leanX: 0.24,
        leanZ: 0,
        headRotY: -0.25,
        headRotX: 0.12,
        headRotZ: 0,
        hipBob: Math.abs(walk) * 0.075,
        legL: [walk * 0.55, 0, 0] as Vec3,
        legR: [-walk * 0.55, 0, 0] as Vec3,
        armL: [-1.15 + Math.sin(frame * 0.55) * 0.12, 0.35, -0.35] as Vec3,
        armR: [-1.15 - Math.sin(frame * 0.55) * 0.12, -0.35, 0.35] as Vec3,
        expr: (frame < 40 ? 'sneaky' : 'greedy') as Expression,
        eyeX: 0.65,
        eyeY: -0.35,
        sweat: false,
        sweatP: 0,
        pizzaHeld: false,
        exclaim: 0,
      };
    }

    // Beat 2: Trembling hand reaching millimeter away from the pizza!
    if (frame < 150) {
      const tremble = Math.sin(frame * 1.45) * 0.045;
      const reach = interpolate(frame, [75, 142], [0, 1], CLAMP);
      const dart = Math.sin((frame - 75) * 0.16);
      return {
        pos: [-0.82, 0, 0.02] as Vec3,
        rotY: 0.92,
        leanX: interpolate(reach, [0, 1], [0.22, 0.42]),
        leanZ: 0,
        headRotY: dart * 0.28 - 0.18,
        headRotX: 0.12,
        headRotZ: 0,
        hipBob: Math.sin(frame * 0.14) * 0.015,
        legL: [0.18, 0, 0] as Vec3,
        legR: [-0.22, 0, 0] as Vec3,
        armL: [-0.65, 0.2, -0.25] as Vec3,
        armR: [-1.45 + tremble, -0.15, 0.12 + tremble * 0.5] as Vec3,
        expr: 'focus' as Expression,
        eyeX: dart * 0.95,
        eyeY: -0.15,
        sweat: true,
        sweatP: ((frame - 75) % 52) / 52,
        pizzaHeld: false,
        exclaim: 0,
      };
    }

    // Beat 3: "BUSTED!" Freeze, turn sharply, giant O scream, ! popup
    if (frame < 225) {
      const turnP = spring({
        frame: frame - 150,
        fps,
        config: { damping: 11, stiffness: 210 },
      });
      const shockShake = Math.sin(frame * 1.8) * 0.028;
      const exclaimScale =
        frame >= 152
          ? spring({
              frame: frame - 152,
              fps,
              config: { damping: 9, stiffness: 260 },
            })
          : 0;
      const jumpHop =
        frame < 164
          ? Math.sin(interpolate(frame, [150, 164], [0, Math.PI], CLAMP)) * 0.28
          : 0;
      return {
        pos: [-0.82 + shockShake * 0.4, jumpHop, 0.06] as Vec3,
        rotY: interpolate(turnP, [0, 1], [0.92, 0.15]),
        leanX: interpolate(turnP, [0, 1], [0.42, -0.08]),
        leanZ: shockShake * 0.6,
        headRotY: interpolate(turnP, [0, 1], [-0.15, 0.22]),
        headRotX: -0.06,
        headRotZ: shockShake,
        hipBob: 0,
        legL: [0.08, 0, -0.15] as Vec3,
        legR: [-0.08, 0, 0.15] as Vec3,
        armL: [-2.45 + shockShake, 0, -0.42] as Vec3,
        armR: [-2.45 - shockShake, 0, 0.42] as Vec3,
        expr: 'shock' as Expression,
        eyeX: 0.45,
        eyeY: 0.25,
        sweat: true,
        sweatP: ((frame - 150) % 40) / 40,
        pizzaHeld: false,
        exclaim: exclaimScale,
      };
    }

    // Beat 4: Yoinks the last slice overhead & bolts across room screaming!
    const runPhase = frame * 0.85;
    const x = interpolate(frame, [225, 299], [-0.82, 2.25], CLAMP);
    return {
      pos: [x, 0, 0.35] as Vec3,
      rotY: 1.38,
      leanX: 0.45,
      leanZ: Math.sin(runPhase) * 0.06,
      headRotY: -0.45,
      headRotX: -0.15,
      headRotZ: Math.sin(runPhase * 0.5) * 0.08,
      hipBob: Math.abs(Math.sin(runPhase)) * 0.14,
      legL: [Math.sin(runPhase) * 1.15, 0, 0] as Vec3,
      legR: [-Math.sin(runPhase) * 1.15, 0, 0] as Vec3,
      armL: [Math.sin(runPhase) * 1.05 - 0.5, 0, -0.22] as Vec3,
      armR: [-2.78, 0, 0.28] as Vec3, // Holding pizza triumphantly sky-high!
      expr: 'panic' as Expression,
      eyeX: -0.5,
      eyeY: 0.15,
      sweat: true,
      sweatP: ((frame - 225) % 28) / 28,
      pizzaHeld: true,
      exclaim: 0,
    };
  })();

  // =========================================================================
  // ROOMMATE ANIMATION CHOREOGRAPHY (Looming chef with giant frying pan!)
  // =========================================================================
  const mate = (() => {
    // Hidden behind kitchen counter until Beat 3 reveal!
    if (frame < 150) {
      return { visible: false, pos: [0.68, -2.5, -1.05] as Vec3 };
    }

    // Beat 3: Pops up furiously towering behind Hero!
    if (frame < 225) {
      const pop = spring({
        frame: frame - 150,
        fps,
        config: { damping: 12, stiffness: 200 },
      });
      const y = interpolate(pop, [0, 1], [-1.35, 0.0]);
      const angerPulse = 0.85 + Math.sin(frame * 0.6) * 0.2;
      return {
        visible: true,
        pos: [0.62, y, -0.95] as Vec3,
        rotY: -0.25,
        leanX: 0.12,
        headRotY: -0.15,
        headRotX: 0.14,
        hipBob: 0,
        legL: [0.05, 0, -0.12] as Vec3,
        legR: [-0.05, 0, 0.12] as Vec3,
        armL: [-0.35, 0, -0.45] as Vec3,
        armR: [-2.65 + Math.sin(frame * 0.4) * 0.14, 0, 0.35] as Vec3,
        expr: 'angry' as Expression,
        anger: angerPulse,
      };
    }

    // Beat 4: Charges furiously swinging giant cast-iron pan!
    const runPhase = frame * 0.82 + 1.1;
    const x = interpolate(frame, [225, 299], [-2.12, 0.88], CLAMP);
    const swing = Math.sin(frame * 0.48) * 0.62;
    return {
      visible: true,
      pos: [x, 0, 0.18] as Vec3,
      rotY: 1.42,
      leanX: 0.48,
      headRotY: -0.22,
      headRotX: 0.05,
      hipBob: Math.abs(Math.sin(runPhase)) * 0.13,
      legL: [Math.sin(runPhase) * 1.12, 0, 0] as Vec3,
      legR: [-Math.sin(runPhase) * 1.12, 0, 0] as Vec3,
      armL: [Math.sin(runPhase) * 0.9 - 0.3, 0, -0.22] as Vec3,
      armR: [-2.35 + swing, 0, 0.18] as Vec3,
      expr: 'angry' as Expression,
      anger: 0.95 + Math.sin(frame * 0.7) * 0.22,
    };
  })();

  // Subtle comic fade-in/out edges
  const fadeAlpha =
    frame < 8
      ? interpolate(frame, [0, 8], [0.45, 0], CLAMP)
      : frame > 292
      ? interpolate(frame, [292, 299], [0, 0.3], CLAMP)
      : 0;

  return (
    <AbsoluteFill style={{ backgroundColor: '#1b1d28', overflow: 'hidden' }}>
      <ThreeCanvas
        width={width}
        height={height}
        shadows
        camera={{ position: [0, 0, 0], fov: 54, near: 0.1, far: 60 }}
      >
        {/* Warm atmospheric depth-of-field fog matching cozy Rix Clips aesthetic */}
        <color attach="background" args={['#2b2f45']} />
        <fog attach="fog" args={['#f0e2cc', 9.2, 21.5]} />

        {/* Outer roll wrapper for energetic Dutch angles & micro-shake */}
        <group rotation={[0, 0, -(camSpec.roll ?? 0)]}>
          {/* Inverse-camera world group enabling crisp multi-angle camera cuts */}
          <group position={camXform.position} quaternion={camXform.quaternion}>
            {/* Soft stylized 3-point lighting */}
            <ambientLight intensity={0.62} color="#fff4e0" />
            <hemisphereLight args={['#c8d9ff', '#b59c80', 0.55]} />
            <directionalLight
              position={[3.8, 6.2, 4.5]}
              intensity={0.95}
              color="#fff1d6"
              castShadow
              shadow-mapSize-width={1024}
              shadow-mapSize-height={1024}
            />
            {/* Cool moonlight fill from the left window */}
            <pointLight
              position={[-3.4, 2.8, -1.8]}
              intensity={1.35}
              distance={9}
              color="#7daeff"
            />
            {/* Dramatic warm pendant light right above the pizza slice */}
            <pointLight
              position={[0, 2.7, 0.15]}
              intensity={2.15 * lampBoost}
              distance={7.5}
              color="#ffdf94"
            />

            {/* Cozy 3D Kitchen Set */}
            <CozyKitchenRoom frame={frame} lampBoost={lampBoost} />

            {/* Legendary Last Pizza Slice on the table (until Hero yoinks it in Beat 4) */}
            {frame < 225 && (
              <PizzaSlice
                position={[0, 0.96, 0]}
                rotation={[0, 0.28, 0]}
                scale={1.32}
                showSparkles
                frame={frame}
              />
            )}

            {/* Hero Stickman */}
            <PillStickman
              position={hero.pos}
              rotationY={hero.rotY}
              bodyLeanX={hero.leanX}
              bodyLeanZ={hero.leanZ}
              headRotY={hero.headRotY}
              headRotX={hero.headRotX}
              headRotZ={hero.headRotZ}
              hipBob={hero.hipBob}
              bodyColor="#ffffff"
              headColor="#ffffff"
              shoeColor="#ef4444"
              armLRot={hero.armL}
              armRRot={hero.armR}
              legLRot={hero.legL}
              legRRot={hero.legR}
              expression={hero.expr}
              blink={heroBlink}
              eyeShiftX={hero.eyeX}
              eyeShiftY={hero.eyeY}
              mouthOpen={1 + Math.sin(frame * 0.5) * 0.12}
              showScarf
              showSweat={hero.sweat}
              sweatProgress={hero.sweatP}
              showHeldPizza={hero.pizzaHeld}
              frame={frame}
            />

            {/* Comic Exclamation Mark (!) when busted */}
            {hero.exclaim > 0.02 && (
              <ExclamationPopup
                position={[hero.pos[0], hero.pos[1] + 2.38, hero.pos[2] + 0.15]}
                scale={hero.exclaim}
              />
            )}

            {/* Roommate Chef Stickman */}
            {mate.visible && (
              <>
                <PillStickman
                  position={mate.pos}
                  rotationY={mate.rotY}
                  bodyLeanX={mate.leanX}
                  headRotY={mate.headRotY}
                  headRotX={mate.headRotX}
                  hipBob={mate.hipBob}
                  bodyColor="#3b82f6"
                  headColor="#f4f8ff"
                  shoeColor="#1e293b"
                  armLRot={mate.armL}
                  armRRot={mate.armR}
                  legLRot={mate.legL}
                  legRRot={mate.legR}
                  expression={mate.expr}
                  blink={mateBlink}
                  scale={1.16}
                  showChefHat
                  showPan
                  frame={frame}
                />
                <AngerVeinPopup
                  position={[mate.pos[0] - 0.52, mate.pos[1] + 2.15, mate.pos[2] + 0.25]}
                  scale={mate.anger ?? 1}
                />
              </>
            )}

            {/* Speed Dust Puffs during Beat 4 Chase */}
            {frame >= 225 &&
              [0, 1, 2, 3].map((i) => {
                const cycle = ((frame - 225 + i * 7) % 24) / 24;
                const base = i % 2 === 0 ? hero.pos[0] : (mate.pos[0] ?? 0);
                return (
                  <DustPuff
                    key={i}
                    position={[
                      base - 0.35 - cycle * 0.9,
                      0.14 + cycle * 0.28,
                      0.25 + (i % 2 === 0 ? 0.18 : -0.1),
                    ]}
                    scale={interpolate(cycle, [0, 0.35, 1], [0.2, 1.1, 0.1], CLAMP)}
                    opacity={interpolate(cycle, [0, 0.25, 1], [0.85, 0.72, 0], CLAMP)}
                  />
                );
              })}
          </group>
        </group>
      </ThreeCanvas>

      {/* Soft cinematic vignette for viral-Short depth framing */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          background:
            'radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 56%, rgba(10,12,20,0.42) 100%)',
        }}
      />

      {/* Bold Center-Bottom Black-Outlined White Subtitles */}
      <div
        style={{
          position: 'absolute',
          left: 48,
          right: 48,
          bottom: 150,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          pointerEvents: 'none',
          transform: `scale(${interpolate(subPop, [0, 1], [0.76, 1], CLAMP)})`,
        }}
      >
        {activeBeat.lines.map((line, i) => (
          <div
            key={i}
            style={{
              fontFamily:
                "'Arial Black', 'Impact', 'Helvetica Neue', system-ui, sans-serif",
              fontSize: line.accent ? 90 : 74,
              fontWeight: 900,
              lineHeight: 1.06,
              letterSpacing: 1.5,
              textTransform: 'uppercase',
              color: line.accent ? '#ffe44d' : '#ffffff',
              WebkitTextStroke: '14px #0f1014',
              paintOrder: 'stroke fill',
              textShadow:
                '0 10px 0 #0f1014, 0 18px 28px rgba(0,0,0,0.55)',
            }}
          >
            {line.text}
          </div>
        ))}
      </div>

      {/* Subtle opening/closing soft fade */}
      {fadeAlpha > 0.005 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: '#0e1018',
            opacity: fadeAlpha,
            pointerEvents: 'none',
          }}
        />
      )}
    </AbsoluteFill>
  );
};
