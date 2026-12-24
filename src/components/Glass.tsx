import React from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Icon, type IconName } from './Icon';
import { floatingShadow, fonts, glassShadow, radius, type Palette } from '../theme';
import { usePalette } from '../display';
import { usePressScale } from '../motion';

const RIM = 0.75;

/** 纸面卡片：实色暖白 + 0.75 发丝细线，无白色亮边、无投影堆叠 */
export function GlassPanel({
  children,
  style,
  clear,
  r = radius.panel,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  clear?: boolean;
  r?: number;
}) {
  const { colors, styles } = useThemed();
  const bg = clear ? colors.glassClear : colors.glass;
  return (
    <View
      style={[
        styles.panel,
        { borderRadius: r, backgroundColor: bg, borderColor: colors.hairline },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/** 44pt 圆形工具按钮：纸面底 + 细线描边（按压缩放 0.94） */
export function GlassCircle({
  icon,
  onPress,
  label,
  size = 44,
  iconSize = 20,
  color,
  style,
}: {
  icon: IconName;
  onPress?: () => void;
  label: string;
  size?: number;
  iconSize?: number;
  color?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, styles } = useThemed();
  const { scale, onPressIn, onPressOut } = usePressScale(0.94);
  return (
    <Animated.View
      style={[
        styles.circle,
        { width: size, height: size, borderRadius: size / 2, transform: [{ scale }] },
        style,
      ]}
    >
      <Pressable
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={styles.fillCenter}
      >
        <Icon name={icon} size={iconSize} color={color ?? colors.ink} />
      </Pressable>
    </Animated.View>
  );
}

/** 44pt 纸面控件：10px 圆角、深琥珀小图标 + 15pt 标签（不再做成胶囊） */
export function GlassPill({
  icon,
  text,
  onPress,
  style,
}: {
  icon: IconName;
  text: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, styles } = useThemed();
  const { scale, onPressIn, onPressOut } = usePressScale(0.96);
  return (
    <Animated.View style={[styles.pill, style, { transform: [{ scale }] }]}>
      <Pressable
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        accessibilityRole="button"
        accessibilityLabel={text}
        style={styles.pillInner}
      >
        <Icon name={icon} size={16} color={colors.ink2} />
        <Text style={styles.pillText}>{text}</Text>
      </Pressable>
    </Animated.View>
  );
}

/** 主按钮：50pt、10px 圆角、暖纸金实底 + 墨色文字（一屏只有一个） */
export function PrimaryButton({
  label,
  icon,
  onPress,
  disabled,
  busy,
  style,
}: {
  label: string;
  icon?: IconName;
  onPress?: () => void;
  disabled?: boolean;
  busy?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, styles } = useThemed();
  const { scale, onPressIn, onPressOut } = usePressScale(0.97);
  const off = disabled || busy;
  return (
    <Animated.View
      style={[
        styles.primary,
        disabled && { backgroundColor: colors.well, borderColor: colors.well },
        style,
        { transform: [{ scale }] },
      ]}
    >
      <Pressable
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        disabled={off}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !!off }}
        style={styles.btnInner}
      >
        {icon && !busy ? <Icon name={icon} size={17} color={disabled ? colors.ink3 : colors.ink} /> : null}
        <Text style={[styles.primaryText, disabled && { color: colors.ink3 }]}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

/** 次按钮：同样的 10px 圆角，纸面底 + 发丝细线 + 墨色文字 */
export function SecondaryButton({
  label,
  onPress,
  style,
}: {
  label: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors, styles } = useThemed();
  const { scale, onPressIn, onPressOut } = usePressScale(0.97);
  return (
    <Animated.View style={[styles.secondary, style, { transform: [{ scale }] }]}>
      <Pressable
        onPress={onPress}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={styles.btnInner}
      >
        <Text style={styles.secondaryText}>{label}</Text>
      </Pressable>
    </Animated.View>
  );
}

/** 主题化样式：色板随日间 / 深夜切换重建 */
function useThemed() {
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  panel: {
    borderWidth: RIM,
    overflow: 'hidden',
  },
  fillCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  circle: {
    backgroundColor: colors.glass,
    borderWidth: RIM,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    height: 44,
    borderRadius: radius.control,
    backgroundColor: colors.glass,
    borderWidth: RIM,
    borderColor: colors.hairline,
    alignSelf: 'flex-start',
    paddingHorizontal: 14,
  },
  pillInner: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  pillText: {
    fontFamily: fonts.sans,
    fontSize: 15,
    fontWeight: '500',
    color: colors.ink,
    lineHeight: 21,
  },
  primary: {
    height: 50,
    borderRadius: radius.control,
    backgroundColor: colors.glow,
    borderWidth: RIM,
    borderColor: colors.rim,
    paddingHorizontal: 20,
  },
  btnInner: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryText: {
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '500',
    color: colors.ink,
  },
  secondary: {
    height: 50,
    borderRadius: radius.control,
    backgroundColor: colors.glass,
    borderWidth: RIM,
    borderColor: colors.hairline,
    paddingHorizontal: 20,
  },
  secondaryText: {
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '500',
    color: colors.ink,
  },
});
