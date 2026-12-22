
import React from "react";
import {
  AbsoluteFill,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { ThreeCanvas } from "@remotion/three";

// ============================================================
// OVERTHINKER VS EXECUTOR
// 1080 x 1920 | 30 FPS | 990 frames
// ============================================================

const W = 1080;
const PANEL_H = 956;
const DURATION = 990;

const clamp = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

const smooth = (f: number, a: number, b: number) =>
  interpolate(f, [a, b], [0, 1], {
    ...clamp,
    easing: (t) => t * t * (3 - 2 * t),
  });

const rocketData = [
  {
    x: -6,
    build: 155,
    launch: 310,
    color: "#a97845",
    trim: "#63442b",
    type: 0,
  },
  {
    x: -2,
    build: 365,
    launch: 485,
    color: "#78848e",
    trim: "#c1cbd1",
    type: 1,
  },
  {
    x: 2,
    build: 510,
    launch: 625,
    color: "#b66b3c",
    trim: "#e6b16a",
    type: 2,
  },
  {
    x: 6,
    build: 640,
    launch: 785,
    color: "#f1eee5",
    trim: "#e7b94f",
    type: 3,
  },
];

// ------------------------------------------------------------
// REUSABLE 3D ENVIRONMENT
// ------------------------------------------------------------

const Floor: React.FC<{ color: string }> = ({ color }) => (
  <mesh position={[0, -0.16, 0]} receiveShadow>
    <boxGeometry args={[24, 0.3, 9]} />
    <meshStandardMaterial color={color} roughness={0.92} />
  </mesh>
);

const Wall: React.FC<{ color: string }> = ({ color }) => (
  <>
    <mesh position={[0, 3.5, -4.3]}>
      <boxGeometry args={[24, 7, 0.25]} />
      <meshStandardMaterial color={color} roughness={0.95} />
    </mesh>
    {[-10, -5, 0, 5, 10].map((x) => (
      <mesh key={x} position={[x, 3.5, -4.12]}>
        <boxGeometry args={[0.09, 7, 0.04]} />
        <meshStandardMaterial color="#343b45" />
      </mesh>
    ))}
  </>
);

const LightRig = ({ warm = false }: { warm?: boolean }) => (
  <>
    <ambientLight intensity={warm ? 0.75 : 0.42} />
    <directionalLight
      position={[-4, 9, 6]}
      intensity={warm ? 2.1 : 1.25}
      castShadow
      shadow-mapSize-width={1024}
      shadow-mapSize-height={1024}
    />
    <pointLight
      position={[0, 5, -2]}
      intensity={warm ? 1.4 : 0.35}
      color={warm ? "#ffb45c" : "#8ba9d9"}
    />
  </>
);

// ------------------------------------------------------------
// 3D STICKMAN CHARACTER
// ------------------------------------------------------------

const Limb: React.FC<{
  a: [number, number, number];
  b: [number, number, number];
  radius?: number;
}> = ({ a, b, radius = 0.105 }) => {
  const mid: [number, number, number] = [
    (a[0] + b[0]) / 2,
    (a[1] + b[1]) / 2,
    (a[2] + b[2]) / 2,
  ];

  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const length = Math.sqrt(dx * dx + dy * dy + dz * dz);

  const direction = Math.atan2(dx, dy);

  return (
    <mesh position={mid} rotation={[0, 0, -direction]} castShadow>
      <cylinderGeometry args={[radius, radius, length, 12]} />
      <meshStandardMaterial color="#17191d" roughness={0.7} />
    </mesh>
  );
};

const Stickman: React.FC<{
  frame: number;
  overthinker?: boolean;
}> = ({ frame, overthinker = false }) => {
  const frozen = overthinker ? smooth(frame, 760, 900) : 0;
  const working = overthinker ? 0 : smooth(frame, 150, 220);

  const bob = overthinker
    ? Math.sin(frame * 0.07) * 0.025
    : Math.sin(frame * 0.12) * 0.045 * working;

  const armAngle = overthinker
    ? interpolate(frame, [150, 360, 600, 810], [0.15, -0.2, 0.5, 0.75], clamp)
    : Math.sin(frame * 0.06) * 0.16;

  const headY = 2.15 + bob;
  const torsoY = 1.45 + bob;

  return (
    <group position={[0, frozen * -0.08, 1.2]}>
      {/* Head outline */}
      <mesh position={[0, headY, 0]} castShadow>
        <sphereGeometry args={[0.39, 32, 32]} />
        <meshStandardMaterial color="#15171b" roughness={0.65} />
      </mesh>
      <mesh position={[0, headY + 0.015, 0.055]}>
        <sphereGeometry args={[0.345, 32, 32]} />
        <meshStandardMaterial color="#f4f3ef" roughness={0.45} />
      </mesh>

      {/* Torso */}
      <Limb a={[0, 1.8 + bob, 0]} b={[0, 1.0 + bob, 0]} radius={0.15} />

      {/* Arms */}
      <group rotation={[0, 0, armAngle]}>
        <Limb a={[0, 1.72 + bob, 0]} b={[-0.48, 1.25 + bob, 0]} radius={0.105} />
        <Limb a={[-0.48, 1.25 + bob, 0]} b={[-0.64, 0.92 + bob, 0]} radius={0.095} />
      </group>

      <group rotation={[0, 0, -armAngle]}>
        <Limb a={[0, 1.72 + bob, 0]} b={[0.48, 1.25 + bob, 0]} radius={0.105} />
        <Limb a={[0.48, 1.25 + bob, 0]} b={[0.64, 0.92 + bob, 0]} radius={0.095} />
      </group>

      {/* Legs */}
      <Limb a={[0, 1.0 + bob, 0]} b={[-0.25, 0.35, 0]} radius={0.12} />
      <Limb a={[0, 1.0 + bob, 0]} b={[0.25, 0.35, 0]} radius={0.12} />

      {/* Feet */}
      <mesh position={[-0.32, 0.25, 0.08]} rotation={[0, 0, -0.12]}>
        <boxGeometry args={[0.42, 0.16, 0.25]} />
        <meshStandardMaterial color="#17191d" />
      </mesh>
      <mesh position={[0.32, 0.25, 0.08]} rotation={[0, 0, 0.12]}>
        <boxGeometry args={[0.42, 0.16, 0.25]} />
        <meshStandardMaterial color="#17191d" />
      </mesh>
    </group>
  );
};

// ------------------------------------------------------------
// WORKSHOP DETAILS
// ------------------------------------------------------------

const Chalkboard = () => (
  <group position={[-2.7, 2.7, -3.95]}>
    <mesh>
      <boxGeometry args={[3.4, 2.1, 0.12]} />
      <meshStandardMaterial color="#242d36" roughness={1} />
    </mesh>
    {[-0.9, -0.4, 0.1, 0.6].map((y, i) => (
      <mesh key={i} position={[-0.45, y, 0.08]}>
        <boxGeometry args={[1.7 - i * 0.2, 0.025, 0.025]} />
        <meshStandardMaterial color="#d8d8ce" />
      </mesh>
    ))}
    <mesh position={[0.85, 0.15, 0.09]}>
      <torusGeometry args={[0.35, 0.025, 8, 40]} />
      <meshStandardMaterial color="#d8d8ce" />
    </mesh>
  </group>
);

const WoodPile = () => (
  <group position={[2.7, 0.25, 1]}>
    {Array.from({ length: 7 }).map((_, i) => (
      <mesh
        key={i}
        position={[
          (i % 3) * 0.15 - 0.15,
          Math.floor(i / 3) * 0.15,
          (i % 2) * 0.22,
        ]}
        rotation={[0, 0, (i % 2 ? 0.035 : -0.025)]}
        castShadow
      >
        <boxGeometry args={[1.5, 0.12, 0.3]} />
        <meshStandardMaterial color="#a77a4d" roughness={0.95} />
      </mesh>
    ))}
  </group>
);

const Station: React.FC<{ x: number; index: number }> = ({ x, index }) => (
  <group position={[x, 0, 0]}>
    <mesh position={[0, 0.22, 0]}>
      <cylinderGeometry args={[0.85, 0.9, 0.44, 32]} />
      <meshStandardMaterial color="#343a42" metalness={0.5} roughness={0.6} />
    </mesh>
    <mesh position={[0, 0.46, 0]}>
      <cylinderGeometry args={[0.67, 0.67, 0.08, 32]} />
      <meshStandardMaterial color="#b28a53" metalness={0.55} roughness={0.4} />
    </mesh>
    <mesh position={[0, 0.53, 0]}>
      <torusGeometry args={[0.69, 0.035, 8, 40]} />
      <meshStandardMaterial
        color={index === 3 ? "#f5cb67" : "#d0a45d"}
        emissive={index === 3 ? "#9b6419" : "#000000"}
        emissiveIntensity={index === 3 ? 0.8 : 0}
      />
    </mesh>
  </group>
);

// ------------------------------------------------------------
// ROCKETS
// ------------------------------------------------------------

const Rocket: React.FC<{
  x: number;
  build: number;
  launch: number;
  color: string;
  trim: string;
  type: number;
  frame: number;
}> = ({ x, build, launch, color, trim, type, frame }) => {
  if (frame < build || frame > launch + 38) return null;

  const building = smooth(frame, build, build + 38);
  const launching = smooth(frame, launch, launch + 35);

  const y = 0.7 + launching * 13;
  const scale = building * (1 - smooth(frame, launch + 35, launch + 39));

  return (
    <group position={[x, y, 0]} scale={scale}>
      {/* Main rocket body */}
      <mesh castShadow>
        <cylinderGeometry args={[0.34, 0.34, 1.8, 32]} />
        <meshStandardMaterial
          color={color}
          metalness={type === 0 ? 0.08 : 0.72}
          roughness={type === 0 ? 0.9 : 0.28}
        />
      </mesh>

      {/* Nose cone */}
      <mesh position={[0, 1.05, 0]} castShadow>
        <coneGeometry args={[0.34, 0.62, 32]} />
        <meshStandardMaterial color={trim} metalness={0.5} roughness={0.3} />
      </mesh>

      {/* Top ring */}
      <mesh position={[0, 0.55, 0]}>
        <torusGeometry args={[0.35, 0.045, 10, 32]} />
        <meshStandardMaterial color={trim} metalness={0.65} />
      </mesh>

      {/* Fins */}
      {[0, 1, 2].map((i) => (
        <mesh
          key={i}
          position={[
            Math.cos((i * Math.PI * 2) / 3) * 0.33,
            -0.55,
            Math.sin((i * Math.PI * 2) / 3) * 0.33,
          ]}
          rotation={[0, (i * Math.PI * 2) / 3, 0]}
          castShadow
        >
          <boxGeometry args={[0.16, 0.72, 0.65]} />
          <meshStandardMaterial color={trim} metalness={0.5} roughness={0.4} />
        </mesh>
      ))}

      {/* Extra details */}
      {type >= 1 && (
        <mesh position={[0, 0, 0.345]}>
          <boxGeometry args={[0.12, 0.7, 0.025]} />
          <meshStandardMaterial color={trim} metalness={0.8} />
        </mesh>
      )}

      {type === 3 && (
        <>
          <pointLight position={[0, 0, 0]} color="#ffd66b" intensity={3} distance={4} />
          <mesh>
            <cylinderGeometry args={[0.12, 0.12, 1.3, 20]} />
            <meshStandardMaterial
              color="#fff1b6"
              emissive="#ffc34f"
              emissiveIntensity={2}
            />
          </mesh>
        </>
      )}

      {/* Launch flame */}
      {launching > 0 && (
        <group position={[0, -1.05, 0]}>
          <mesh scale={[0.24 + launching * 0.12, 1.1 + launching * 0.3, 0.24]}>
            <coneGeometry args={[0.55, 1.8, 20]} />
            <meshBasicMaterial color="#ff8a24" />
          </mesh>
          <mesh position={[0, -0.3, 0]}>
            <coneGeometry args={[0.25, 1.2, 16]} />
            <meshBasicMaterial color="#fff2a1" />
          </mesh>
        </group>
      )}
    </group>
  );
};

// ------------------------------------------------------------
// BOTTOM: EXECUTOR WORKSHOP
// ------------------------------------------------------------

const ExecutorWorld: React.FC = () => {
  const frame = useCurrentFrame();

  const cameraX = interpolate(
    frame,
    [0, 200, 350, 500, 650, 790, 850, 990],
    [-5.4, -5.4, -2.2, -2.2, 2, 5.4, 0, 0],
    clamp
  );

  const cameraFov = interpolate(frame, [810, 900, 990], [42, 60, 65], clamp);

  return (
    <>
      <color attach="background" args={["#211b18"]} />
      <LightRig warm />

      <Floor color="#554335" />
      <Wall color="#47372e" />

      {/* Ceiling beams */}
      {[-8, -4, 0, 4, 8].map((x) => (
        <mesh key={x} position={[x, 6.7, -1]}>
          <boxGeometry args={[0.18, 0.18, 7]} />
          <meshStandardMaterial color="#302720" />
        </mesh>
      ))}

      {/* Four persistent workstations */}
      {rocketData.map((r, i) => (
        <Station key={i} x={r.x} index={i} />
      ))}

      {/* Rocket debris and tools stay in the room */}
      {rocketData.map((r, i) => (
        <group key={`debris-${i}`} position={[r.x, 0.1, 1.6]}>
          {Array.from({ length: 5 }).map((_, j) => (
            <mesh
              key={j}
              position={[
                Math.sin(j * 2.2) * 0.65,
                0,
                Math.cos(j * 2.2) * 0.45,
              ]}
              rotation={[0, j * 0.7, 0.2]}
            >
              <boxGeometry args={[0.32, 0.08, 0.12]} />
              <meshStandardMaterial color="#99724c" />
            </mesh>
          ))}
        </group>
      ))}

      {rocketData.map((r, i) => (
        <Rocket key={i} {...r} frame={frame} />
      ))}

      {/* Character moves through the workshop */}
      <group
        position={[
          interpolate(frame, [0, 180, 350, 500, 650, 790, 900], [-5.5, -5.5, -2.5, -2.5, 2, 5.5, 0], clamp),
          0,
          0.9,
        ]}
      >
        <Stickman frame={frame} />
      </group>

      {/* Final trophy emblem */}
      {frame > 820 && (
        <group position={[0, 3.6, -2.5]} scale={smooth(frame, 830, 900)}>
          <mesh>
            <torusGeometry args={[0.65, 0.12, 16, 48]} />
            <meshStandardMaterial
              color="#f2c45f"
              emissive="#a56b16"
              emissiveIntensity={1.2}
              metalness={0.8}
            />
          </mesh>
          <mesh position={[0, -0.8, 0]}>
            <cylinderGeometry args={[0.38, 0.55, 0.45, 32]} />
            <meshStandardMaterial color="#dcae51" metalness={0.8} />
          </mesh>
        </group>
      )}

      {/* Camera */}
      <perspectiveCamera
        makeDefault
        position={[cameraX, 3.3, 12]}
        fov={cameraFov}
        rotation={[-0.13, 0, 0]}
      />
    </>
  );
};

// ------------------------------------------------------------
// TOP: OVERTHINKER WORKSHOP
// ------------------------------------------------------------

const OverthinkerWorld: React.FC = () => {
  const frame = useCurrentFrame();

  const boardChaos = smooth(frame, 150, 800);

  return (
    <>
      <color attach="background" args={["#273343"]} />
      <LightRig />

      <Floor color="#4b5867" />
      <Wall color="#394858" />

      <Chalkboard />
      <WoodPile />

      {/* Planning papers */}
      {Array.from({ length: 8 }).map((_, i) => (
        <mesh
          key={i}
          position={[
            -1.3 + (i % 4) * 0.55,
            0.03 + (i % 3) * 0.015,
            1.1 + Math.floor(i / 4) * 0.55,
          ]}
          rotation={[-Math.PI / 2, 0, i * 0.15]}
        >
          <boxGeometry args={[0.48, 0.36, 0.018]} />
          <meshStandardMaterial color="#e0e0d6" roughness={0.95} />
        </mesh>
      ))}

      {/* Increasingly chaotic planning lines */}
      {Array.from({ length: 12 }).map((_, i) => (
        <mesh
          key={i}
          position={[
            -2.7 + (i % 4) * 0.4,
            2.4 + Math.floor(i / 4) * 0.17,
            -3.85,
          ]}
          rotation={[0, 0, (i % 2 ? 1 : -1) * boardChaos * 0.4]}
        >
          <boxGeometry args={[0.25 + (i % 3) * 0.15, 0.025, 0.025]} />
          <meshStandardMaterial color="#e2e5dc" />
        </mesh>
      ))}

      {/* Overthinker */}
      <group position={[0, 0, 1]}>
        <Stickman frame={frame} overthinker />
      </group>

      {/* Final frozen atmosphere */}
      {frame > 760 && (
        <pointLight
          position={[0, 2.5, 2]}
          intensity={smooth(frame, 760, 900) * 0.4}
          color="#9bb4d8"
        />
      )}

      <perspectiveCamera
        makeDefault
        position={[0, 3.3, 12]}
        fov={42}
        rotation={[-0.13, 0, 0]}
      />
    </>
  );
};

// ------------------------------------------------------------
// MAIN COMPOSITION
// ------------------------------------------------------------

export const Scene: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();

  const titleOpacity = smooth(frame, 0, 20);
  const finalOpacity = smooth(frame, 900, 950);

  return (
    <AbsoluteFill style={{ backgroundColor: "#09090b" }}>
      {/* TOP PANEL */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: "100%",
          height: PANEL_H,
          overflow: "hidden",
          backgroundColor: "#273343",
        }}
      >
        <ThreeCanvas
          width={W}
          height={PANEL_H}
          camera={{ position: [0, 3.3, 12], fov: 42 }}
          shadows
          style={{ width: "100%", height: "100%" }}
        >
          <OverthinkerWorld />
        </ThreeCanvas>

        <div
          style={{
            position: "absolute",
            top: 48,
            width: "100%",
            textAlign: "center",
            fontFamily: "Arial, sans-serif",
            fontSize: 54,
            fontWeight: 1000,
            letterSpacing: 5,
            color: "#e8edf4",
            textShadow: "0 4px 15px #000",
            opacity: titleOpacity,
          }}
        >
          PERFECTIONIST
        </div>

        <div
          style={{
            position: "absolute",
            bottom: 45,
            left: 0,
            width: "100%",
            textAlign: "center",
            fontFamily: "Arial, sans-serif",
            fontSize: 27,
            fontWeight: 800,
            letterSpacing: 3,
            color: "#b9c7d8",
            textShadow: "0 3px 10px #000",
          }}
        >
          PLANNING EVERYTHING. BUILDING NOTHING.
        </div>
      </div>

      {/* DIVIDER */}
      <div
        style={{
          position: "absolute",
          top: PANEL_H,
          height: 8,
          width: "100%",
          backgroundColor: "#09090b",
          zIndex: 5,
        }}
      />

      {/* BOTTOM PANEL */}
      <div
        style={{
          position: "absolute",
          top: PANEL_H + 8,
          left: 0,
          width: "100%",
          height: PANEL_H,
          overflow: "hidden",
          backgroundColor: "#211b18",
        }}
      >
        <ThreeCanvas
          width={W}
          height={PANEL_H}
          camera={{ position: [-5, 3.3, 12], fov: 42 }}
          shadows
          style={{ width: "100%", height: "100%" }}
        >
          <ExecutorWorld />
        </ThreeCanvas>

        <div
          style={{
            position: "absolute",
            top: 48,
            width: "100%",
            textAlign: "center",
            fontFamily: "Arial, sans-serif",
            fontSize: 54,
            fontWeight: 1000,
            letterSpacing: 5,
            color: "#ffe0a6",
            textShadow: "0 4px 15px #000",
            opacity: titleOpacity,
          }}
        >
          ACTION TAKER
        </div>

        <div
          style={{
            position: "absolute",
            bottom: 45,
            left: 0,
            width: "100%",
            textAlign: "center",
            fontFamily: "Arial, sans-serif",
            fontSize: 27,
            fontWeight: 800,
            letterSpacing: 3,
            color: "#ffe0a6",
            textShadow: "0 3px 10px #000",
          }}
        >
          BUILDING. LEARNING. IMPROVING.
        </div>

        {/* Final statement */}
        {frame > 900 && (
          <div
            style={{
              position: "absolute",
              top: "43%",
              width: "100%",
              textAlign: "center",
              fontFamily: "Arial, sans-serif",
              fontSize: 47,
              fontWeight: 1000,
              color: "#fff2cf",
              textShadow: "0 4px 18px #000",
              opacity: finalOpacity,
              transform: `scale(${interpolate(frame, [900, 950], [0.8, 1], clamp)})`,
            }}
          >
            DONE BEATS PERFECT.
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};

export default Scene;
