import React from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { fonts, tabular } from '../theme';
import {
  rateLabel,
  TTS_RATE_DEFAULT,
  TTS_RATE_MAX,
  TTS_RATE_MIN,
  TTS_RATE_STEP,
} from '../audio/voices';
import { Slider } from './Slider';

type Palette = {
  ink: string;
  ink2: string;
  well: string;
  tint: string;
  glass: string;
};

type Props = {
  rate: number;
  onChange: (rate: number) => void;
  palette: Palette;
  /** 测试 ID 前缀：数值为 `<prefix>`，滑杆为 `<prefix>-slider` */
  testIDPrefix?: string;
  label?: string;
  style?: StyleProp<ViewStyle>;
};

/**
 * 整体播放倍速滑杆（0.5× – 2.0×，步进 0.05×，1× 为原速）：
 * 与阅读器听书面板的「语速」UI 保持一致，点右侧数值可一键回到 1.0×。
 */
export function AudioRateControl({
  rate,
  onChange,
  palette,
  testIDPrefix = 'rate',
  label = '语速',
  style,
}: Props) {
  const isDefault = Math.abs(rate - TTS_RATE_DEFAULT) < 1e-6;
  return (
    <View style={[styles.wrap, style]}>
      <View style={styles.head}>
        <Text style={[styles.lab, { color: palette.ink2 }]}>{label}</Text>
        <View style={styles.spacer} />
        {isDefault ? <Text style={[styles.tag, { color: palette.ink2 }]}>原速</Text> : null}
        <Pressable
          onPress={() => onChange(TTS_RATE_DEFAULT)}
          disabled={isDefault}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="恢复原速"
        >
          <Text testID={testIDPrefix} style={[styles.val, { color: palette.ink }]}>
            {rateLabel(rate)}
          </Text>
        </Pressable>
      </View>
      <Slider
        value={rate}
        min={TTS_RATE_MIN}
        max={TTS_RATE_MAX}
        step={TTS_RATE_STEP}
        onChange={onChange}
        trackColor={palette.well}
        fillColor={palette.tint}
        thumbColor={palette.glass}
        thumbBorderColor={palette.tint}
        labelColor={palette.ink2}
        marks={[{ value: TTS_RATE_DEFAULT, color: palette.ink2 }]}
        labels={[
          { value: TTS_RATE_MIN, text: '0.5×', align: 'left' },
          { value: TTS_RATE_DEFAULT, text: '1×', align: 'center' },
          { value: 1.5, text: '1.5×', align: 'center' },
          { value: TTS_RATE_MAX, text: '2×', align: 'right' },
        ]}
        accessibilityLabel={`${label} ${rateLabel(rate)}`}
        accessibilityValueText={rateLabel(rate)}
        testID={`${testIDPrefix}-slider`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 20 },
  lab: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, fontWeight: '500', letterSpacing: 0.4 },
  spacer: { flex: 1 },
  tag: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 15, marginRight: 6 },
  val: {
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '500',
    ...tabular,
    minWidth: 48,
    textAlign: 'right',
  },
});