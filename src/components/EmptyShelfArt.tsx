import React from 'react';
import Svg, { Circle, Ellipse, G, Line, Path, Rect } from 'react-native-svg';

/**
 * 书架已整理占位插画：
 * 一块暖纸色衬底上，几本收好的书、斜倚的一本、旧花盆与绿植；
 * 用作「全部书籍都收进文件夹」时的安静占位图。
 */
export function EmptyShelfArt({ width = 224, height = 152 }: { width?: number; height?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 224 152" fill="none">
      {/* 暖纸底与柔和光斑 */}
      <Rect x="12" y="8" width="200" height="136" rx="28" fill="#F0E9DC" />
      <Circle cx="184" cy="36" r="22" fill="#E7D9BF" opacity="0.7" />
      <Ellipse cx="110" cy="134" rx="78" ry="5" fill="#C8B99D" opacity="0.45" />

      {/* 书架层板 */}
      <Rect x="28" y="108" width="168" height="8" rx="4" fill="#C9B99E" />
      <Line x1="42" y1="117" x2="42" y2="125" stroke="#B6A589" strokeWidth="3" strokeLinecap="round" />
      <Line x1="182" y1="117" x2="182" y2="125" stroke="#B6A589" strokeWidth="3" strokeLinecap="round" />

      {/* 靠左的一排书 */}
      <Rect x="44" y="48" width="15" height="60" rx="2.5" fill="#33414C" />
      <Rect x="46.5" y="55" width="10" height="2.5" rx="1.2" fill="#E9E1CE" opacity="0.85" />
      <Rect x="46.5" y="61" width="10" height="1.5" rx="0.75" fill="#E9E1CE" opacity="0.4" />
      <Path d="M50 48v12l3.5-3 3.5 3V48z" fill="#CDA66C" />

      <Rect x="62" y="58" width="12" height="50" rx="2.5" fill="#8A5538" />
      <Rect x="64.5" y="65" width="7" height="2" rx="1" fill="#F1E7D6" opacity="0.8" />

      <Rect x="77" y="42" width="16" height="66" rx="2.5" fill="#3D5244" />
      <Rect x="80" y="50" width="10" height="2.5" rx="1.2" fill="#E4E6D6" opacity="0.8" />
      <Rect x="80" y="57" width="10" height="1.5" rx="0.75" fill="#E4E6D6" opacity="0.42" />
      <Rect x="80" y="63" width="7" height="1.5" rx="0.75" fill="#E4E6D6" opacity="0.42" />

      <Rect x="96" y="52" width="13" height="56" rx="2.5" fill="#D6C7AA" />
      <Rect x="98.5" y="59" width="8" height="2" rx="1" fill="#3A3227" opacity="0.55" />
      <Line x1="99" y1="67" x2="106" y2="67" stroke="#3A3227" strokeWidth="1.3" opacity="0.35" strokeLinecap="round" />

      {/* 斜倚的一本 */}
      <G transform="rotate(11 119 108)">
        <Rect x="111" y="56" width="14" height="52" rx="2.5" fill="#8D3F36" />
        <Rect x="113.5" y="63" width="9" height="2.2" rx="1.1" fill="#F3E6D8" opacity="0.82" />
        <Rect x="113.5" y="69" width="9" height="1.5" rx="0.75" fill="#F3E6D8" opacity="0.42" />
      </G>

      {/* 右侧小盆栽 */}
      <Path
        d="M160 86c-8-10-7-21 1-27 5 8 5 18-1 27z"
        fill="#738C6A"
      />
      <Path
        d="M166 88c1-12 9-20 19-21-1 10-8 18-19 21z"
        fill="#5F7C5E"
      />
      <Path
        d="M163 89c-8-5-16-4-21 1 5 4 13 4 21-1z"
        fill="#8AA17D"
      />
      <Path d="M151 88h27l-4 20h-19z" fill="#B87357" />
      <Rect x="149" y="86" width="31" height="5" rx="2.5" fill="#C58568" />

      {/* 右上角漂浮的两点纸屑 */}
      <Circle cx="154" cy="26" r="2.5" fill="#C9A56C" opacity="0.8" />
      <Circle cx="166" cy="38" r="1.7" fill="#B6A589" opacity="0.7" />
    </Svg>
  );
}