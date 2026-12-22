import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Audio,
  Composition,
  Easing,
  interpolate,
  registerRoot,
  spring,
  staticFile,
  useCurrentFrame,
} from "remotion";

/* ============================================================================
   1. CONFIG, PALETTE, TIMELINE & HELPERS
============================================================================ */

export const VIDEO_CONFIG = {
  width: 1080,
  height: 1920,
  fps: 30,
  durationInFrames: 1680, // 56 seconds
  groundY: 1410,
} as const;

const G = VIDEO_CONFIG.groundY;

const sec = (seconds: number): number => Math.round(seconds * VIDEO_CONFIG.fps);

export const SCENES = {
  opening: { start: sec(0), end: sec(3) },
  school: { start: sec(3), end: sec(10) },
  teen: { start: sec(10), end: sec(18) },
  corporate: { start: sec(18), end: sec(27) },
  bank: { start: sec(27), end: sec(34) },
  betrayal: { start: sec(34), end: sec(40) },
  hospital: { start: sec(40), end: sec(47) },
  rain: { start: sec(47), end: sec(51) },
  transform: { start: sec(51), end: sec(54) },
  sunset: { start: sec(54), end: sec(56) },
} as const;

type BurdenId =
  | "BULLIED"
  | "HEARTBREAK"
  | "REJECTED"
  | "DEBT"
  | "FIRED"
  | "BETRAYAL"
  | "GRIEF";

interface BurdenDef {
  id: BurdenId;
  appearFrame: number;
  fill: string;
  shade: string;
  border: string;
  textColor: string;
  width: number;
}

const BURDEN_DEFS: BurdenDef[] = [
  {
    id: "BULLIED",
    appearFrame: sec(5.2),
    fill: "#666E7C",
    shade: "#414753",
    border: "#161B28",
    textColor: "#FFFFFF",
    width: 224,
  },
  {
    id: "HEARTBREAK",
    appearFrame: sec(14.5),
    fill: "#6F4E5F",
    shade: "#4B3340",
    border: "#161B28",
    textColor: "#FFFFFF",
    width: 274,
  },
  {
    id: "REJECTED",
    appearFrame: sec(23.0),
    fill: "#7A4F60",
    shade: "#533240",
    border: "#161B28",
    textColor: "#FFFFFF",
    width: 244,
  },
  {
    id: "DEBT",
    appearFrame: sec(29.8),
    fill: "#857F64",
    shade: "#5C5843",
    border: "#161B28",
    textColor: "#FFFFFF",
    width: 196,
  },
  {
    id: "FIRED",
    appearFrame: sec(32.1),
    fill: "#785A4A",
    shade: "#523B30",
    border: "#161B28",
    textColor: "#FFFFFF",
    width: 204,
  },
  {
    id: "BETRAYAL",
    appearFrame: sec(36.8),
    fill: "#5E7F74",
    shade: "#3F5950",
    border: "#161B28",
    textColor: "#FFFFFF",
    width: 246,
  },
  {
    id: "GRIEF",
    appearFrame: sec(43.2),
    fill: "#7B89A1",
    shade: "#546076",
    border: "#161B28",
    textColor: "#FFF5DC",
    width: 214,
  },
];

interface CaptionCue {
  start: number;
  end: number;
  text: string;
  position?: "bottom" | "top-sub" | "center-high";
}

const CAPTION_CUES: CaptionCue[] = [
  {
    start: sec(0.15),
    end: sec(2.85),
    text: "Nobody is coming to build your life for you.",
    position: "top-sub",
  },
  {
    start: sec(3.4),
    end: sec(9.4),
    text: "At seven, you just wanted to fit in.",
    position: "bottom",
  },
  {
    start: sec(10.6),
    end: sec(17.4),
    text: "At sixteen, you wanted someone to love you.",
    position: "bottom",
  },
  {
    start: sec(18.6),
    end: sec(22.6),
    text: "At twenty-two, you wanted a chance.",
    position: "bottom",
  },
  {
    start: sec(22.8),
    end: sec(26.6),
    text: "But every door seemed to close before you walked through.",
    position: "bottom",
  },
  {
    start: sec(27.5),
    end: sec(30.9),
    text: "At twenty-nine, the bills kept coming.",
    position: "bottom",
  },
  {
    start: sec(31.1),
    end: sec(33.7),
    text: "And the ground kept giving way.",
    position: "bottom",
  },
  {
    start: sec(34.5),
    end: sec(39.6),
    text: "At thirty-four, people you trusted walked away.",
    position: "bottom",
  },
  {
    start: sec(40.5),
    end: sec(43.5),
    text: "At forty-one, you wondered how much longer...",
    position: "bottom",
  },
  {
    start: sec(43.7),
    end: sec(46.7),
    text: "You were tired of pretending everything was fine.",
    position: "bottom",
  },
  {
    start: sec(47.3),
    end: sec(49.2),
    text: "But look closer. You're still here.",
    position: "bottom",
  },
  {
    start: sec(49.35),
    end: sec(51.0),
    text: "You kept taking the next step.",
    position: "bottom",
  },
  {
    start: sec(51.2),
    end: sec(53.9),
    text: "One day, who you are today saves your future self.",
    position: "bottom",
  },
  {
    start: sec(54.1),
    end: sec(55.9),
    text: "So keep going. You're not finished yet.",
    position: "center-high",
  },
];

const PALETTE = {
  outline: "#141926",
  bodyFront: "#F7F9FC",
  bodyBack: "#9DA5B4",
  backpackMain: "#94592E",
  backpackDark: "#6E3F1E",
  backpackStrap: "#EFE7D6",
  backpackClasp: "#E0AE4E",
  roadTop: "#646C80",
  roadUpper: "#2C3242",
  roadLower: "#1B1F2C",
} as const;

const seededRandom = (seed: number): number => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
};

const CLAMP = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const FONT_FAMILY =
  '"Montserrat", "Inter", "Poppins", "Segoe UI", system-ui, -apple-system, sans-serif';

/* ============================================================================
   2. CAMERA SYSTEM
============================================================================ */

const Camera: React.FC<{
  x?: number;
  y?: number;
  zoom?: number;
  shakeX?: number;
  shakeY?: number;
  children: React.ReactNode;
}> = ({ x = 0, y = 0, zoom = 1, shakeX = 0, shakeY = 0, children }) => {
  const cx = VIDEO_CONFIG.width / 2;
  const cy = VIDEO_CONFIG.height / 2;
  return (
    <g
      transform={`translate(${cx + shakeX} ${cy + shakeY}) scale(${zoom}) translate(${-cx - x} ${-cy - y})`}
    >
      {children}
    </g>
  );
};

/* ============================================================================
   3. LIGHTING & DETERMINISTIC PARTICLE SYSTEMS
============================================================================ */

const StarField: React.FC<{
  frame: number;
  opacity?: number;
  count?: number;
  maxY?: number;
}> = ({ frame, opacity = 0.7, count = 48, maxY = 820 }) => {
  const stars = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        x: seededRandom(i + 1) * VIDEO_CONFIG.width,
        y: seededRandom(i + 101) * maxY,
        r: 1.2 + seededRandom(i + 211) * 2.2,
        speed: 0.04 + seededRandom(i + 307) * 0.08,
        phase: seededRandom(i + 419) * Math.PI * 2,
      })),
    [count, maxY]
  );

  return (
    <g opacity={opacity}>
      {stars.map((s, idx) => {
        const twinkle =
          0.35 + 0.65 * (0.5 + 0.5 * Math.sin(frame * s.speed + s.phase));
        return (
          <circle
            key={idx}
            cx={s.x}
            cy={s.y}
            r={s.r}
            fill="#F4F1FF"
            opacity={twinkle}
          />
        );
      })}
    </g>
  );
};

const StreetLamp: React.FC<{
  id: string;
  x: number;
  baseY: number;
  height?: number;
  armDir?: 1 | -1;
  beamWidth?: number;
  intensity?: number;
  color?: string;
}> = ({
  id,
  x,
  baseY,
  height = 560,
  armDir = 1,
  beamWidth = 340,
  intensity = 1,
  color = "#FFD99B",
}) => {
  const headX = x + armDir * 72;
  const headY = baseY - height;
  const coneGradId = `lamp-cone-${id}`;
  const bulbGradId = `lamp-bulb-${id}`;

  return (
    <g>
      <defs>
        <linearGradient id={coneGradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.34 * intensity} />
          <stop offset="55%" stopColor={color} stopOpacity={0.14 * intensity} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
        <radialGradient id={bulbGradId} cx="50%" cy="50%" r="50%">
          <stop
            offset="0%"
            stopColor="#FFF8DF"
            stopOpacity={0.95 * intensity}
          />
          <stop offset="30%" stopColor={color} stopOpacity={0.45 * intensity} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </radialGradient>
      </defs>

      <polygon
        points={`${headX - 18},${headY + 8} ${headX + 18},${headY + 8} ${headX + beamWidth * 0.54},${baseY} ${headX - beamWidth * 0.54},${baseY}`}
        fill={`url(#${coneGradId})`}
      />
      <ellipse
        cx={headX}
        cy={baseY + 8}
        rx={beamWidth * 0.44}
        ry={22}
        fill={color}
        opacity={0.14 * intensity}
      />
      <path
        d={`M ${x} ${baseY} L ${x} ${headY + 34} Q ${x} ${headY} ${x + armDir * 36} ${headY} L ${headX} ${headY}`}
        fill="none"
        stroke="#272D3D"
        strokeWidth={14}
        strokeLinecap="round"
      />
      <path
        d={`M ${x} ${baseY} L ${x} ${headY + 34} Q ${x} ${headY} ${x + armDir * 36} ${headY} L ${headX} ${headY}`}
        fill="none"
        stroke="#48506A"
        strokeWidth={4}
        strokeLinecap="round"
        opacity={0.55}
      />
      <rect
        x={headX - 24}
        y={headY - 8}
        width={48}
        height={14}
        rx={6}
        fill="#1E2332"
        stroke="#10131D"
        strokeWidth={3}
      />
      <circle cx={headX} cy={headY + 12} r={105} fill={`url(#${bulbGradId})`} />
      <ellipse
        cx={headX}
        cy={headY + 8}
        rx={16}
        ry={6}
        fill="#FFF9E6"
        opacity={intensity}
      />
    </g>
  );
};

