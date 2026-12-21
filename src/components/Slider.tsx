import React, { useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, StyleSheet, Text as RNText, View, type LayoutChangeEvent } from 'react-native';
import { fonts, tabular } from '../theme';

/**
 * 轻量滑杆（纯 JS：View + PanResponder，Web / iOS / Android 同一套实现，不引入原生模块）。
 * - 点击轨道任意位置立即跳转；按住拖动连续跟手；按 step 吸附
 * - 可选刻度线（marks，轨道上的细缺口）与刻度文字（labels，轨道下方）
 * - 无障碍：role=adjustable + accessibilityValue，支持 increment / decrement 动作
 */
export type SliderMark = { value: number; color?: string };
export type SliderLabel = { value: number; text: string; align: 'left' | 'center' | 'right' };

export type SliderProps = {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  /** 轨道底色 */
  trackColor: string;
  /** 已选区间填充色 */
  fillColor: string;
  /** 滑块填充 / 描边 */
  thumbColor: string;
  thumbBorderColor: string;
  /** 刻度线与刻度文字颜色 */
  labelColor: string;
  marks?: SliderMark[];
  labels?: SliderLabel[];
  /** 触摸热区高度（轨道垂直居中） */
  height?: number;
  accessibilityLabel?: string;
  accessibilityValueText?: string;
  disabled?: boolean;
  testID?: string;
};

const THUMB = 18;
const PAD = THUMB / 2;
const TRACK_H = 3;

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export function Slider({
  value,
  min,
  max,
  step = 0,
  onChange,
  trackColor,
  fillColor,
  thumbColor,
  thumbBorderColor,
  labelColor,
  marks,
  labels,
  height = 36,
  accessibilityLabel,
  accessibilityValueText,
  disabled,
  testID,
}: SliderProps) {
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState(false);

  const span = max - min;
  const ratio = span > 0 ? clamp01((value - min) / span) : 0;
  const innerW = Math.max(0, width - PAD * 2);

  /* 手势回调里读最新值：避免 PanResponder 因 props 变化被重建 */
  const geo = useRef({ min, max, span, step, innerW });
  geo.current = { min, max, span, step, innerW };
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const lastRef = useRef(value);
  lastRef.current = value;
  const originX = useRef(0);

  const pan = useMemo(() => {
    const commit = (pageX: number) => {
      const g = geo.current;
      if (g.span <= 0 || g.innerW <= 0) return;
      const r = clamp01((pageX - originX.current - PAD) / g.innerW);
      let v = g.min + r * g.span;
      if (g.step > 0) v = Math.round((v - g.min) / g.step) * g.step + g.min;
      v = Math.round(v * 100) / 100;
      if (v !== lastRef.current) {
        lastRef.current = v;
        onChangeRef.current(v);
      }
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        // pageX - locationX = 触摸容器左边缘在页面中的位置（Web / 原生一致）
        const { pageX, locationX } = e.nativeEvent;
        originX.current = pageX - (locationX ?? PAD);
        setDragging(true);
        commit(pageX);
      },
      onPanResponderMove: (e, g) => {
        const x = typeof g.moveX === 'number' && g.moveX !== 0 ? g.moveX : e.nativeEvent.pageX;
        commit(x);
      },
      onPanResponderRelease: () => setDragging(false),
      onPanResponderTerminate: () => setDragging(false),
    });
  }, []);

  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);

  const bump = (dir: 1 | -1) => {
    if (disabled) return;
    const s = step > 0 ? step : span / 20;
    const next = Math.round(Math.min(max, Math.max(min, value + dir * s)) * 100) / 100;
    if (next !== value) onChange(next);
  };

  const webCursor = Platform.OS === 'web' ? ({ cursor: disabled ? 'default' : 'pointer', userSelect: 'none' } as object) : null;

  return (
    <View style={styles.root} testID={testID}>
      <View
        {...pan.panHandlers}
        onLayout={onLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ disabled: !!disabled }}
        accessibilityValue={{ min, max, now: value, text: accessibilityValueText }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'increment') bump(1);
          else if (e.nativeEvent.actionName === 'decrement') bump(-1);
        }}
        style={[styles.hit, { height }, webCursor]}
      >
        {/* 轨道 + 已选填充 */}
        <View pointerEvents="none" style={[styles.track, { left: PAD, right: PAD, backgroundColor: trackColor }]}>
          <View style={[styles.fill, { width: `${ratio * 100}%`, backgroundColor: fillColor }]} />
        </View>

        {/* 刻度缺口（压在轨道之上） */}
        {innerW > 0 && marks
          ? marks.map((m) => {
              const r = span > 0 ? clamp01((m.value - min) / span) : 0;
              return (
                <View
                  key={`m-${m.value}`}
                  pointerEvents="none"
                  style={[
                    styles.mark,
                    {
                      left: PAD + r * innerW - 0.75,
                      top: (height - 9) / 2,
                      backgroundColor: m.color ?? labelColor,
                    },
                  ]}
                />
              );
            })
          : null}

        {/* 滑块 */}
        {innerW > 0 ? (
          <View
            pointerEvents="none"
            style={[
              styles.thumb,
              {
                left: PAD + ratio * innerW - THUMB / 2,
                top: (height - THUMB) / 2,
                backgroundColor: thumbColor,
                borderColor: thumbBorderColor,
                transform: [{ scale: dragging ? 1.2 : 1 }],
              },
            ]}
          />
        ) : null}
      </View>

      {/* 轨道下方刻度文字 */}
      {labels && labels.length ? (
        <View style={styles.labelsRow}>
          {labels.map((l) => {
            const r = span > 0 ? clamp01((l.value - min) / span) : 0;
            if (l.align === 'left') {
              return (
                <View key={`l-${l.value}`} style={[styles.labelBox, { left: 0, width: 44 }]}>
                  <TextLabel text={l.text} color={labelColor} align="left" />
                </View>
              );
            }
            if (l.align === 'right') {
              return (
                <View key={`l-${l.value}`} style={[styles.labelBox, { right: 0, width: 44 }]}>
                  <TextLabel text={l.text} color={labelColor} align="right" />
                </View>
              );
            }
            const cx = Math.max(22, Math.min(width - 22, PAD + r * innerW));
            return (
              <View key={`l-${l.value}`} style={[styles.labelBox, { left: cx - 22, width: 44 }]}>
                <TextLabel text={l.text} color={labelColor} align="center" />
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/** 刻度文字的小封装（沿用全局字体与等宽数字，避免滑杆依赖具体主题字体） */
function TextLabel({ text, color, align }: { text: string; color: string; align: 'left' | 'center' | 'right' }) {
  return (
    <RNText style={[styles.labelTxt, { color, textAlign: align }]} numberOfLines={1}>
      {text}
    </RNText>
  );
}

const styles = StyleSheet.create({
  root: { width: '100%' },
  hit: { width: '100%', justifyContent: 'center' },
  track: { position: 'absolute', height: TRACK_H, borderRadius: TRACK_H / 2, overflow: 'hidden' },
  fill: { height: TRACK_H, borderRadius: TRACK_H / 2 },
  mark: { position: 'absolute', width: 1.5, height: 9, borderRadius: 0.75, opacity: 0.75 },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    borderWidth: 1.75,
    shadowColor: '#1A1916',
    shadowOpacity: 0.16,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  labelsRow: { position: 'relative', height: 15, marginTop: 1 },
  labelBox: { position: 'absolute', top: 0 },
  labelTxt: { fontFamily: fonts.sans, fontSize: 10.5, lineHeight: 15, ...tabular },
});