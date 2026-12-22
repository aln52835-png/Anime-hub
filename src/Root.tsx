import React from 'react';
import { Composition } from 'remotion';
import { Scene } from './Scene';

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="MyComp"
      component={Scene}
      durationInFrames={300}
      fps={30}
      width={1080}
      height={1920}
    />
  );
};