const RainParticles: React.FC<{
  frame: number;
  opacity?: number;
  count?: number;
}> = ({ frame, opacity = 0.65, count = 88 }) => {
  const drops = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        baseX: seededRandom(i + 51) * (VIDEO_CONFIG.width + 260) - 130,
        baseY: seededRandom(i + 151) * VIDEO_CONFIG.height,
        len: 30 + seededRandom(i + 251) * 44,
        speed: 34 + seededRandom(i + 351) * 24,
        alpha: 0.25 + seededRandom(i + 451) * 0.45,
      })),
    [count]
  );

  return (
    <g opacity={opacity} pointerEvents="none">
      {drops.map((d, idx) => {
        const y =
          ((d.baseY + frame * d.speed) % (VIDEO_CONFIG.height + 120)) - 60;
        const x = d.baseX - (y / VIDEO_CONFIG.height) * 140;
        return (
          <line
            key={idx}
            x1={x}
            y1={y}
            x2={x - 10}
            y2={y + d.len}
            stroke="#C7D7F5"
            strokeWidth={2}
            strokeLinecap="round"
            opacity={d.alpha}
          />
        );
      })}
    </g>
  );
};

const FloatingParticles: React.FC<{
  frame: number;
  color: string;
  opacity?: number;
  count?: number;
  riseSpeed?: number;
  minY?: number;
  maxY?: number;
}> = ({
  frame,
  color,
  opacity = 0.8,
  count = 44,
  riseSpeed = 1.6,
  minY = 180,
  maxY = 1480,
}) => {
  const particles = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => ({
        x: seededRandom(i + 71) * VIDEO_CONFIG.width,
        y: minY + seededRandom(i + 171) * (maxY - minY),
        r: 2 + seededRandom(i + 271) * 4.5,
        speed: riseSpeed * (0.6 + seededRandom(i + 371) * 0.9),
        driftAmp: 10 + seededRandom(i + 471) * 22,
        driftFreq: 0.03 + seededRandom(i + 571) * 0.04,
        phase: seededRandom(i + 671) * Math.PI * 2,
      })),
    [count, riseSpeed, minY, maxY]
  );

  const range = maxY - minY;
  return (
    <g opacity={opacity} pointerEvents="none">
      {particles.map((p, idx) => {
        const y = maxY - (((maxY - p.y) + frame * p.speed) % range);
        const x = p.x + Math.sin(frame * p.driftFreq + p.phase) * p.driftAmp;
        const pulse =
          0.4 + 0.6 * (0.5 + 0.5 * Math.sin(frame * 0.08 + p.phase));
        return (
          <circle
            key={idx}
            cx={x}
            cy={y}
            r={p.r}
            fill={color}
            opacity={pulse}
          />
        );
      })}
    </g>
  );
};

/* ============================================================================
   4. CHARACTER SYSTEM (PROTAGONIST + SIDE CHARACTERS)
============================================================================ */

type ProtagonistPose =
  | "standing"
  | "walking"
  | "running"
  | "turning"
  | "lookingDown"
  | "lookingUp"
  | "sitting"
  | "kneeling"
  | "exhausted"
  | "horizonWalk";

type AgeStage = "child" | "teen" | "adult" | "mature" | "older";

interface LimbAngles {
  pelvisY: number;
  spine: number;
  head: number;
  lThigh: number;
  lKnee: number;
  rThigh: number;
  rKnee: number;
  lUpperArm: number;
  lForearm: number;
  rUpperArm: number;
  rForearm: number;
}

const THIGH = 62;
const SHIN = 60;
const TORSO = 104;
const UPPER_ARM = 50;
const FOREARM = 46;
const HEAD_R = 30;
const LIMB_W = 19;
const STROKE_W = 5.5;

const rad = (deg: number) => (deg * Math.PI) / 180;

const computePoseAngles = (
  pose: ProtagonistPose,
  frame: number,
  speed = 1,
  burdenBend = 0
): LimbAngles => {
  const breath = Math.sin(frame * 0.09) * 1.4;
  switch (pose) {
    case "walking":
    case "horizonWalk": {
      const p = frame * 0.22 * speed;
      const swing = Math.sin(p);
      const bob = Math.abs(Math.cos(p)) * -6;
      return {
        pelvisY: -120 + bob,
        spine:
          (pose === "horizonWalk" ? 4 : 7) +
          burdenBend +
          Math.abs(swing) * 1.8,
        head: -burdenBend * 0.35 + (pose === "horizonWalk" ? -6 : 2),
        lThigh: swing * 28,
        lKnee: Math.max(0, -Math.cos(p)) * 32 + 4,
        rThigh: -swing * 28,
        rKnee: Math.max(0, Math.cos(p)) * 32 + 4,
        lUpperArm: -swing * 26 + burdenBend * 0.3,
        lForearm: -18 - Math.max(0, -swing) * 14,
        rUpperArm: swing * 26 + burdenBend * 0.3,
        rForearm: -18 - Math.max(0, swing) * 14,
      };
    }
    case "running": {
      const p = frame * 0.38 * speed;
      const swing = Math.sin(p);
      const bob = -Math.abs(Math.cos(p)) * 12;
      return {
        pelvisY: -116 + bob,
        spine: 18 + burdenBend * 0.6,
        head: -10,
        lThigh: swing * 48 - 6,
        lKnee: Math.max(12, Math.cos(p) * 58 + 20),
        rThigh: -swing * 48 - 6,
        rKnee: Math.max(12, -Math.cos(p) * 58 + 20),
        lUpperArm: -swing * 48,
        lForearm: -72,
        rUpperArm: swing * 48,
        rForearm: -72,
      };
    }
    case "turning":
      return {
        pelvisY: -122,
        spine: 4 + burdenBend * 0.5 + breath * 0.3,
        head: -12 + Math.sin(frame * 0.08) * 4,
        lThigh: -8,
        lKnee: 6,
        rThigh: 10,
        rKnee: 8,
        lUpperArm: -28,
        lForearm: -42,
        rUpperArm: 22,
        rForearm: -32,
      };
    case "lookingDown":
      return {
        pelvisY: -121,
        spine: 14 + burdenBend + breath * 0.4,
        head: 28,
        lThigh: -5,
        lKnee: 6,
        rThigh: 6,
        rKnee: 6,
        lUpperArm: 14,
        lForearm: -16,
        rUpperArm: 22,
        rForearm: -20,
      };
    case "lookingUp":
      return {
        pelvisY: -122,
        spine: -2 + breath * 0.3,
        head: -22,
        lThigh: -6,
        lKnee: 4,
        rThigh: 8,
        rKnee: 4,
        lUpperArm: -8,
        lForearm: -22,
        rUpperArm: 14,
        rForearm: -26,
      };
    case "sitting":
      return {
        pelvisY: -54,
        spine: 16 + burdenBend * 0.5 + breath * 0.4,
        head: 14,
        lThigh: -86,
        lKnee: 84,
        rThigh: -78,
        rKnee: 80,
        lUpperArm: -34,
        lForearm: -24,
        rUpperArm: -26,
        rForearm: -32,
      };
    case "kneeling":
      return {
        pelvisY: -78,
        spine: 32 + burdenBend * 0.7 + breath * 0.5,
        head: 24,
        lThigh: -52,
        lKnee: 96,
        rThigh: 12,
        rKnee: 86,
        lUpperArm: -48,
        lForearm: -12,
        rUpperArm: -36,
        rForearm: -20,
      };
    case "exhausted":
      return {
        pelvisY: -112,
        spine: 34 + burdenBend + breath * 0.7,
        head: 32,
        lThigh: -14,
        lKnee: 26,
        rThigh: 16,
        rKnee: 22,
        lUpperArm: -22,
        lForearm: -16,
        rUpperArm: -44,
        rForearm: -18,
      };
    case "standing":
    default:
      return {
        pelvisY: -122,
        spine: 2 + burdenBend + breath * 0.35,
        head: breath * 0.35,
        lThigh: -4,
        lKnee: 3,
        rThigh: 6,
        rKnee: 3,
        lUpperArm: 4,
        lForearm: -12,
        rUpperArm: -6,
        rForearm: -14,
      };
  }
};

const CapsuleSegment: React.FC<{
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  fill: string;
  outline?: string;
}> = ({ x1, y1, x2, y2, width, fill, outline = PALETTE.outline }) => (
  <g>
    <line
      x1={x1}
      y1={y1}
      x2={x2}
      y2={y2}
      stroke={outline}
      strokeWidth={width + STROKE_W * 2}
      strokeLinecap="round"
    />
    <line
      x1={x1}
      y1={y1}
      x2={x2}
      y2={y2}
      stroke={fill}
      strokeWidth={width}
      strokeLinecap="round"
    />
  </g>
);

const Shoe: React.FC<{
  x: number;
  y: number;
  angleDeg?: number;
  fill: string;
  outline?: string;
}> = ({ x, y, angleDeg = 0, fill, outline = PALETTE.outline }) => (
  <g transform={`translate(${x} ${y}) rotate(${angleDeg})`}>
    <rect
      x={-12}
      y={-9}
      width={34}
      height={16}
      rx={8}
      fill={fill}
      stroke={outline}
      strokeWidth={STROKE_W}
    />
  </g>
);

const HairCap: React.FC<{ age: AgeStage }> = ({ age }) => {
  if (age === "child" || age === "teen") {
    return (
      <path
        d="M -27 -6 C -31 -26 -14 -37 6 -34 L 2 -25 L 14 -31 L 12 -21 L 24 -22 L 19 -11 L -2 -16 Q -18 -14 -27 -6 Z"
        fill="#7D5434"
        stroke={PALETTE.outline}
        strokeWidth={4.5}
        strokeLinejoin="round"
      />
    );
  }
  if (age === "older") {
    return (
      <>
        <path
          d="M -27 -4 C -30 -27 -10 -36 12 -30 C 19 -28 24 -22 25 -16 C 14 -20 -4 -20 -18 -11 Z"
          fill="#969DA9"
          stroke={PALETTE.outline}
          strokeWidth={4.5}
          strokeLinejoin="round"
        />
        <path
          d="M -12 25 C -2 33 14 31 20 20 C 10 23 -2 24 -12 25 Z"
          fill="#A1A8B4"
          stroke={PALETTE.outline}
          strokeWidth={3.5}
          strokeLinejoin="round"
        />
      </>
    );
  }
  if (age === "mature") {
    return (
      <path
        d="M -27 -4 C -30 -27 -10 -36 13 -30 C 20 -28 24 -22 25 -16 C 14 -20 -4 -20 -18 -11 Z"
        fill="#6D6664"
        stroke={PALETTE.outline}
        strokeWidth={4.5}
        strokeLinejoin="round"
      />
    );
  }
  return (
    <path
      d="M -27 -4 C -30 -27 -10 -36 13 -30 C 20 -28 24 -22 25 -16 C 14 -20 -4 -20 -18 -11 Z"
      fill="#755237"
      stroke={PALETTE.outline}
      strokeWidth={4.5}
      strokeLinejoin="round"
    />
  );
};

