import React from 'react';
import { StyleSheet, View } from 'react-native';
import { colors } from '../theme';

/**
 * 纸面背景（Atmosphere）：只铺一张纯暖白纸，不再叠渐变光斑、奶油圆点或呼吸动画。
 * 保留 mode 参数与组件名，页面无需改动；所有内容直接落在同一张纸上。
 */
export function Atmosphere({ mode: _mode = 'quiet' }: { mode?: 'quiet' | 'scenic' }) {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.paper]} />;
}

const styles = StyleSheet.create({
  paper: { backgroundColor: colors.canvas },
});
