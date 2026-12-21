import React, { useEffect, useRef } from 'react';
import { Animated, Image, StyleSheet, Text, View } from 'react-native';
import { createTimeline } from 'animejs';
import { colors, fonts } from '../theme';

/**
 * 启动品牌动效（anime.js 时间轴编排）：
 *   0ms    「书山揽月」Logo 落下（scale 0.55 → 1，outExpo）
 *   150ms  「藏」「卷」两字错峰上浮、淡入（80ms 间隔）
 *   400ms  琥珀细线从中心展开（scaleX 0 → 1）
 *   480ms  副标「藏万卷 · 读一册」淡入上浮
 *   1180ms 整屏淡出并轻微放大（inQuad），完成后卸载
 * 约 1.56s；pointerEvents="none"，不阻塞任何操作，之后不再出现（每次冷启动一次）。
 */
export function BootSplash({ onDone }: { onDone: () => void }) {
  const done = useRef(onDone);
  done.current = onDone;

  const tile = useRef(new Animated.Value(0)).current;
  const w1 = useRef(new Animated.Value(0)).current;
  const w2 = useRef(new Animated.Value(0)).current;
  const line = useRef(new Animated.Value(0)).current;
  const sub = useRef(new Animated.Value(0)).current;
  const exit = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const drive = (av: Animated.Value) => {
      const box = { v: 0 };
      return { box, sync: () => av.setValue(box.v) };
    };
    const tileD = drive(tile);
    const w1D = drive(w1);
    const w2D = drive(w2);
    const lineD = drive(line);
    const subD = drive(sub);
    const exitD = drive(exit);

    const tl = createTimeline({
      autoplay: false,
      defaults: { ease: 'outExpo' },
      onComplete: () => done.current(),
    });
    tl.add(tileD.box, { v: 1, duration: 560, onUpdate: tileD.sync }, 0);
    tl.add(w1D.box, { v: 1, duration: 620, onUpdate: w1D.sync }, 150);
    tl.add(w2D.box, { v: 1, duration: 620, onUpdate: w2D.sync }, 230);
    tl.add(lineD.box, { v: 1, duration: 560, onUpdate: lineD.sync }, 400);
    tl.add(subD.box, { v: 1, duration: 520, onUpdate: subD.sync }, 480);
    tl.add(exitD.box, { v: 1, duration: 380, ease: 'inQuad', onUpdate: exitD.sync }, 1180);
    tl.play();

    return () => {
      tl.cancel();
    };
  }, [tile, w1, w2, line, sub, exit]);

  const rise = (v: Animated.Value, dist: number) => ({
    opacity: v,
    transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [dist, 0] }) }],
  });

  return (
    <Animated.View
      pointerEvents="none"
      testID="boot-splash"
      style={[styles.root, { opacity: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}
    >
      <Animated.View
        style={[
          styles.center,
          { transform: [{ scale: exit.interpolate({ inputRange: [0, 1], outputRange: [1, 1.03] }) }] },
        ]}
      >
        <Animated.View
          style={[
            styles.tile,
            {
              opacity: tile,
              transform: [{ scale: tile.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }) }],
            },
          ]}
        >
          <Image source={require('../../assets/icon-tile.png')} style={styles.tileImg} accessibilityLabel="藏卷 Logo" />
        </Animated.View>
        <View style={styles.wordRow}>
          <Animated.Text style={[styles.word, rise(w1, 18)]}>藏</Animated.Text>
          <Animated.Text style={[styles.word, rise(w2, 18)]}>卷</Animated.Text>
        </View>
        <Animated.View style={[styles.hair, { opacity: line, transform: [{ scaleX: line }] }]} />
        <Animated.Text style={[styles.sub, rise(sub, 8)]}>藏万卷 · 读一册</Animated.Text>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 300,
    elevation: 300,
    backgroundColor: colors.canvas,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  center: { alignItems: 'center' },
  tile: {
    width: 72,
    height: 72,
  },
  tileImg: { width: '100%', height: '100%' },
  wordRow: { flexDirection: 'row', alignItems: 'center', marginTop: 20 },
  word: {
    fontFamily: fonts.sans,
    fontSize: 46,
    lineHeight: 58,
    fontWeight: '500',
    letterSpacing: 6,
    color: colors.ink,
    marginHorizontal: 3,
  },
  hair: { width: 44, height: 2, borderRadius: 1, backgroundColor: colors.tint, marginTop: 12 },
  sub: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '500',
    letterSpacing: 2,
    color: colors.ink2,
    marginTop: 14,
  },
});