const Protagonist: React.FC<{
  x: number;
  y: number;
  frame: number;
  pose: ProtagonistPose;
  age: AgeStage;
  facing?: 1 | -1;
  scale?: number;
  walkSpeed?: number;
  burdenCount?: number;
  showBackpack?: boolean;
  customArmReach?: { x: number; y: number };
  overrideSpineDeg?: number;
  shadowOpacity?: number;
}> = ({
  x,
  y,
  frame,
  pose,
  age,
  facing = 1,
  scale = 1,
  walkSpeed = 1,
  burdenCount = 0,
  showBackpack = true,
  customArmReach,
  overrideSpineDeg,
  shadowOpacity = 0.42,
}) => {
  const ageScale =
    age === "child" ? 0.68 : age === "teen" ? 0.9 : age === "older" ? 0.96 : 1;
  const totalScale = scale * ageScale;
  const burdenBend = Math.min(24, burdenCount * 3.8);
  const angles = computePoseAngles(pose, frame, walkSpeed, burdenBend);
  const spineDeg = overrideSpineDeg ?? angles.spine;

  const pX = 0;
  const pY = angles.pelvisY;
  const sRad = rad(spineDeg);
  const shX = pX + Math.sin(sRad) * TORSO;
  const shY = pY - Math.cos(sRad) * TORSO;
  const headX = shX + Math.sin(sRad + rad(angles.head * 0.25)) * 42;
  const headY = shY - Math.cos(sRad + rad(angles.head * 0.25)) * 42;

  const legJoints = (thighDeg: number, kneeDeg: number) => {
    const tR = rad(thighDeg);
    const kX = pX + Math.sin(tR) * THIGH;
    const kY = pY + Math.cos(tR) * THIGH;
    const sR = rad(thighDeg - kneeDeg);
    return { kX, kY, fX: kX + Math.sin(sR) * SHIN, fY: kY + Math.cos(sR) * SHIN };
  };

  const armJoints = (upperDeg: number, foreDeg: number) => {
    const uR = rad(upperDeg);
    const eX = shX + Math.sin(uR) * UPPER_ARM;
    const eY = shY + Math.cos(uR) * UPPER_ARM;
    const fR = rad(upperDeg - foreDeg);
    return {
      eX,
      eY,
      hX: eX + Math.sin(fR) * FOREARM,
      hY: eY + Math.cos(fR) * FOREARM,
    };
  };

  const backLeg = legJoints(angles.lThigh, angles.lKnee);
  const frontLeg = legJoints(angles.rThigh, angles.rKnee);
  const backArm = armJoints(angles.lUpperArm, angles.lForearm);
  const frontArm = customArmReach
    ? {
        eX: (shX + customArmReach.x) * 0.5 + 4,
        eY: (shY + customArmReach.y) * 0.5 + 10,
        hX: customArmReach.x,
        hY: customArmReach.y,
      }
    : armJoints(angles.rUpperArm, angles.rForearm);

  const showTie = age === "adult" || age === "mature";

  return (
    <g
      transform={`translate(${x} ${y}) scale(${facing * totalScale} ${totalScale})`}
    >
      <ellipse cx={4} cy={4} rx={46} ry={11} fill="#07090F" opacity={shadowOpacity} />

      {showBackpack && (
        <g transform={`translate(${shX} ${shY}) rotate(${spineDeg})`}>
          <g transform="translate(-44 6)">
            <rect
              x={-34}
              y={0}
              width={56}
              height={76}
              rx={12}
              fill={PALETTE.backpackMain}
              stroke={PALETTE.outline}
              strokeWidth={STROKE_W}
            />
            <rect
              x={-30}
              y={34}
              width={46}
              height={32}
              rx={8}
              fill={PALETTE.backpackDark}
              stroke={PALETTE.outline}
              strokeWidth={3.5}
            />
            <rect
              x={-11}
              y={26}
              width={10}
              height={13}
              rx={2}
              fill={PALETTE.backpackClasp}
              stroke={PALETTE.outline}
              strokeWidth={2.5}
            />
          </g>
        </g>
      )}

      <CapsuleSegment x1={shX} y1={shY} x2={backArm.eX} y2={backArm.eY} width={LIMB_W - 2} fill={PALETTE.bodyBack} />
      <CapsuleSegment x1={backArm.eX} y1={backArm.eY} x2={backArm.hX} y2={backArm.hY} width={LIMB_W - 3} fill={PALETTE.bodyBack} />

      <CapsuleSegment x1={pX} y1={pY} x2={backLeg.kX} y2={backLeg.kY} width={LIMB_W} fill={PALETTE.bodyBack} />
      <CapsuleSegment x1={backLeg.kX} y1={backLeg.kY} x2={backLeg.fX} y2={backLeg.fY} width={LIMB_W - 1} fill={PALETTE.bodyBack} />
      <Shoe x={backLeg.fX} y={backLeg.fY} fill={PALETTE.bodyBack} />

      <CapsuleSegment x1={pX} y1={pY} x2={shX} y2={shY} width={30} fill={PALETTE.bodyFront} />

      {showTie && (
        <g transform={`translate(${shX} ${shY}) rotate(${spineDeg})`}>
          <polygon
            points="6,6 15,6 19,58 10,72 3,58"
            fill="#CF3238"
            stroke={PALETTE.outline}
            strokeWidth={3.5}
            strokeLinejoin="round"
          />
        </g>
      )}

      {showBackpack && (
        <g transform={`translate(${shX} ${shY}) rotate(${spineDeg})`}>
          <path
            d="M -6 2 Q 16 26 2 62"
            fill="none"
            stroke={PALETTE.outline}
            strokeWidth={11}
            strokeLinecap="round"
          />
          <path
            d="M -6 2 Q 16 26 2 62"
            fill="none"
            stroke={PALETTE.backpackStrap}
            strokeWidth={6}
            strokeLinecap="round"
          />
        </g>
      )}

      <CapsuleSegment x1={pX} y1={pY} x2={frontLeg.kX} y2={frontLeg.kY} width={LIMB_W} fill={PALETTE.bodyFront} />
      <CapsuleSegment x1={frontLeg.kX} y1={frontLeg.kY} x2={frontLeg.fX} y2={frontLeg.fY} width={LIMB_W - 1} fill={PALETTE.bodyFront} />
      <Shoe x={frontLeg.fX} y={frontLeg.fY} fill={PALETTE.bodyFront} />

      <g transform={`translate(${headX} ${headY}) rotate(${spineDeg * 0.45 + angles.head * 0.55})`}>
        <circle
          cx={0}
          cy={0}
          r={HEAD_R}
          fill={PALETTE.bodyFront}
          stroke={PALETTE.outline}
          strokeWidth={STROKE_W}
        />
        <HairCap age={age} />
      </g>

      <CapsuleSegment x1={shX} y1={shY} x2={frontArm.eX} y2={frontArm.eY} width={LIMB_W - 2} fill={PALETTE.bodyFront} />
      <CapsuleSegment x1={frontArm.eX} y1={frontArm.eY} x2={frontArm.hX} y2={frontArm.hY} width={LIMB_W - 3} fill={PALETTE.bodyFront} />
    </g>
  );
};

