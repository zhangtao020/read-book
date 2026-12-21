import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts } from '../theme';
import { GlassCircle, GlassPill } from './Glass';
import type { IconName } from './Icon';

type Props = {
  title: string;
  sub?: string;
  /** 左侧玻璃胶囊：琥珀色小图标 + 16pt 半粗文字（可选） */
  pillIcon?: IconName;
  pillText?: string;
  onPillPress?: () => void;
  /** 右侧 44pt 玻璃圆钮（可选） */
  rightIcon?: IconName;
  rightLabel?: string;
  onRightPress?: () => void;
  /** 把右侧按钮缩成 36pt 并放到标题同一行，不再单独占一行工具条（找书页用） */
  inlineRight?: boolean;
};

/**
 * 列表 / 设置类页面的顶部：
 * 第一行是浮起的玻璃胶囊和圆钮（均可省略），下面是 34pt 粗体大标题（16pt 页边距）。
 */
export function ScreenHeader({
  title,
  sub,
  pillIcon,
  pillText,
  onPillPress,
  rightIcon,
  rightLabel,
  onRightPress,
  inlineRight,
}: Props) {
  const insets = useSafeAreaInsets();
  const hasPill = !!pillIcon && !!pillText;
  const hasToolbar = (hasPill || !!rightIcon) && !inlineRight;
  return (
    <View style={[styles.wrap, { paddingTop: insets.top + 8 }]}>
      {hasToolbar ? (
        <View style={styles.toolbar}>
          {hasPill ? <GlassPill icon={pillIcon!} text={pillText!} onPress={onPillPress} /> : null}
          {rightIcon ? (
            <View style={!hasPill && styles.rightOnly}>
              <GlassCircle icon={rightIcon} onPress={onRightPress} label={rightLabel || title} />
            </View>
          ) : null}
        </View>
      ) : null}
      {inlineRight ? (
        <View style={styles.titleRow}>
          <Text style={[styles.title, styles.titleInline]} accessibilityRole="header">
            {title}
          </Text>
          {rightIcon ? (
            <GlassCircle
              icon={rightIcon}
              size={36}
              iconSize={17}
              onPress={onRightPress}
              label={rightLabel || title}
              style={styles.inlineCircle}
            />
          ) : null}
        </View>
      ) : (
        <Text style={[styles.title, hasToolbar && styles.titleAfterToolbar]} accessibilityRole="header">
          {title}
        </Text>
      )}
      {sub ? <Text style={styles.sub}>{sub}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  toolbar: {
    height: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rightOnly: { marginLeft: 'auto' },
  title: {
    marginTop: 2,
    fontFamily: fonts.sans,
    fontSize: 34,
    lineHeight: 41,
    fontWeight: '600',
    color: colors.ink,
  },
  titleAfterToolbar: { marginTop: 12 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  titleInline: { flex: 1, marginTop: 2 },
  inlineCircle: { marginTop: 2 },
  sub: {
    marginTop: 4,
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 21,
    color: colors.ink2,
  },
});