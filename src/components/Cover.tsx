import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { fonts } from '../theme';
import type { Book } from '../types';

type Size = 'xs' | 'sm' | 'md' | 'lg';

const DIMS: Record<
  Size,
  {
    title: number;
    line: number;
    latin: number;
    author: number;
    padL: number;
    padR: number;
    padBottom: number;
    boxTop: number;
    boxBottom: number;
    lines: number;
  }
> = {
  xs: { title: 8, line: 10, latin: 6.5, author: 6, padL: 6, padR: 4, padBottom: 3, boxTop: 4, boxBottom: 12, lines: 4 },
  sm: { title: 11, line: 14, latin: 8.5, author: 8, padL: 10, padR: 5, padBottom: 5, boxTop: 10, boxBottom: 22, lines: 5 },
  md: { title: 14, line: 19, latin: 10.5, author: 10, padL: 13, padR: 7, padBottom: 6, boxTop: 10, boxBottom: 22, lines: 5 },
  lg: { title: 22, line: 29, latin: 16, author: 11, padL: 20, padR: 10, padBottom: 12, boxTop: 16, boxBottom: 26, lines: 6 },
};

const CJK = /[\u3400-\u9fff]/;
const COVER_RADIUS = 8;

/**
 * 生成式书封：不依赖封面图。竖排书名 + 书脊色带，8pt 圆角。
 * 书封是内容本身，保留各自的布面配色；界面其余部分只用中性色与琥珀色。
 */
export function Cover({
  book,
  size = 'sm',
  style,
}: {
  book: Pick<Book, 'title' | 'author' | 'cv'>;
  size?: Size;
  style?: StyleProp<ViewStyle>;
}) {
  const d = DIMS[size];
  const { bg, fg } = book.cv;
  const title = book.title || '未命名';
  const vertical = CJK.test(title);

  return (
    <View
      style={[
        {
          width: '100%',
          aspectRatio: 3 / 4.3,
          borderRadius: COVER_RADIUS,
          backgroundColor: bg,
          shadowColor: '#111113',
          shadowOpacity: 0.14,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 4 },
          elevation: 2,
        },
        style,
      ]}
    >
      <View style={styles.clip}>
        <View style={styles.spine} />
        <View style={[styles.titleBox, { paddingLeft: d.padL + 4, paddingRight: d.padR + 4, paddingTop: d.boxTop, paddingBottom: d.boxBottom }]}>
          {vertical ? (
            <Text
              style={{
                fontFamily: fonts.sans,
                fontSize: d.title,
                lineHeight: d.line,
                color: fg,
                textAlign: 'center',
                fontWeight: '500',
              }}
              numberOfLines={d.lines}
            >
              {title.split('').join('\n')}
            </Text>
          ) : (
            <Text
              style={{
                fontFamily: fonts.sans,
                fontSize: d.latin,
                lineHeight: d.latin * 1.35,
                color: fg,
                textAlign: 'center',
                fontWeight: '600',
              }}
              numberOfLines={4}
            >
              {title}
            </Text>
          )}
        </View>
        <Text
          numberOfLines={1}
          style={[styles.author, { left: d.padL + 2, bottom: d.padBottom, fontSize: d.author, color: fg }]}
        >
          {book.author}
        </Text>
        {/* 布面光泽：左上受光、右下压暗，给书封一点真实的材料感 */}
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(255,255,255,0.20)', 'rgba(255,255,255,0)', 'rgba(0,0,0,0.14)']}
          locations={[0, 0.42, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.gloss}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: {
    flex: 1,
    borderRadius: COVER_RADIUS,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  spine: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 5,
    backgroundColor: 'rgba(0,0,0,0.16)',
  },
  titleBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 10,
    paddingBottom: 22,
  },
  author: {
    position: 'absolute',
    fontFamily: fonts.sans,
    opacity: 0.78,
    maxWidth: '78%',
  },
  gloss: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
});