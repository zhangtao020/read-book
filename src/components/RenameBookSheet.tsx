import React, { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Sheet } from './Sheet';
import { Icon } from './Icon';
import { useStore } from '../store';
import { cleanUserBookTitle } from '../books/title';
import { fonts, radius, type Palette } from '../theme';
import { usePalette } from '../display';
import type { Book } from '../types';

type Props = {
  book: Book | null;
  onClose: () => void;
};

/** 修改书名弹层：只改展示名，正文、阅读进度与书源 id 保持不变 */
export function RenameBookSheet({ book, onClose }: Props) {
  const { colors, styles } = useThemed();
  const { renameBook, showToast } = useStore();
  /** 关闭动画期间 book 已置空，用快照保留面板内容避免闪空 */
  const [shown, setShown] = useState<Book | null>(book);
  const [title, setTitle] = useState(book?.title ?? '');
  const [error, setError] = useState('');
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (!book) return;
    setShown(book);
    setTitle(book.title);
    setError('');
    setFocused(false);
    const timer = setTimeout(() => inputRef.current?.focus(), 140);
    return () => clearTimeout(timer);
  }, [book?.id, book?.title]);

  const submit = () => {
    if (!shown) return;
    const next = cleanUserBookTitle(title);
    if (!next) {
      setError('书名不能为空');
      return;
    }
    if (next === shown.title) {
      onClose();
      return;
    }
    const ok = renameBook(shown.id, next);
    if (!ok) {
      setError('没有找到这本书，可能已被移出书架');
      return;
    }
    showToast('书名已修改');
    onClose();
  };

  return (
    <Sheet visible={!!book} onClose={onClose}>
      <View style={styles.root} testID="rename-book-sheet">
        <View style={styles.head}>
          <View style={styles.headIcon}>
            <Icon name="edit" size={18} color={colors.ink} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.title}>修改书名</Text>
            <Text style={styles.sub} numberOfLines={1}>
              {shown ? `原书名：${shown.title}` : ''}
            </Text>
          </View>
        </View>

        <View style={[styles.field, focused && styles.fieldFocused, error ? styles.fieldError : null]}>
          <TextInput
            ref={inputRef}
            testID="rename-book-input"
            value={title}
            onChangeText={(v) => {
              setTitle(v);
              if (error) setError('');
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onSubmitEditing={submit}
            placeholder="输入新的书名"
            placeholderTextColor={colors.ink3}
            maxLength={80}
            returnKeyType="done"
            selectTextOnFocus
            style={styles.input}
            selectionColor={colors.tint}
            accessibilityLabel="书名输入框"
          />
          {title ? (
            <Pressable
              testID="rename-book-clear"
              onPress={() => {
                setTitle('');
                setError('');
                inputRef.current?.focus();
              }}
              hitSlop={8}
              style={({ pressed }) => [styles.clearBtn, pressed && { opacity: 0.55 }]}
              accessibilityRole="button"
              accessibilityLabel="清空书名"
            >
              <Icon name="close" size={13} color={colors.ink2} />
            </Pressable>
          ) : null}
        </View>
        {error ? (
          <Text testID="rename-book-error" style={styles.error}>
            {error}
          </Text>
        ) : (
          <Text style={styles.hint}>只修改书架上的显示名称，不改动正文与阅读进度。</Text>
        )}

        <View style={styles.actions}>
          <Pressable
            testID="rename-book-cancel"
            onPress={onClose}
            style={({ pressed }) => [styles.cancelBtn, pressed && { opacity: 0.72 }]}
            accessibilityRole="button"
            accessibilityLabel="取消修改书名"
          >
            <Text style={styles.cancelTxt}>取消</Text>
          </Pressable>
          <Pressable
            testID="rename-book-save"
            onPress={submit}
            style={({ pressed }) => [styles.saveBtn, pressed && { opacity: 0.82 }]}
            accessibilityRole="button"
            accessibilityLabel="保存书名"
          >
            <Text style={styles.saveTxt}>保存</Text>
          </Pressable>
        </View>
      </View>
    </Sheet>
  );
}

/** 主题化样式：色板随日间 / 深夜切换重建 */
function useThemed() {
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { paddingHorizontal: 20, paddingTop: 16, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontFamily: fonts.sans, fontSize: 21, lineHeight: 27, fontWeight: '700', color: colors.ink },
  sub: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2, marginTop: 1 },
  field: {
    height: 48,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.cream,
    paddingLeft: 14,
    paddingRight: 8,
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  fieldError: { borderColor: colors.error },
  fieldFocused: { borderColor: colors.tint },
  input: {
    flex: 1,
    minWidth: 0,
    height: '100%',
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.ink,
    paddingVertical: 0,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null),
  },
  clearBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, color: colors.ink2, marginTop: -2 },
  error: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 17, color: colors.error, marginTop: -2 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 6 },
  cancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.glass,
  },
  cancelTxt: { fontFamily: fonts.sans, fontSize: 15, fontWeight: '600', color: colors.ink2 },
  saveBtn: {
    flex: 1,
    height: 46,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
  },
  saveTxt: { fontFamily: fonts.sans, fontSize: 15, fontWeight: '700', color: colors.cream },
});