const SideCharacter: React.FC<{
  x: number;
  y: number;
  scale?: number;
  facing?: 1 | -1;
  shirtColor: string;
  pantsColor: string;
  headColor?: string;
  outlineColor?: string;
  hairType?: "spiky" | "cap" | "long" | "bun" | "short" | "fedora";
  hairColor?: string;
  glasses?: "none" | "round" | "shades";
  pose?: "stand" | "walk" | "point" | "holdUp" | "reachBoth";
  frame?: number;
  isDress?: boolean;
  opacity?: number;
}> = ({
  x,
  y,
  scale = 1,
  facing = 1,
  shirtColor,
  pantsColor,
  headColor = PALETTE.bodyFront,
  outlineColor = PALETTE.outline,
  hairType = "short",
  hairColor = "#2E2B34",
  glasses = "none",
  pose = "stand",
  frame = 0,
  isDress = false,
  opacity = 1,
}) => {
  const swing = pose === "walk" ? Math.sin(frame * 0.22) * 26 : 0;
  const pY = -120;
  const shY = -222;
  const headY = -266;

  const leg = (deg: number) => {
    const r = rad(deg);
    const kx = Math.sin(r) * 62;
    const ky = pY + Math.cos(r) * 62;
    return {
      kx,
      ky,
      fx: kx + Math.sin(r * 0.7) * 58,
      fy: ky + Math.cos(r * 0.7) * 58,
    };
  };
  const backL = leg(-swing - 4);
  const frontL = leg(swing + 6);

  const armEnd =
    pose === "point"
      ? { ex: 36, ey: -196, hx: 78, hy: -214 }
      : pose === "holdUp"
        ? { ex: 26, ey: -268, hx: 18, hy: -312 }
        : pose === "reachBoth"
          ? { ex: 42, ey: -206, hx: 82, hy: -210 }
          : { ex: -14 + swing * 0.7, ey: -178, hx: 12 + swing, hy: -136 };

  return (
    <g
      transform={`translate(${x} ${y}) scale(${facing * scale} ${scale})`}
      opacity={opacity}
    >
      <ellipse cx={0} cy={4} rx={40} ry={10} fill="#07090F" opacity={0.34} />

      <CapsuleSegment x1={0} y1={pY} x2={backL.kx} y2={backL.ky} width={17} fill={pantsColor} outline={outlineColor} />
      <CapsuleSegment x1={backL.kx} y1={backL.ky} x2={backL.fx} y2={backL.fy} width={16} fill={pantsColor} outline={outlineColor} />
      <Shoe x={backL.fx} y={backL.fy} fill={headColor} outline={outlineColor} />

      <CapsuleSegment
        x1={0}
        y1={shY}
        x2={pose === "reachBoth" ? 36 : -swing * 0.8}
        y2={pose === "reachBoth" ? -194 : -174}
        width={15}
        fill={shirtColor}
        outline={outlineColor}
      />
      <CapsuleSegment
        x1={pose === "reachBoth" ? 36 : -swing * 0.8}
        y1={pose === "reachBoth" ? -194 : -174}
        x2={pose === "reachBoth" ? 76 : 10 - swing}
        y2={pose === "reachBoth" ? -196 : -136}
        width={14}
        fill={shirtColor}
        outline={outlineColor}
      />

      {isDress ? (
        <polygon
          points="-14,-226 14,-226 32,-102 -32,-102"
          fill={shirtColor}
          stroke={outlineColor}
          strokeWidth={STROKE_W}
          strokeLinejoin="round"
        />
      ) : (
        <CapsuleSegment x1={0} y1={pY} x2={0} y2={shY} width={28} fill={shirtColor} outline={outlineColor} />
      )}

      <CapsuleSegment x1={0} y1={pY} x2={frontL.kx} y2={frontL.ky} width={17} fill={pantsColor} outline={outlineColor} />
      <CapsuleSegment x1={frontL.kx} y1={frontL.ky} x2={frontL.fx} y2={frontL.fy} width={16} fill={pantsColor} outline={outlineColor} />
      <Shoe x={frontL.fx} y={frontL.fy} fill={headColor} outline={outlineColor} />

      <g transform={`translate(0 ${headY})`}>
        {hairType === "long" && (
          <path
            d="M -28 -6 C -30 -32 0 -36 10 -24 C -4 -10 -12 34 -18 58 L -34 52 Z"
            fill={hairColor}
            stroke={outlineColor}
            strokeWidth={4}
            strokeLinejoin="round"
          />
        )}
        {hairType === "bun" && (
          <circle
            cx={-26}
            cy={-16}
            r={13}
            fill={hairColor}
            stroke={outlineColor}
            strokeWidth={4.5}
          />
        )}
        <circle cx={0} cy={0} r={28} fill={headColor} stroke={outlineColor} strokeWidth={STROKE_W} />
        {hairType === "cap" && (
          <path
            d="M -26 -6 C -26 -32 22 -34 25 -8 L 42 -6 L 42 0 L -24 -2 Z"
            fill="#1D2230"
            stroke={outlineColor}
            strokeWidth={4}
            strokeLinejoin="round"
          />
        )}
        {hairType === "fedora" && (
          <g>
            <path d="M -26 -14 L -20 -38 L 18 -38 L 24 -14 Z" fill="#1C1E26" stroke={outlineColor} strokeWidth={4} />
            <rect x={-24} y={-22} width={46} height={6} fill="#C93338" />
            <rect x={-38} y={-14} width={76} height={8} rx={4} fill="#1C1E26" stroke={outlineColor} strokeWidth={3.5} />
          </g>
        )}
        {hairType === "spiky" && (
          <path
            d="M -24 -8 L -28 -26 L -14 -20 L -8 -36 L 2 -22 L 16 -32 L 22 -14 Z"
            fill={hairColor}
            stroke={outlineColor}
            strokeWidth={4}
            strokeLinejoin="round"
          />
        )}
        {(hairType === "short" || hairType === "bun") && (
          <path
            d="M -25 -6 C -26 -28 -4 -36 18 -26 C 24 -22 25 -16 24 -12 C 12 -18 -6 -16 -20 -8 Z"
            fill={hairColor}
            stroke={outlineColor}
            strokeWidth={4}
          />
        )}
        {glasses === "round" && (
          <g>
            <circle cx={14} cy={-2} r={8} fill="#FFFFFF" fillOpacity={0.25} stroke={outlineColor} strokeWidth={3.5} />
            <line x1={-6} y1={-4} x2={6} y2={-4} stroke={outlineColor} strokeWidth={3.5} />
          </g>
        )}
        {glasses === "shades" && (
          <path
            d="M 4 -8 L 28 -8 L 26 4 L 12 4 L 4 0 Z"
            fill="#141820"
            stroke={outlineColor}
            strokeWidth={2.5}
          />
        )}
      </g>

      <CapsuleSegment x1={0} y1={shY} x2={armEnd.ex} y2={armEnd.ey} width={15} fill={shirtColor} outline={outlineColor} />
      <CapsuleSegment x1={armEnd.ex} y1={armEnd.ey} x2={armEnd.hx} y2={armEnd.hy} width={14} fill={shirtColor} outline={outlineColor} />
    </g>
  );
};

/* ============================================================================
   5. SYMBOLIC WEIGHT BLOCKS (STACK -> STEPPING STONES -> GRIEF PLINTH)
============================================================================ */

const StoneBlock: React.FC<{
  def: BurdenDef;
  x: number;
  y: number;
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
  opacity?: number;
  height?: number;
  widthOverride?: number;
  fontSize?: number;
}> = ({
  def,
  x,
  y,
  rotation = 0,
  scaleX = 1,
  scaleY = 1,
  opacity = 1,
  height = 54,
  widthOverride,
  fontSize = 31,
}) => {
  const w = widthOverride ?? def.width;
  const gradId = `blk-grad-${def.id}`;
  return (
    <g
      transform={`translate(${x} ${y}) rotate(${rotation}) scale(${scaleX} ${scaleY})`}
      opacity={opacity}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={def.fill} />
          <stop offset="100%" stopColor={def.shade} />
        </linearGradient>
      </defs>
      <rect
        x={-w / 2}
        y={-height / 2}
        width={w}
        height={height}
        rx={12}
        fill={`url(#${gradId})`}
        stroke={def.border}
        strokeWidth={5.5}
      />
      <line
        x1={-w / 2 + 16}
        y1={-height / 2 + 8}
        x2={w / 2 - 16}
        y2={-height / 2 + 8}
        stroke="#FFFFFF"
        strokeOpacity={0.18}
        strokeWidth={3}
        strokeLinecap="round"
      />
      <text
        x={0}
        y={fontSize * 0.36}
        textAnchor="middle"
        fill={def.textColor}
        stroke="#10131C"
        strokeWidth={5}
        paintOrder="stroke"
        fontFamily={FONT_FAMILY}
        fontWeight={900}
        fontSize={fontSize}
        letterSpacing={1.8}
      >
        {def.id}
      </text>
    </g>
  );
};

const BurdenStack: React.FC<{
  frame: number;
  anchorX: number;
  anchorY: number;
  steppingStoneProgress?: number;
  stoneScrollX?: number;
  griefAsPlinth?: number;
  plinthX?: number;
  plinthY?: number;
}> = ({
  frame,
  anchorX,
  anchorY,
  steppingStoneProgress = 0,
  stoneScrollX = 0,
  griefAsPlinth = 0,
  plinthX = 500,
  plinthY = G - 48,
}) => {
  const blockH = 54;
  const gap = 8;
  const visible = BURDEN_DEFS.filter((d) => frame >= d.appearFrame);

  return (
    <g>
      {visible.map((def, idx) => {
        const localFrame = frame - def.appearFrame;
        const dropSpring = spring({
          frame: localFrame,
          fps: VIDEO_CONFIG.fps,
          config: { damping: 12, stiffness: 160, mass: 0.9 },
        });
        const squash = interpolate(localFrame, [0, 7, 13, 19], [1, 1.14, 0.94, 1], CLAMP);

        const swayAmp = 0.8 + idx * 0.32;
        const swayRot = Math.sin(frame * 0.08 + idx * 0.7) * swayAmp;
        const swayY = Math.cos(frame * 0.09 + idx * 0.5) * 2.5;

        const stackX = anchorX - idx * 4;
        const stackTargetY = anchorY - idx * (blockH + gap);
        const dropOffsetY = (1 - dropSpring) * -320;
        const stackY = stackTargetY + dropOffsetY + swayY;

        const stoneSlotWidth = 178;
        const isGrief = def.id === "GRIEF";
        const stoneTargetX = 120 + idx * (stoneSlotWidth + 14) - stoneScrollX;
        const stoneTargetY = G - 26;

        const t = Easing.inOut(Easing.cubic)(
          Math.max(0, Math.min(1, steppingStoneProgress))
        );

        let x = interpolate(t, [0, 1], [stackX, stoneTargetX]);
        let y = interpolate(t, [0, 1], [stackY, stoneTargetY]);
        let rot = interpolate(t, [0, 1], [swayRot, 0]);
        let widthOverride = interpolate(t, [0, 1], [def.width, stoneSlotWidth]);
        let height = interpolate(t, [0, 1], [blockH, 52]);
        let fontSize = interpolate(t, [0, 1], [31, 22]);

        if (isGrief && griefAsPlinth > 0) {
          const gT = Easing.inOut(Easing.cubic)(griefAsPlinth);
          x = interpolate(gT, [0, 1], [x, plinthX]);
          y = interpolate(gT, [0, 1], [y, plinthY]);
          rot = interpolate(gT, [0, 1], [rot, 0]);
          widthOverride = interpolate(gT, [0, 1], [widthOverride, 430]);
          height = interpolate(gT, [0, 1], [height, 96]);
          fontSize = interpolate(gT, [0, 1], [fontSize, 56]);
        }

        const fadeIn = interpolate(localFrame, [0, 5], [0, 1], CLAMP);

        return (
          <StoneBlock
            key={def.id}
            def={def}
            x={x}
            y={y}
            rotation={rot}
            scaleX={localFrame < 20 ? squash : 1}
            scaleY={localFrame < 20 ? 1 / squash : 1}
            opacity={fadeIn}
            height={height}
            widthOverride={widthOverride}
            fontSize={fontSize}
          />
        );
      })}
    </g>
  );
};

/* ============================================================================
   6. TYPOGRAPHY & SIGNAGE
============================================================================ */

const AgeIndicator: React.FC<{
  label: string;
  frame: number;
  startFrame: number;
  endFrame: number;
}> = ({ label, frame, startFrame, endFrame }) => {
  if (frame < startFrame || frame > endFrame) return null;
  const opacity = Math.min(
    interpolate(frame, [startFrame, startFrame + 14], [0, 1], CLAMP),
    interpolate(frame, [endFrame - 14, endFrame], [1, 0], CLAMP)
  );
  const yShift = interpolate(frame, [startFrame, startFrame + 18], [16, 0], CLAMP);

  return (
    <g transform={`translate(540 ${228 + yShift})`} opacity={opacity}>
      <text
        x={0}
        y={0}
        textAnchor="middle"
        fontFamily={FONT_FAMILY}
        fontWeight={900}
        fontSize={72}
        letterSpacing={5}
        fill="#FFFFFF"
        stroke="#0E121E"
        strokeWidth={10}
        paintOrder="stroke"
      >
        {label}
      </text>
    </g>
  );
};

