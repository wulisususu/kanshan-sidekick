import React from 'react';
import {Composition, Folder} from 'remotion';
import {SceneTransition} from './SceneTransition';
import stagesConfig from './stages.json';

// 每段过场 4.5 秒（135 帧 @30fps），1920×1080；不含刘看山、字幕、按钮（V1.2 KT-D18）
// 过场清单统一来自 stages.json，与前端共用同一份取景参数。
export const RemotionRoot: React.FC = () => {
  const groups = [
    {name: 'Hongshan', prefix: 'T-HS-'},
    {name: 'Qinhuai', prefix: 'T-QH-'},
  ];
  return (
    <>
      {groups.map((g) => (
        <Folder key={g.name} name={g.name}>
          {stagesConfig.transitions
            .filter((tr) => tr.id.startsWith(g.prefix))
            .map((tr) => (
              <Composition
                key={tr.id}
                id={tr.id}
                component={SceneTransition}
                durationInFrames={135}
                fps={30}
                width={1920}
                height={1080}
                defaultProps={{
                  from: tr.from,
                  to: tr.to,
                  occluder: tr.occluder,
                  exitFocus: tr.exitFocus,
                  enterFocus: tr.enterFocus,
                  dusk: 'dusk' in tr ? Boolean(tr.dusk) : false,
                }}
              />
            ))}
        </Folder>
      ))}
    </>
  );
};
