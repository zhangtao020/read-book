import React from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '../theme';
import { INK_PAPER, useInkMode } from '../ink';

/**
 * 纸面背景（Atmosphere）：只铺一张纯暖白纸，不再叠渐变光斑、奶油圆点或呼吸动画。
 * 墨水屏模式下整张纸改为严格中性灰，和阅读页 / 弹层保持同一张纸。
 * 保留 mode 参数与组件名，页面无需改动；所有内容直接落在同一张纸上。
 */
export function Atmosphere({ mode: _mode = 'quiet' }: { mode?: 'quiet' | 'scenic' }) {
  const ink = useInkMode();
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.paper, ink && styles.inkPaper]} />;
}

const styles = StyleSheet.create({
  paper: { backgroundColor: colors.canvas },
  inkPaper: { backgroundColor: INK_PAPER },
});