const NarrativeCaptions: React.FC<{ frame: number }> = ({ frame }) => {
  const cue = CAPTION_CUES.find((c) => frame >= c.start && frame <= c.end);
  if (!cue) return null;

  const opacity = Math.min(
    interpolate(frame, [cue.start, cue.start + 10], [0, 1], CLAMP),
    interpolate(frame, [cue.end - 10, cue.end], [1, 0], CLAMP)
  );
  const yOffset = interpolate(frame, [cue.start, cue.start + 12], [12, 0], CLAMP);

  const isTopSub = cue.position === "top-sub";
  const isCenterHigh = cue.position === "center-high";
  const topPx = isTopSub ? 340 : isCenterHigh ? 300 : 1545;

  return (
    <div
      style={{
        position: "absolute",
        left: 72,
        right: 72,
        top: topPx + yOffset,
        opacity,
        textAlign: "center",
        fontFamily: FONT_FAMILY,
        fontWeight: 800,
        fontSize: isCenterHigh ? 48 : 38,
        lineHeight: 1.24,
        letterSpacing: 0.4,
        color: isCenterHigh ? "#FFF4D0" : "#FFFFFF",
        textShadow:
          "0 4px 18px rgba(7, 9, 18, 0.92), 0 2px 4px rgba(0, 0, 0, 0.85)",
        pointerEvents: "none",
      }}
    >
      {cue.text}
    </div>
  );
};

const WorldSign: React.FC<{
  x: number;
  y: number;
  text: string;
  width?: number;
  height?: number;
  fontSize?: number;
  bg?: string;
  color?: string;
}> = ({
  x,
  y,
  text,
  width = 250,
  height = 66,
  fontSize = 36,
  bg = "#262B3A",
  color = "#FFFFFF",
}) => (
  <g transform={`translate(${x} ${y})`}>
    <rect
      x={-width / 2}
      y={-height / 2}
      width={width}
      height={height}
      rx={8}
      fill={bg}
      stroke="#141926"
      strokeWidth={4}
    />
    <text
      x={0}
      y={fontSize * 0.35}
      textAnchor="middle"
      fontFamily={FONT_FAMILY}
      fontWeight={900}
      fontSize={fontSize}
      letterSpacing={3}
      fill={color}
    >
      {text}
    </text>
  </g>
);

/* ============================================================================
   7. ENVIRONMENTS (ALL 9 SCENES)
============================================================================ */

