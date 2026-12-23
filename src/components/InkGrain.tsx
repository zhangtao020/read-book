import React from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';

const GRAIN = require('../../assets/paper-grain.png');
const GRAIN_NATIVE = require('../../assets/paper-grain-ink.png');

/**
 * 全局墨水屏颗粒层：透明噪点贴图平铺覆盖整个应用，呈现电纸书 / 纸张纤维质感。
 * 不拦截任何触摸事件，始终位于所有页面、工具栏与弹窗之上。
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
      {/* iOS Retina 屏上原图颗粒太淡，原生端换用加强版中性颗粒贴图（Web 维持原图） */}
      <Image source={GRAIN_NATIVE} style={[StyleSheet.absoluteFill, { opacity: 0.82 }]} resizeMode="repeat" />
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
  },
});