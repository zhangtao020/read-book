import React, { useEffect, useRef } from 'react';
import { View } from 'react-native';
// 仅 Web 端加载 lottie-web 的轻量 SVG 播放器（约 40KB gzip），不引入原生模块
import lottie from 'lottie-web/build/player/lottie_light';
import { INK_RIPPLE } from '../anim/inkRipple';

/**
 * 空态标记（Web 端）：用 Lottie Web 播放手写的 Bodymovin 矢量动画「墨滴涟漪」。
 * 原生端使用 EmptyMark.tsx 的等价 Animated 实现，双端视觉一致。
 */
export function EmptyMark({ size = 104 }: { size?: number }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const host = useRef<any>(null);

  useEffect(() => {
    const el = host.current as Element | null;
    if (!el) return;
    const anim = lottie.loadAnimation({
      container: el,
      renderer: 'svg',
      loop: true,
      autoplay: true,
      animationData: INK_RIPPLE as unknown as object,
    });
    return () => anim.destroy();
  }, []);

  return <View ref={host} testID="empty-mark" style={{ width: size, height: size }} />;
}