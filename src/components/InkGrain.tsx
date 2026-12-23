import React from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';

const GRAIN = require('../../assets/paper-grain.png');
/** 原生端专用：256×256 颗粒贴图预先平铺 4×4 拼成 1024×1024 的整屏底图（见下方说明） */
const GRAIN_NATIVE_FULL = require('../../assets/paper-grain-ink-full.png');

/**
 * 全局墨水屏颗粒层：透明噪点贴图平铺覆盖整个应用，呈现电纸书 / 纸张纤维质感。
 * 不拦截任何触摸事件，始终位于所有页面、工具栏与弹窗之上。
 *
 * 原生端不再依赖 Image 的 resizeMode="repeat"（iOS 上并不会真正平铺，只会在左上角画一张），
 * 也不再按窗口尺寸计算网格（iOS 上尺寸可能拿不到 / 首帧为 0，同样只剩左上角一块）；
 * 改为直接使用预先拼好整张纹理的 GRAIN_NATIVE_FULL，一张图 absoluteFill + cover 铺满。
 */
export function InkGrain() {
  if (Platform.OS === 'web') {
    let uri = '';
    try {
      const resolved = Image.resolveAssetSource?.(GRAIN);
      uri = (resolved && resolved.uri) || (typeof GRAIN === 'string' ? GRAIN : GRAIN?.uri) || '';
    } catch {
      uri = '';
    }
    return (
      <View
        pointerEvents="none"
        aria-hidden
        style={[
          styles.overlay,
          {
            opacity: 0.62,
            backgroundImage: uri ? `url("${uri}")` : undefined,
            backgroundRepeat: 'repeat',
            backgroundSize: '256px 256px',
          },
        ]}
      />
    );
  }
  return (
    <View pointerEvents="none" style={styles.overlay}>
      <Image source={GRAIN_NATIVE_FULL} style={styles.grainImage} resizeMode="cover" fadeDuration={0} />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9999,
    pointerEvents: 'none',
    overflow: 'hidden',
  },
  grainImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
    opacity: 0.82,
  },
});