const GroundPlane: React.FC<{
  id: string;
  wetReflect?: number;
  tintTop?: string;
  tintBottom?: string;
}> = ({
  id,
  wetReflect = 0,
  tintTop = PALETTE.roadUpper,
  tintBottom = PALETTE.roadLower,
}) => (
  <g>
    <defs>
      <linearGradient id={`road-${id}`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={tintTop} />
        <stop offset="100%" stopColor={tintBottom} />
      </linearGradient>
    </defs>
    <rect x={-400} y={G} width={1880} height={620} fill={`url(#road-${id})`} />
    <line x1={-400} y1={G} x2={1480} y2={G} stroke={PALETTE.roadTop} strokeWidth={5} />
    {wetReflect > 0 && (
      <g opacity={wetReflect}>
        <ellipse cx={300} cy={G + 46} rx={170} ry={18} fill="#7B8EB8" opacity={0.18} />
        <ellipse cx={740} cy={G + 68} rx={210} ry={22} fill="#8FA3CC" opacity={0.14} />
        <line x1={80} y1={G + 36} x2={480} y2={G + 36} stroke="#B8C9EC" strokeOpacity={0.16} strokeWidth={3} />
        <line x1={580} y1={G + 92} x2={980} y2={G + 92} stroke="#B8C9EC" strokeOpacity={0.12} strokeWidth={3} />
      </g>
    )}
  </g>
);

const WindowGrid: React.FC<{
  x: number;
  y: number;
  cols: number;
  rows: number;
  w: number;
  h: number;
  gapX: number;
  gapY: number;
  seed: number;
  litColor?: string;
  darkColor?: string;
}> = ({
  x,
  y,
  cols,
  rows,
  w,
  h,
  gapX,
  gapY,
  seed,
  litColor = "#D4BA74",
  darkColor = "#1F2434",
}) => (
  <g>
    {Array.from({ length: rows }, (_, r) =>
      Array.from({ length: cols }, (_, c) => {
        const lit = seededRandom(seed + r * 31 + c * 17) > 0.56;
        return (
          <rect
            key={`${r}-${c}`}
            x={x + c * (w + gapX)}
            y={y + r * (h + gapY)}
            width={w}
            height={h}
            rx={3}
            fill={lit ? litColor : darkColor}
            opacity={lit ? 0.58 : 0.72}
          />
        );
      })
    )}
  </g>
);

const OpeningCityScene: React.FC = () => (
  <g>
    <rect x={-120} y={820} width={220} height={G - 820} fill="#1B2031" />
    <rect x={90} y={660} width={250} height={G - 660} fill="#212639" />
    <rect x={360} y={760} width={210} height={G - 760} fill="#1A1F2F" />
    <rect x={590} y={610} width={260} height={G - 610} fill="#22283C" />
    <rect x={870} y={740} width={290} height={G - 740} fill="#1C2133" />
    <WindowGrid x={125} y={705} cols={4} rows={8} w={30} h={42} gapX={18} gapY={22} seed={11} />
    <WindowGrid x={628} y={655} cols={4} rows={9} w={30} h={42} gapX={18} gapY={22} seed={41} />
    <GroundPlane id="open" />
    <StreetLamp id="open-l" x={230} baseY={G} height={630} armDir={1} beamWidth={420} intensity={1.1} />
  </g>
);

const SchoolScene: React.FC<{ frame: number; localFrame: number }> = ({
  frame,
  localFrame,
}) => {
  const teddyDrop = interpolate(localFrame, [0, 38, 52], [0, 0, 1], CLAMP);
  const laughBob = Math.sin(frame * 0.25) * 4;
  return (
    <g>
      <rect x={60} y={860} width={960} height={G - 860} fill="#2C3042" stroke="#181C29" strokeWidth={4} />
      <rect x={370} y={610} width={340} height={G - 610} fill="#363B50" stroke="#181C29" strokeWidth={4} />
      <polygon points="340,610 540,510 740,610" fill="#2A2E40" stroke="#181C29" strokeWidth={4} />

      <circle cx={540} cy={692} r={54} fill="#F2F0E8" stroke="#1B1F2E" strokeWidth={6} />
      <line x1={540} y1={692} x2={540} y2={656} stroke="#1B1F2E" strokeWidth={6} strokeLinecap="round" />
      <line x1={540} y1={692} x2={568} y2={708} stroke="#1B1F2E" strokeWidth={5} strokeLinecap="round" />

      <WorldSign x={540} y={806} text="SCHOOL" width={270} height={66} fontSize={40} />

      <line x1={146} y1={600} x2={146} y2={860} stroke="#5B637A" strokeWidth={7} />
      <path
        d={`M 146 606 L 236 ${624 + Math.sin(frame * 0.14) * 5} L 146 648 Z`}
        fill="#D63B3F"
        stroke="#181C29"
        strokeWidth={3.5}
      />

      <WindowGrid x={112} y={960} cols={3} rows={2} w={60} h={94} gapX={24} gapY={42} seed={3} litColor="#E2BE68" />
      <WindowGrid x={752} y={960} cols={3} rows={2} w={60} h={94} gapX={24} gapY={42} seed={9} litColor="#E2BE68" />
      <rect x={486} y={1140} width={108} height={G - 1140} rx={8} fill="#1E2230" />

      <GroundPlane id="school" />
      <StreetLamp id="school-l" x={338} baseY={G} height={650} armDir={1} beamWidth={420} intensity={1.15} />

      <SideCharacter x={198} y={G} scale={0.94} shirtColor="#4F5CA8" pantsColor="#272B36" hairType="spiky" pose="point" frame={frame} />
      <SideCharacter x={308} y={G} scale={1.0} shirtColor="#C83236" pantsColor="#272B36" hairType="cap" pose={teddyDrop < 0.5 ? "holdUp" : "point"} frame={frame} />

      <g
        transform={`translate(${interpolate(teddyDrop, [0, 1], [326, 366])} ${interpolate(
          teddyDrop,
          [0, 1],
          [G - 322, G - 18]
        )}) rotate(${teddyDrop * 72}) scale(${1 - teddyDrop * 0.1})`}
      >
        <circle cx={-12} cy={-26} r={7} fill="#D99B4E" stroke="#181C29" strokeWidth={3} />
        <circle cx={12} cy={-26} r={7} fill="#D99B4E" stroke="#181C29" strokeWidth={3} />
        <circle cx={0} cy={-14} r={14} fill="#E6AC5E" stroke="#181C29" strokeWidth={3} />
        <ellipse cx={0} cy={4} rx={13} ry={14} fill="#D99B4E" stroke="#181C29" strokeWidth={3} />
      </g>

      <SideCharacter x={835} y={G} scale={0.95} facing={-1} shirtColor="#3D6F8A" pantsColor="#272B36" hairType="short" pose="point" frame={frame} />
      <SideCharacter x={948} y={G} scale={0.93} facing={-1} shirtColor="#8E7A48" pantsColor="#272B36" hairType="long" hairColor="#5E3E29" pose="point" frame={frame} />

      <text x={230} y={G - 360 + laughBob} textAnchor="middle" fontFamily={FONT_FAMILY} fontWeight={900} fontSize={36} fill="#FFFFFF" stroke="#10131C" strokeWidth={6} paintOrder="stroke">
        HA HA
      </text>
      <text x={895} y={G - 350 - laughBob} textAnchor="middle" fontFamily={FONT_FAMILY} fontWeight={900} fontSize={36} fill="#FFFFFF" stroke="#10131C" strokeWidth={6} paintOrder="stroke">
        HA HA
      </text>
    </g>
  );
};

const TeenStreetScene: React.FC<{ frame: number; localFrame: number }> = ({
  frame,
  localFrame,
}) => {
  const split = interpolate(localFrame, [95, 130], [0, 1], CLAMP);
  const carDriveX = interpolate(localFrame, [52, 92, 140, 235], [1220, 740, 740, 1340], CLAMP);
  const girlX = interpolate(localFrame, [0, 108, 140, 235], [568, 568, 692, 1292], CLAMP);
  const heartBreak = interpolate(localFrame, [118, 145], [0, 1], CLAMP);

  return (
    <g>
      <path d="M -80 1120 Q 260 960 580 1090 T 1220 1040 L 1220 1420 L -80 1420 Z" fill="#2A2438" />
      <circle cx={140} cy={1040} r={145} fill="#25283A" />
      <circle cx={960} cy={1020} r={160} fill="#282B3E" />

      <path d="M 10 920 Q 540 1060 1070 890" fill="none" stroke="#3B3A4E" strokeWidth={3} />
      {Array.from({ length: 12 }, (_, i) => {
        const t = i / 11;
        const bx = 10 + t * 1060;
        const by = 920 + Math.sin(t * Math.PI) * 78;
        return (
          <g key={i}>
            <circle cx={bx} cy={by} r={16} fill="#FFD58E" opacity={0.18} />
            <circle cx={bx} cy={by} r={5} fill="#FFF2C9" />
          </g>
        );
      })}

      <GroundPlane id="teen" tintTop="#303244" tintBottom="#1C1E2B" />
      <StreetLamp id="teen-l" x={230} baseY={G} height={630} armDir={1} beamWidth={400} intensity={1.05} />
      <StreetLamp id="teen-r" x={950} baseY={G} height={600} armDir={-1} beamWidth={340} intensity={0.85} />

      <SideCharacter
        x={girlX}
        y={localFrame > 135 ? G - 108 : G}
        scale={0.94}
        facing={split > 0.3 ? 1 : -1}
        shirtColor="#DE5D96"
        pantsColor="#314474"
        hairType="long"
        hairColor="#5D3A24"
        pose={localFrame > 135 ? "stand" : "walk"}
        frame={frame}
      />

      <g transform={`translate(${carDriveX} ${G - 22})`}>
        <SideCharacter
          x={58}
          y={-78}
          scale={0.94}
          facing={-1}
          shirtColor="#EFE7D2"
          pantsColor="#EFE7D2"
          hairType="cap"
          glasses="shades"
          pose={localFrame < 135 ? "point" : "stand"}
          frame={frame}
        />
        <rect x={-165} y={-88} width={330} height={82} rx={26} fill="#D9323A" stroke={PALETTE.outline} strokeWidth={5.5} />
        <path d="M 105 -88 L 155 -126" stroke="#C5DCE8" strokeWidth={7} strokeLinecap="round" />
        <circle cx={-92} cy={-2} r={34} fill="#252A36" stroke={PALETTE.outline} strokeWidth={5} />
        <circle cx={-92} cy={-2} r={14} fill="#B8C0D0" />
        <circle cx={96} cy={-2} r={34} fill="#252A36" stroke={PALETTE.outline} strokeWidth={5} />
        <circle cx={96} cy={-2} r={14} fill="#B8C0D0" />
      </g>

      <g transform={`translate(560 880) scale(${1 + Math.sin(frame * 0.12) * 0.04})`}>
        {heartBreak < 0.2 ? (
          <path
            d="M 0 36 C -48 2 -68 -40 -34 -60 C -14 -72 0 -54 0 -46 C 0 -54 14 -72 34 -60 C 68 -40 48 2 0 36 Z"
            fill="#E86599"
            stroke="#161926"
            strokeWidth={5}
          />
        ) : (
          <g>
            <g transform={`translate(${-heartBreak * 18} ${heartBreak * 10}) rotate(${-heartBreak * 18})`}>
              <path
                d="M 0 36 C -48 2 -68 -40 -34 -60 C -14 -72 0 -54 0 -46 L -10 -18 L 8 4 Z"
                fill="#808798"
                stroke="#161926"
                strokeWidth={5}
              />
            </g>
            <g transform={`translate(${heartBreak * 18} ${heartBreak * 10}) rotate(${heartBreak * 18})`}>
              <path
                d="M 0 36 L 8 4 L -10 -18 L 0 -46 C 0 -54 14 -72 34 -60 C 68 -40 48 2 0 36 Z"
                fill="#6C7385"
                stroke="#161926"
                strokeWidth={5}
              />
            </g>
          </g>
        )}
      </g>
      {localFrame < 95 && (
        <text x={560} y={974} textAnchor="middle" fontFamily={FONT_FAMILY} fontWeight={900} fontSize={36} letterSpacing={2} fill="#FFFFFF" stroke="#10131C" strokeWidth={6} paintOrder="stroke">
          FIRST LOVE
        </text>
      )}
    </g>
  );
};

const CorporateCityScene: React.FC<{ frame: number; localFrame: number }> = ({
  frame,
  localFrame,
}) => {
  const resumeToss = interpolate(localFrame, [115, 160], [0, 1], CLAMP);
  const resumeX = interpolate(resumeToss, [0, 1], [595, 512]);
  const resumeY = interpolate(resumeToss, [0, 0.5, 1], [1160, 1110, 1295]);

  return (
    <g>
      <rect x={-40} y={560} width={220} height={G - 560} fill="#1B2133" />
      <rect x={890} y={500} width={240} height={G - 500} fill="#1B2133" />
      <rect x={165} y={480} width={750} height={G - 480} fill="#252C42" stroke="#141826" strokeWidth={4} />
      <WindowGrid x={210} y={640} cols={7} rows={8} w={68} h={58} gapX={24} gapY={26} seed={27} litColor="#8FA3C9" />
      <WorldSign x={540} y={560} text="HIRING" width={310} height={74} fontSize={44} bg="#1E2438" />

      <GroundPlane id="corp" />
      <StreetLamp id="corp-l" x={112} baseY={G} height={630} armDir={1} beamWidth={360} intensity={0.95} />

      <polygon points="484,1296 544,1296 534,1408 494,1408" fill="#5D6475" stroke={PALETTE.outline} strokeWidth={4.5} />
      <rect x={630} y={1210} width={186} height={198} rx={6} fill="#6E4A30" stroke={PALETTE.outline} strokeWidth={5} />

      <SideCharacter x={658} y={G} scale={1.0} facing={-1} shirtColor="#324162" pantsColor="#232C44" glasses="round" pose="point" frame={frame} />
      <SideCharacter x={900 + localFrame * 0.45} y={G} scale={0.97} facing={1} shirtColor="#4E7375" pantsColor="#272D3B" hairType="short" pose="walk" frame={frame} />

      <g transform={`translate(${resumeX} ${resumeY}) rotate(${resumeToss * 38})`}>
        <rect x={-26} y={-34} width={52} height={68} rx={4} fill="#F5F7FC" stroke={PALETTE.outline} strokeWidth={3.5} />
        <line x1={-16} y1={-14} x2={16} y2={-14} stroke="#8D95A8" strokeWidth={4} />
        <line x1={-16} y1={0} x2={16} y2={0} stroke="#8D95A8" strokeWidth={4} />
        <line x1={-16} y1={14} x2={8} y2={14} stroke="#8D95A8" strokeWidth={4} />
      </g>
    </g>
  );
};

const BankDebtScene: React.FC<{ frame: number; localFrame: number }> = ({
  frame,
  localFrame,
}) => {
  const papers = useMemo(
    () =>
      Array.from({ length: 8 }, (_, i) => ({
        x: 110 + seededRandom(i + 15) * 860,
        yStart: 320 + seededRandom(i + 55) * 340,
        speed: 4.5 + seededRandom(i + 95) * 3,
        rot: (seededRandom(i + 125) - 0.5) * 50,
      })),
    []
  );
  return (
    <g>
      <rect x={-40} y={620} width={220} height={G - 620} fill="#1A2033" />
      <polygon points="105,820 540,620 975,820" fill="#2B3247" stroke="#161A28" strokeWidth={5} />
      <rect x={145} y={820} width={790} height={G - 820} fill="#23293B" stroke="#161A28" strokeWidth={5} />
      {[210, 340, 470, 600, 730, 860].map((cx) => (
        <rect key={cx} x={cx - 24} y={820} width={48} height={G - 820} fill="#343C54" stroke="#191D2C" strokeWidth={3} />
      ))}
      <WorldSign x={540} y={760} text="BANK" width={260} height={68} fontSize={44} color="#EED27E" bg="#1E2434" />

      <GroundPlane id="bank" />
      <StreetLamp id="bank-r" x={950} baseY={G} height={620} armDir={-1} beamWidth={380} intensity={0.9} />

      <SideCharacter x={768} y={G} scale={1.03} facing={-1} shirtColor="#1B1E28" pantsColor="#141720" hairType="fedora" pose="point" frame={frame} />

      {papers.map((p, i) => {
        const y = p.yStart + ((localFrame * p.speed + i * 70) % 720);
        const x = p.x + Math.sin(frame * 0.08 + i) * 26;
        return (
          <g key={i} transform={`translate(${x} ${y}) rotate(${p.rot + Math.sin(frame * 0.06 + i) * 14})`}>
            <rect x={-26} y={-32} width={52} height={64} rx={4} fill="#F4F6FB" stroke="#161A28" strokeWidth={3} />
            <rect x={-20} y={-24} width={40} height={10} fill="#D9363E" />
            <line x1={-16} y1={-4} x2={16} y2={-4} stroke="#959EB0" strokeWidth={3.5} />
            <line x1={-16} y1={8} x2={16} y2={8} stroke="#959EB0" strokeWidth={3.5} />
            <line x1={-16} y1={20} x2={6} y2={20} stroke="#959EB0" strokeWidth={3.5} />
          </g>
        );
      })}
    </g>
  );
};

const BetrayalScene: React.FC<{ frame: number; localFrame: number }> = ({
  frame,
  localFrame,
}) => {
  const walkAway = interpolate(localFrame, [24, 175], [0, 390], CLAMP);
  return (
    <g>
      <rect x={40} y={640} width={220} height={G - 640} fill="#191E30" />
      <rect x={280} y={540} width={240} height={G - 540} fill="#1E253A" />
      <rect x={560} y={680} width={230} height={G - 680} fill="#181D2E" />
      <rect x={820} y={560} width={240} height={G - 560} fill="#20283E" />
      <WindowGrid x={315} y={600} cols={3} rows={6} w={42} h={52} gapX={20} gapY={28} seed={63} litColor="#6E998E" />

      <GroundPlane id="betrayal" tintTop="#262E3D" tintBottom="#161A26" />
      <StreetLamp id="betrayal-l" x={230} baseY={G} height={630} armDir={1} beamWidth={400} color="#A6DFCE" intensity={0.85} />

      <SideCharacter
        x={600 + walkAway}
        y={G}
        scale={1.0}
        facing={1}
        shirtColor="#4F8A73"
        pantsColor="#262C38"
        hairType="short"
        pose={localFrame > 24 ? "walk" : "stand"}
        frame={frame}
      />
    </g>
  );
};

const HospitalScene: React.FC<{ frame: number }> = ({ frame }) => {
  const pulseX = (frame * 6) % 210;
  return (
    <g>
      <rect x={160} y={580} width={780} height={G - 580} fill="#20263A" stroke="#141826" strokeWidth={4} />
      <WindowGrid x={198} y={840} cols={3} rows={5} w={56} h={72} gapX={22} gapY={30} seed={81} litColor="#B3A873" />
      <WindowGrid x={702} y={840} cols={3} rows={5} w={56} h={72} gapX={22} gapY={30} seed={92} litColor="#B3A873" />

      <rect x={494} y={640} width={92} height={92} rx={12} fill="#F2F4F8" stroke="#141826" strokeWidth={4} />
      <rect x={528} y={656} width={24} height={60} rx={3} fill="#D9363E" />
      <rect x={510} y={674} width={60} height={24} rx={3} fill="#D9363E" />
      <WorldSign x={540} y={784} text="HOSPITAL" width={310} height={68} fontSize={40} bg="#1A2030" />

      <GroundPlane id="hosp" tintTop="#262C3D" tintBottom="#161A26" />

      <line x1={942} y1={1080} x2={942} y2={G} stroke="#50586E" strokeWidth={9} />
      <rect x={834} y={962} width={216} height={134} rx={14} fill="#141D22" stroke="#36424C" strokeWidth={6} />
      <circle cx={862} cy={986} r={6} fill="#3EE07A" opacity={0.5 + 0.5 * Math.sin(frame * 0.25)} />
      <circle cx={884} cy={986} r={6} fill="#E24B4B" opacity={0.45 + 0.55 * Math.cos(frame * 0.25)} />
      <path
        d="M 852 1036 L 892 1036 L 908 1002 L 928 1068 L 946 1020 L 964 1036 L 1032 1036"
        fill="none"
        stroke="#3EE07A"
        strokeWidth={6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <rect x={852 + pulseX * 0.8} y={992} width={16} height={86} fill="#141D22" opacity={0.65} />

      <g transform={`translate(565 ${G})`}>
        <rect x={-168} y={-114} width={356} height={24} rx={6} fill="#BFC6D6" stroke={PALETTE.outline} strokeWidth={4.5} />
        <line x1={-152} y1={-90} x2={-152} y2={0} stroke="#697184" strokeWidth={10} />
        <line x1={164} y1={-90} x2={164} y2={0} stroke="#697184" strokeWidth={10} />
        <polygon points="104,-114 196,-196 206,-184 126,-114" fill="#BFC6D6" stroke={PALETTE.outline} strokeWidth={4} />
        <circle cx={142} cy={-204} r={28} fill={PALETTE.bodyFront} stroke={PALETTE.outline} strokeWidth={5} />
        <circle cx={170} cy={-216} r={14} fill="#898D9A" stroke={PALETTE.outline} strokeWidth={4.5} />
        <path d="M 118 -208 C 122 -236 158 -236 168 -210 C 148 -216 132 -214 118 -208 Z" fill="#898D9A" stroke={PALETTE.outline} strokeWidth={4} />
        <path d="M 122 -180 L -24 -128" stroke="#AED2EE" strokeWidth={24} strokeLinecap="round" />
        <rect x={-148} y={-154} width={220} height={58} rx={18} fill="#5C8BB8" stroke={PALETTE.outline} strokeWidth={5} />
      </g>
      <text x={688} y={1142} textAnchor="middle" fontFamily={FONT_FAMILY} fontWeight={900} fontSize={38} letterSpacing={2} fill="#FFF3D2" stroke="#10131C" strokeWidth={6} paintOrder="stroke">
        MOM
      </text>
    </g>
  );
};

const RainyMountainsScene: React.FC = () => (
  <g>
    <path d="M -80 1180 L 210 880 L 490 1120 L 790 840 L 1180 1160 L 1180 1440 L -80 1440 Z" fill="#231F35" />
    <path d="M -100 1280 L 140 1040 L 440 1220 L 710 990 L 1160 1280 L 1160 1440 L -100 1440 Z" fill="#2D2844" />
    <rect x={-80} y={1220} width={1240} height={190} fill="#7B7FA6" opacity={0.14} />
    <GroundPlane id="rain" wetReflect={0.95} tintTop="#2F3449" tintBottom="#1B1E2B" />
  </g>
);

const SunsetScene: React.FC<{
  frame: number;
  glowProgress: number;
  showAnchor: boolean;
}> = ({ frame, glowProgress, showAnchor }) => (
  <g>
    <defs>
      <radialGradient id="sun-bloom" cx="50%" cy="62%" r="58%">
        <stop offset="0%" stopColor="#FFF7D6" stopOpacity={0.95 * glowProgress} />
        <stop offset="32%" stopColor="#FFC872" stopOpacity={0.58 * glowProgress} />
        <stop offset="70%" stopColor="#9E5B6B" stopOpacity={0.22 * glowProgress} />
        <stop offset="100%" stopColor="#1B1928" stopOpacity={0} />
      </radialGradient>
      <radialGradient id="mentor-aura" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#FFF6C9" stopOpacity={0.95} />
        <stop offset="45%" stopColor="#FFD27A" stopOpacity={0.42} />
        <stop offset="100%" stopColor="#FFD27A" stopOpacity={0} />
      </radialGradient>
    </defs>

    <rect x={-100} y={0} width={1280} height={1500} fill="url(#sun-bloom)" />
    <path d="M -80 1200 Q 260 940 580 1120 T 1180 1040 L 1180 1460 L -80 1460 Z" fill="#3C2D46" opacity={0.75} />
    <path d="M -80 1290 Q 320 1120 680 1230 T 1180 1180 L 1180 1460 L -80 1460 Z" fill="#2A2236" opacity={0.88} />

    <g opacity={0.14 * glowProgress}>
      <polygon points="540,1040 160,120 340,120" fill="#FFE6A8" />
      <polygon points="540,1040 460,60 640,60" fill="#FFE6A8" />
      <polygon points="540,1040 760,120 940,120" fill="#FFE6A8" />
    </g>

    <GroundPlane id="sunset" tintTop="#3B3646" tintBottom="#1E1A26" />

    {showAnchor && (
      <g opacity={glowProgress}>
        <circle cx={400} cy={G - 270} r={220} fill="url(#mentor-aura)" />
        <SideCharacter
          x={380}
          y={G - 94}
          scale={1.0}
          facing={1}
          shirtColor="#FFF4BE"
          pantsColor="#FFF4BE"
          headColor="#FFF8DB"
          outlineColor="#E3B146"
          hairType="bun"
          hairColor="#FFE28F"
          isDress
          pose="reachBoth"
          frame={frame}
        />
        <text x={380} y={G - 436} textAnchor="middle" fontFamily={FONT_FAMILY} fontWeight={900} fontSize={42} letterSpacing={3} fill="#FFF6D6" stroke="#4A3418" strokeWidth={7} paintOrder="stroke">
          MOM
        </text>
      </g>
    )}
  </g>
);

/* ============================================================================
   8. MAIN COMPOSITION
============================================================================ */

export interface OneDayShortProps {
  /** Optional audio filename placed inside /public (e.g. "voiceover.mp3") */
  audioSrc?: string;
}

const skyColorsForFrame = (frame: number): [string, string, string] => {
  if (frame < SCENES.teen.start) return ["#111320", "#1F2235", "#352F47"];
  if (frame < SCENES.corporate.start) return ["#191629", "#3B2F4A", "#9B6D68"];
  if (frame < SCENES.hospital.start) return ["#111424", "#1B2136", "#2B3249"];
  if (frame < SCENES.rain.start) return ["#101322", "#181E31", "#252B42"];
  if (frame < SCENES.transform.start) return ["#16142A", "#2A2444", "#4A4366"];
  return ["#1F1A34", "#5F3952", "#D6935E"];
};

const fadeWindow = (
  frame: number,
  start: number,
  end: number,
  pad = 12
): number => {
  if (frame < start - pad || frame > end + pad) return 0;
  return Math.min(
    interpolate(frame, [start - pad, start + pad], [0, 1], CLAMP),
    interpolate(frame, [end - pad, end + pad], [1, 0], CLAMP)
  );
};

export const OneDayShort: React.FC<OneDayShortProps> = ({ audioSrc }) => {
  const frame = useCurrentFrame();
  const [skyTop, skyMid, skyBottom] = skyColorsForFrame(frame);

  const shakePower = BURDEN_DEFS.reduce((acc, b) => {
    const dt = frame - b.appearFrame;
    if (dt >= 0 && dt < 12) return Math.max(acc, (1 - dt / 12) * 5.5);
    return acc;
  }, 0);
  const shakeX = shakePower > 0 ? Math.sin(frame * 2.7) * shakePower : 0;
  const shakeY = shakePower > 0 ? Math.cos(frame * 3.1) * shakePower : 0;

  const camZoom =
    frame >= SCENES.rain.start && frame < SCENES.transform.start
      ? interpolate(frame, [SCENES.rain.start, SCENES.transform.start], [1.0, 1.08], CLAMP)
      : frame >= SCENES.sunset.start
        ? interpolate(frame, [SCENES.sunset.start, SCENES.sunset.end], [1.04, 1.0], CLAMP)
        : 1 + Math.sin(frame * 0.012) * 0.018;

  const camX =
    frame >= SCENES.transform.start
      ? interpolate(frame, [SCENES.transform.start, SCENES.sunset.end], [-18, 22], CLAMP)
      : 0;

  let age: AgeStage = "adult";
  let pose: ProtagonistPose = "walking";
  let heroX = 520;
  let heroY = G;
  let heroScale = 1.14;
  let walkSpeed = 1;
  let customArmReach: { x: number; y: number } | undefined;
  let overrideSpineDeg: number | undefined;

  if (frame < SCENES.school.start) {
    age = "adult";
    pose = "walking";
    heroX = interpolate(frame, [0, SCENES.school.start], [320, 520], CLAMP);
  } else if (frame < SCENES.teen.start) {
    const lf = frame - SCENES.school.start;
    age = "child";
    heroScale = 1.24;
    heroX = 530;
    pose = lf < 45 ? "sitting" : lf < 120 ? "kneeling" : "lookingDown";
  } else if (frame < SCENES.corporate.start) {
    const lf = frame - SCENES.teen.start;
    age = "teen";
    heroX = interpolate(lf, [0, 80], [360, 448], CLAMP);
    pose = lf < 80 ? "walking" : lf < 125 ? "standing" : "turning";
    if (lf >= 120) customArmReach = { x: 84, y: -196 };
  } else if (frame < SCENES.bank.start) {
    const lf = frame - SCENES.corporate.start;
    age = "adult";
    heroX = interpolate(lf, [0, 80], [260, 392], CLAMP);
    pose = lf < 80 ? "walking" : lf < 150 ? "standing" : "lookingDown";
    if (lf >= 80 && lf < 125) customArmReach = { x: 88, y: -206 };
  } else if (frame < SCENES.betrayal.start) {
    const lf = frame - SCENES.bank.start;
    age = "adult";
    heroX = interpolate(lf, [0, 120], [350, 446], CLAMP);
    pose = lf < 110 ? "walking" : "exhausted";
  } else if (frame < SCENES.hospital.start) {
    const lf = frame - SCENES.betrayal.start;
    age = "mature";
    heroX = 430;
    pose = lf < 60 ? "turning" : "lookingDown";
  } else if (frame < SCENES.rain.start) {
    age = "older";
    heroX = 368;
    pose = "standing";
    customArmReach = { x: 86, y: -172 };
  } else if (frame < SCENES.transform.start) {
    const lf = frame - SCENES.rain.start;
    age = "older";
    heroX = interpolate(lf, [0, 120], [360, 560], CLAMP);
    pose = lf < 28 ? "lookingDown" : "walking";
    heroY = G - 52;
    walkSpeed = 0.85;
    overrideSpineDeg = interpolate(lf, [0, 48], [26, 6], CLAMP);
  } else if (frame < SCENES.sunset.start) {
    const lf = frame - SCENES.transform.start;
    age = "older";
    heroX = interpolate(lf, [0, 90], [560, 620], CLAMP);
    heroY = G - 94;
    pose = "lookingUp";
    overrideSpineDeg = 0;
  } else {
    const lf = frame - SCENES.sunset.start;
    age = "older";
    heroX = interpolate(lf, [0, 60], [620, 740], CLAMP);
    heroY = G;
    pose = "horizonWalk";
    walkSpeed = 0.72;
    overrideSpineDeg = 0;
  }

  const carriedCount = BURDEN_DEFS.filter((b) => frame >= b.appearFrame).length;

  const steppingStoneProgress = interpolate(
    frame,
    [SCENES.rain.start - 10, SCENES.rain.start + 34],
    [0, 1],
    { ...CLAMP, easing: Easing.inOut(Easing.cubic) }
  );
  const stoneScrollX = interpolate(
    frame,
    [SCENES.rain.start + 20, SCENES.transform.start],
    [0, 420],
    CLAMP
  );
  const griefAsPlinth = interpolate(
    frame,
    [SCENES.transform.start - 12, SCENES.transform.start + 24],
    [0, 1],
    { ...CLAMP, easing: Easing.inOut(Easing.cubic) }
  );
  const stackOpacity = interpolate(
    frame,
    [SCENES.sunset.start - 4, SCENES.sunset.start + 24],
    [1, 0],
    CLAMP
  );
  const goldenGlow = interpolate(
    frame,
    [SCENES.transform.start - 6, SCENES.transform.start + 36],
    [0, 1],
    CLAMP
  );

  return (
    <AbsoluteFill style={{ backgroundColor: "#101320", overflow: "hidden" }}>
      {audioSrc && <Audio src={staticFile(audioSrc)} />}

      <svg
        viewBox={`0 0 ${VIDEO_CONFIG.width} ${VIDEO_CONFIG.height}`}
        width={VIDEO_CONFIG.width}
        height={VIDEO_CONFIG.height}
        style={{ width: "100%", height: "100%", display: "block" }}
      >
        <defs>
          <linearGradient id="master-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={skyTop} />
            <stop offset="56%" stopColor={skyMid} />
            <stop offset="100%" stopColor={skyBottom} />
          </linearGradient>
        </defs>

        <rect x={0} y={0} width={VIDEO_CONFIG.width} height={VIDEO_CONFIG.height} fill="url(#master-sky)" />
        <StarField frame={frame} opacity={frame >= SCENES.transform.start ? 0.35 : 0.72} />

        <Camera x={camX} zoom={camZoom} shakeX={shakeX} shakeY={shakeY}>
          {fadeWindow(frame, SCENES.opening.start, SCENES.opening.end) > 0 && (
            <g opacity={fadeWindow(frame, SCENES.opening.start, SCENES.opening.end)}>
              <OpeningCityScene />
            </g>
          )}
          {fadeWindow(frame, SCENES.school.start, SCENES.school.end) > 0 && (
            <g opacity={fadeWindow(frame, SCENES.school.start, SCENES.school.end)}>
              <SchoolScene frame={frame} localFrame={frame - SCENES.school.start} />
            </g>
          )}
          {fadeWindow(frame, SCENES.teen.start, SCENES.teen.end) > 0 && (
            <g opacity={fadeWindow(frame, SCENES.teen.start, SCENES.teen.end)}>
              <TeenStreetScene frame={frame} localFrame={frame - SCENES.teen.start} />
            </g>
          )}
          {fadeWindow(frame, SCENES.corporate.start, SCENES.corporate.end) > 0 && (
            <g opacity={fadeWindow(frame, SCENES.corporate.start, SCENES.corporate.end)}>
              <CorporateCityScene frame={frame} localFrame={frame - SCENES.corporate.start} />
            </g>
          )}
          {fadeWindow(frame, SCENES.bank.start, SCENES.bank.end) > 0 && (
            <g opacity={fadeWindow(frame, SCENES.bank.start, SCENES.bank.end)}>
              <BankDebtScene frame={frame} localFrame={frame - SCENES.bank.start} />
            </g>
          )}
          {fadeWindow(frame, SCENES.betrayal.start, SCENES.betrayal.end) > 0 && (
            <g opacity={fadeWindow(frame, SCENES.betrayal.start, SCENES.betrayal.end)}>
              <BetrayalScene frame={frame} localFrame={frame - SCENES.betrayal.start} />
            </g>
          )}
          {fadeWindow(frame, SCENES.hospital.start, SCENES.hospital.end) > 0 && (
            <g opacity={fadeWindow(frame, SCENES.hospital.start, SCENES.hospital.end)}>
              <HospitalScene frame={frame} />
            </g>
          )}
          {fadeWindow(frame, SCENES.rain.start, SCENES.rain.end) > 0 && (
            <g opacity={fadeWindow(frame, SCENES.rain.start, SCENES.rain.end)}>
              <RainyMountainsScene />
            </g>
          )}
          {frame >= SCENES.transform.start - 14 && (
            <g opacity={fadeWindow(frame, SCENES.transform.start, SCENES.sunset.end + 30)}>
              <SunsetScene
                frame={frame}
                glowProgress={goldenGlow}
                showAnchor={frame >= SCENES.transform.start}
              />
            </g>
          )}

          <g opacity={stackOpacity}>
            <BurdenStack
              frame={frame}
              anchorX={heroX - (age === "child" ? 132 : 162)}
              anchorY={heroY - (age === "child" ? 168 : 262)}
              steppingStoneProgress={steppingStoneProgress}
              stoneScrollX={stoneScrollX}
              griefAsPlinth={griefAsPlinth}
              plinthX={500}
              plinthY={G - 48}
            />
          </g>

          <Protagonist
            x={heroX}
            y={heroY}
            frame={frame}
            pose={pose}
            age={age}
            facing={1}
            scale={heroScale}
            walkSpeed={walkSpeed}
            burdenCount={frame < SCENES.rain.start ? carriedCount : 0}
            customArmReach={customArmReach}
            overrideSpineDeg={overrideSpineDeg}
          />

          {frame >= SCENES.rain.start - 6 && frame < SCENES.transform.start + 12 && (
            <RainParticles
              frame={frame}
              opacity={interpolate(
                frame,
                [
                  SCENES.rain.start - 6,
                  SCENES.rain.start + 16,
                  SCENES.transform.start - 6,
                  SCENES.transform.start + 12,
                ],
                [0, 0.72, 0.72, 0],
                CLAMP
              )}
            />
          )}
          {frame < SCENES.rain.start && (
            <FloatingParticles frame={frame} color="#CFD8EE" opacity={0.22} count={22} riseSpeed={0.55} />
          )}
          {frame >= SCENES.transform.start - 8 && (
            <FloatingParticles frame={frame} color="#FFE599" opacity={goldenGlow * 0.9} count={52} riseSpeed={2.1} />
          )}
        </Camera>

        <AgeIndicator label="AGE 7" frame={frame} startFrame={SCENES.school.start} endFrame={SCENES.school.end} />
        <AgeIndicator label="AGE 16" frame={frame} startFrame={SCENES.teen.start} endFrame={SCENES.teen.end} />
        <AgeIndicator label="AGE 22" frame={frame} startFrame={SCENES.corporate.start} endFrame={SCENES.corporate.end} />
        <AgeIndicator label="AGE 29" frame={frame} startFrame={SCENES.bank.start} endFrame={SCENES.bank.end} />
        <AgeIndicator label="AGE 34" frame={frame} startFrame={SCENES.betrayal.start} endFrame={SCENES.betrayal.end} />
        <AgeIndicator label="AGE 41" frame={frame} startFrame={SCENES.hospital.start} endFrame={SCENES.hospital.end} />

        <rect
          x={0}
          y={0}
          width={VIDEO_CONFIG.width}
          height={VIDEO_CONFIG.height}
          fill="#0B0912"
          opacity={interpolate(
            frame,
            [VIDEO_CONFIG.durationInFrames - 22, VIDEO_CONFIG.durationInFrames],
            [0, 0.55],
            CLAMP
          )}
          pointerEvents="none"
        />
      </svg>

      <NarrativeCaptions frame={frame} />
    </AbsoluteFill>
  );
};

/* ============================================================================
   9. REMOTION ROOT & REGISTRATION
============================================================================ */

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="OneDayShort"
      component={OneDayShort}
      durationInFrames={VIDEO_CONFIG.durationInFrames}
      fps={VIDEO_CONFIG.fps}
      width={VIDEO_CONFIG.width}
      height={VIDEO_CONFIG.height}
      defaultProps={{
        audioSrc: undefined,
      }}
    />
  );
};

registerRoot(RemotionRoot);
