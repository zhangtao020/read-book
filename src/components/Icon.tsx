import React from 'react';
import Svg, { Circle, Line, Path } from 'react-native-svg';

export type IconName =
  | 'shelf'
  | 'search'
  | 'user'
  | 'back'
  | 'toc'
  | 'download'
  | 'upload'
  | 'close'
  | 'sun'
  | 'moon'
  | 'minus'
  | 'plus'
  | 'check'
  | 'plug'
  | 'type'
  | 'note'
  | 'refresh'
  | 'chevron'
  | 'leaf'
  | 'pages'
  | 'headphones'
  | 'play'
  | 'pause'
  | 'folder'
  | 'lock'
  | 'fullscreen'
  | 'exitFullscreen'
  | 'trash'
  | 'more'
  | 'sync'
  | 'edit'
  | 'turn'
  | 'eye'
  | 'eyeOff'
  | 'sort'
  | 'next';

type Props = { name: IconName; size?: number; color?: string; strokeWidth?: number };

/** 统一线性图标：24 网格、1.5 描边、圆角端点 */
export function Icon({ name, size = 18, color = '#6E6E73', strokeWidth = 1.5 }: Props) {
  const common = {
    stroke: color,
    strokeWidth,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    fill: 'none',
  };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" {...common}>
      {name === 'shelf' && (
        <>
          <Path d="M2 4h6a4 4 0 0 1 4 4v12a3 3 0 0 0-3-3H2z" />
          <Path d="M22 4h-6a4 4 0 0 0-4 4v12a3 3 0 0 1 3-3h7z" />
        </>
      )}
      {name === 'search' && (
        <>
          <Circle cx="11" cy="11" r="7" />
          <Path d="m20 20-3.6-3.6" />
        </>
      )}
      {name === 'user' && (
        <>
          <Circle cx="12" cy="8" r="4" />
          <Path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2" />
        </>
      )}
      {name === 'back' && (
        <>
          <Path d="M19 12H5" />
          <Path d="m12 19-7-7 7-7" />
        </>
      )}
      {name === 'toc' && (
        <>
          <Path d="M8 6h13M8 12h13M8 18h13" />
          <Path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
        </>
      )}
      {name === 'download' && (
        <>
          <Path d="M12 3v12" />
          <Path d="m7 10 5 5 5-5" />
          <Path d="M5 21h14" />
        </>
      )}
      {name === 'upload' && (
        <>
          <Path d="M12 15V3" />
          <Path d="m7 8 5-5 5 5" />
          <Path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
        </>
      )}
      {name === 'close' && <Path d="M18 6 6 18M6 6l12 12" />}
      {name === 'sun' && (
        <>
          <Circle cx="12" cy="12" r="4" />
          <Path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
        </>
      )}
      {name === 'moon' && <Path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />}
      {name === 'minus' && <Path d="M5 12h14" />}
      {name === 'plus' && <Path d="M12 5v14M5 12h14" />}
      {name === 'check' && <Path d="m20 6-11 11-5-5" />}
      {name === 'plug' && (
        <>
          <Path d="M9 17H7a5 5 0 0 1 0-10h2" />
          <Path d="M15 7h2a5 5 0 0 1 0 10h-2" />
          <Path d="M8 12h8" />
        </>
      )}
      {name === 'type' && (
        <>
          <Path d="M4 7V4h16v3" />
          <Path d="M9 20h6M12 4v16" />
        </>
      )}
      {name === 'note' && (
        <>
          <Path d="M4 4h11l5 5v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
          <Path d="M14 4v6h6M8 14h7M8 17h5" />
        </>
      )}
      {name === 'refresh' && (
        <>
          <Path d="M21 12a9 9 0 1 1-2.6-6.4" />
          <Path d="M21 3v6h-6" />
        </>
      )}
      {name === 'chevron' && <Path d="m9 6 6 6-6 6" />}
      {name === 'leaf' && (
        <>
          <Path d="M5 19c0-8 5-13 15-13 0 9-4 14-11 14a5 5 0 0 1-4-1z" />
          <Path d="M5 19c2-5 5-8 9-10" />
        </>
      )}
      {name === 'pages' && (
        <>
          <Path d="M8 3h9a2 2 0 0 1 2 2v12" />
          <Path d="M5 7h8a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7z" />
        </>
      )}
      {name === 'headphones' && (
        <>
          <Path d="M4 15v-3a8 8 0 0 1 16 0v3" />
          <Path d="M4 15a2 2 0 0 1 2-2h1v6H6a2 2 0 0 1-2-2v-2z" />
          <Path d="M20 15a2 2 0 0 0-2-2h-1v6h1a2 2 0 0 0 2-2v-2z" />
        </>
      )}
      {name === 'play' && <Path d="M8 5.2v13.6L19 12 8 5.2z" fill={color} strokeWidth={1.2} />}
      {name === 'pause' && <Path d="M9 6v12M15 6v12" strokeWidth={2.6} />}
      {name === 'folder' && <Path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />}
      {name === 'lock' && (
        <>
          <Path d="M6 11h12a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7a1 1 0 0 1 1-1z" />
          <Path d="M8 11V8a4 4 0 0 1 8 0v3" />
        </>
      )}
      {name === 'fullscreen' && (
        <>
          <Path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3" />
        </>
      )}
      {name === 'exitFullscreen' && (
        <>
          <Path d="M8 3v3a2 2 0 0 1-2 2H3M16 3v3a2 2 0 0 0 2 2h3M8 21v-3a2 2 0 0 0-2-2H3M16 21v-3a2 2 0 0 1 2-2h3" />
        </>
      )}
      {name === 'trash' && (
        <>
          <Path d="M3 6h18M8 6V4h8v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
          <Path d="M10 11v6M14 11v6" />
        </>
      )}
      {name === 'more' && (
        <>
          <Circle cx="5" cy="12" r="1" fill={color} />
          <Circle cx="12" cy="12" r="1" fill={color} />
          <Circle cx="19" cy="12" r="1" fill={color} />
        </>
      )}
      {name === 'sync' && (
        <>
          <Path d="M21 12a9 9 0 0 1-15.5 6.2M3 12a9 9 0 0 1 15.5-6.2" />
          <Path d="M21 4v5h-5M3 20v-5h5" />
        </>
      )}
      {name === 'edit' && (
        <>
          <Path d="M12 20h9" />
          <Path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </>
      )}
      {name === 'turn' && (
        <>
          <Path d="M5 4h9a2 2 0 0 1 2 2v14H6a1 1 0 0 1-1-1V4z" />
          <Path d="M16 9h2a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-2" />
          <Path d="M8 9h5M8 13h4" />
        </>
      )}
      {name === 'eye' && (
        <>
          <Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
          <Circle cx="12" cy="12" r="3" />
        </>
      )}
      {name === 'eyeOff' && (
        <>
          <Path d="M3 3l18 18" />
          <Path d="M10.6 5.6A9.8 9.8 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.8M6.4 7.2A16 16 0 0 0 2.5 12S6 18.5 12 18.5c1.3 0 2.5-.3 3.6-.8" />
          <Path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
        </>
      )}
      {name === 'sort' && <Path d="M7 4v16M7 4 4 7M7 4l3 3M17 20V4M17 20l-3-3M17 20l3-3" />}
      {name === 'next' && (
        <>
          <Path d="M5 5.5v13l10-6.5-10-6.5z" fill={color} stroke="none" />
          <Path d="M18.5 5.5v13" />
        </>
      )}
    </Svg>
  );
}