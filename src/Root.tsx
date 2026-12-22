import React from 'react';
import { Composition, staticFile } from 'remotion';
import { getAudioDurationInSeconds } from '@remotion/media-utils';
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
      calculateMetadata={async () => {
        try {
          const duration = await getAudioDurationInSeconds(staticFile('audio.mp3'));
          return {
            durationInFrames: Math.ceil(duration * 30),
          };
        } catch {
          return {
            durationInFrames: 300,
          };
        }
      }}
    />
  );
};
