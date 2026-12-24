import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { readerThemes, fonts, radius } from '../theme';
import type { ReaderThemeKey } from '../types';
import { Icon } from './Icon';

const ORDER: ReaderThemeKey[] = ['paper', 'sepia', 'eye'];

const DESC: Record<ReaderThemeKey, string> = {
  paper: '暖白纸面 · 清爽默认',
  sepia: '偏黄纸张 · 经典书页',
  eye: '豆沙绿底 · 低蓝光',
  ink: '全局墨水屏模式（在「显示模式」中独立开关）',
  night: '全局深夜模式（在「我的 · 显示模式」中切换）',
};

type Props = {
  /** 当前纸面主题；处于全局墨水屏模式时可传 undefined，不选中任何纸面 */
  value?: ReaderThemeKey;
  onChange: (k: ReaderThemeKey) => void;
  dark?: boolean;
  /** 兼容旧调用；现在统一使用清晰的预览卡片列表 */
  compact?: boolean;
};

/** 阅读主题选择：每张卡片直接以该主题的纸色 + 排版预览展示，一眼看懂 */
export function ThemePicker({ value, onChange, dark, compact }: Props) {
  void dark;
  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      {ORDER.map((key) => {
        const t = readerThemes[key];
        const active = value === key;
        return (
          <Pressable
            key={key}
            onPress={() => onChange(key)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${t.label}，${DESC[key]}${active ? '，当前使用' : ''}`}
            style={({ pressed }) => [
              styles.row,
              { backgroundColor: t.bg, borderColor: active ? t.tint : t.line },
              active && styles.rowActive,
              pressed && { opacity: 0.84 },
            ]}
          >
            {/* 纸面预览：Aa + 行文示意 */}
            <View style={[styles.preview, { backgroundColor: t.glass, borderColor: t.line }]}>
              <Text
                style={[
                  styles.previewAa,
                  { color: t.ink, fontFamily: t.bodyFont ?? fonts.sans },
                ]}
              >
                Aa
              </Text>
              <View style={styles.previewLines}>
                <View style={[styles.previewLine, { backgroundColor: t.ink, opacity: 0.7 }]} />
                <View style={[styles.previewLineShort, { backgroundColor: t.ink2, opacity: 0.55 }]} />
                <View style={[styles.previewAccent, { backgroundColor: t.tint }]} />
              </View>
            </View>

            <View style={styles.rowText}>
              <View style={styles.titleRow}>
                <Text style={[styles.rowTitle, { color: t.ink }]}>{t.label}</Text>
                {active ? (
                  <View style={[styles.currentTag, { backgroundColor: t.ink }]}>
                    <Text style={[styles.currentTagTxt, { color: t.bg }]}>当前</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.rowSub, { color: t.ink2 }]}>{DESC[key]}</Text>
            </View>

            <View
              style={[
                styles.radio,
                { borderColor: active ? t.tint : t.ink2, backgroundColor: active ? t.tint : 'transparent' },
              ]}
            >
              {active ? <Icon name="check" size={14} color={t.bg} strokeWidth={2.2} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  wrapCompact: { gap: 6 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: radius.tile,
    borderWidth: 1.5,
    minHeight: 72,
  },
  rowActive: { borderWidth: 2 },
  preview: {
    width: 78,
    height: 50,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  previewAa: { fontSize: 21, fontWeight: '600', lineHeight: 26 },
  previewLines: { flex: 1, gap: 4 },
  previewLine: { height: 2.5, borderRadius: 2, width: '100%' },
  previewLineShort: { height: 2.5, borderRadius: 2, width: '72%' },
  previewAccent: { height: 2.5, borderRadius: 2, width: '40%' },
  rowText: { flex: 1, minWidth: 0, gap: 3 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowTitle: { fontSize: 16, fontWeight: '700', fontFamily: fonts.sans },
  currentTag: { paddingHorizontal: 6, paddingVertical: 1.5, borderRadius: 6 },
  currentTagTxt: { fontSize: 10.5, lineHeight: 14, fontWeight: '600', fontFamily: fonts.sans },
  rowSub: { fontSize: 12.5, lineHeight: 17, fontFamily: fonts.sans },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
});