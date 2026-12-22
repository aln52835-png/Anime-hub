import React from 'react';
import { ThreeCanvas } from '@remotion/three';
import { useCurrentFrame, useVideoConfig } from 'remotion';

export const Scene: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();

  return (
    <ThreeCanvas width={width} height={height} style={{ backgroundColor: '#0a0a0f' }}>
      <ambientLight intensity={0.6} />
      <directionalLight position={[5, 5, 5]} intensity={1.5} />
      <mesh rotation={[frame * 0.04, frame * 0.06, 0]}>
        <boxGeometry args={[2, 2, 2]} />
        <meshStandardMaterial color="#00f0ff" roughness={0.3} metalness={0.6} />
      </mesh>
    </ThreeCanvas>
  );
};
