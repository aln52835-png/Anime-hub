import React from "react";
import { Composition } from "remotion";
import * as SceneModule from "./Scene";

export const RemotionRoot: React.FC = () => {
  const config = (SceneModule as any).VIDEO_CONFIG || {};
  const durationInFrames =
    config.durationInFrames ||
    (SceneModule as any).DURATION_IN_FRAMES ||
    1680;
  const fps = config.fps || 30;
  const width = config.width || 1080;
  const height = config.height || 1920;

  const MainComponent =
    (SceneModule as any).Scene || (SceneModule as any).default;

  return (
    <Composition
      id="MyComp"
      component={MainComponent}
      durationInFrames={durationInFrames}
      fps={fps}
      width={width}
      height={height}
    />
  );
};
