import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Sheet } from './Sheet';
import { Icon } from './Icon';
import { useStore } from '../store';
import { cleanUserBookTitle } from '../books/title';
import { fonts, radius, type Palette } from '../theme';
import { usePalette } from '../display';
import type { Book } from '../types';

export type BookActionStep = 'menu' | 'rename' | 'delete';

type Props = {
  book: Book | null;
  onClose: () => void;
  /** 默认先显示操作菜单；文件夹里点垃圾桶删除时可直接进入确认页 */
  initialStep?: BookActionStep;
};

/**
 * 书架书籍操作弹层：长按封面打开，提供「修改书名 / 删除书籍」。
 * 删除确认页和改名输入都收在同一个 Sheet 里，避免叠两个 Modal 在 iOS 上冲突。
 */
export function BookActionsSheet({ book, onClose, initialStep = 'menu' }: Props) {
  const { colors, styles } = useThemed();
  const { renameBook, deleteBook, showToast } = useStore();
  /** 关闭动画期间 book 已置空，用快照保留面板内容避免闪空 */
  const [shown, setShown] = useState<Book | null>(book);
  const [step, setStep] = useState<BookActionStep>(initialStep);
  const [title, setTitle] = useState(book?.title ?? '');
  const [error, setError] = useState('');
  const [focused, setFocused] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (!book) return;
    setShown(book);
    setStep(initialStep);
    setTitle(book.title);
    setError('');
    setFocused(false);
    setDeleting(false);
  }, [book?.id, book?.title, initialStep]);

  useEffect(() => {
    if (step !== 'rename') return;
    const timer = setTimeout(() => inputRef.current?.focus(), 140);
    return () => clearTimeout(timer);
  }, [step]);

  const submitRename = () => {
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

  const confirmDelete = async () => {
    if (!shown || deleting) return;
    setDeleting(true);
    setError('');
    const ok = await deleteBook(shown.id);
    setDeleting(false);
    if (!ok) {
      setError('没有找到这本书，可能已被删除');
      return;
    }
    showToast(`已删除《${shown.title}》`);
    onClose();
  };

  return (
    <Sheet visible={!!book} onClose={onClose}>
      {step === 'menu' ? (
        <View style={styles.root} testID="book-actions-sheet">
          <View style={styles.head}>
            <View style={styles.headIcon}>
              <Icon name="pages" size={18} color={colors.ink} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.title} numberOfLines={2}>
                {shown ? `《${shown.title}》` : ''}
              </Text>
              <Text style={styles.sub} numberOfLines={1}>
                {shown ? `${shown.author || '佚名'} · ${shown.ext || 'TXT'}` : ''}
              </Text>
            </View>
          </View>

          <View style={styles.menu}>
            <Pressable
              testID="book-action-rename"
              onPress={() => setStep('rename')}
              style={({ pressed }) => [styles.menuRow, pressed && styles.rowPressed]}
              accessibilityRole="button"
              accessibilityLabel="修改书名"
            >
              <View style={styles.menuIcon}>
                <Icon name="edit" size={17} color={colors.ink} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.menuLabel}>修改书名</Text>
                <Text style={styles.menuHint}>只改显示名称，不影响正文与进度</Text>
              </View>
              <Icon name="chevron" size={14} color={colors.ink3} />
            </Pressable>
            <Pressable
              testID="book-action-delete"
              onPress={() => {
                setError('');
                setStep('delete');
              }}
              style={({ pressed }) => [styles.menuRow, styles.menuRowLast, pressed && styles.rowPressed]}
              accessibilityRole="button"
              accessibilityLabel="删除书籍"
            >
              <View style={[styles.menuIcon, styles.menuIconDanger]}>
                <Icon name="trash" size={17} color={colors.error} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.menuLabel, { color: colors.error }]}>删除书籍</Text>
                <Text style={styles.menuHint}>从书架移除，并删除本机保存的正文</Text>
              </View>
              <Icon name="chevron" size={14} color={colors.ink3} />
            </Pressable>
          </View>

          <Pressable
            testID="book-actions-cancel"
            onPress={onClose}
            style={({ pressed }) => [styles.cancelBtn, pressed && { opacity: 0.72 }]}
            accessibilityRole="button"
            accessibilityLabel="取消"
          >
            <Text style={styles.cancelTxt}>取消</Text>
          </Pressable>
        </View>
      ) : step === 'rename' ? (
        <View style={styles.root} testID="book-actions-rename">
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
              onSubmitEditing={submitRename}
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
              style={({ pressed }) => [styles.cancelBtn, styles.actionBtn, pressed && { opacity: 0.72 }]}
              accessibilityRole="button"
              accessibilityLabel="取消修改书名"
            >
              <Text style={styles.cancelTxt}>取消</Text>
            </Pressable>
            <Pressable
              testID="rename-book-save"
              onPress={submitRename}
              style={({ pressed }) => [styles.saveBtn, pressed && { opacity: 0.82 }]}
              accessibilityRole="button"
              accessibilityLabel="保存书名"
            >
              <Text style={styles.saveTxt}>保存</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.root} testID="book-delete-sheet">
          <View style={styles.head}>
            <View style={[styles.headIcon, styles.menuIconDanger]}>
              <Icon name="trash" size={18} color={colors.error} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.title} numberOfLines={2}>
                {shown ? `删除《${shown.title}》？` : '删除书籍？'}
              </Text>
            </View>
          </View>

          <Text style={styles.confirmText}>
            这本书会从书架移除，同时删除本机已保存的正文与阅读进度；云端书架也会同步移除，删除后不可恢复。
          </Text>
          {error ? (
            <Text testID="book-delete-error" style={styles.error}>
              {error}
            </Text>
          ) : null}

          <View style={styles.actions}>
            <Pressable
              testID="book-delete-cancel"
              onPress={() => {
                setError('');
                if (initialStep === 'delete') onClose();
                else setStep('menu');
              }}
              disabled={deleting}
              style={({ pressed }) => [styles.cancelBtn, styles.actionBtn, pressed && { opacity: 0.72 }]}
              accessibilityRole="button"
              accessibilityLabel="取消删除"
            >
              <Text style={styles.cancelTxt}>取消</Text>
            </Pressable>
            <Pressable
              testID="book-delete-confirm"
              onPress={() => void confirmDelete()}
              disabled={deleting}
              style={({ pressed }) => [styles.dangerBtn, pressed && { opacity: 0.82 }, deleting && { opacity: 0.65 }]}
              accessibilityRole="button"
              accessibilityLabel="确认删除书籍"
            >
              {deleting ? (
                <ActivityIndicator size="small" color={colors.cream} />
              ) : (
                <Text style={styles.saveTxt}>确认删除</Text>
              )}
            </Pressable>
          </View>
        </View>
      )}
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
  title: { fontFamily: fonts.sans, fontSize: 20, lineHeight: 26, fontWeight: '700', color: colors.ink },
  sub: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2, marginTop: 1 },
  menu: {
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.cream,
    overflow: 'hidden',
    marginTop: 4,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  menuRowLast: { borderBottomWidth: 0 },
  rowPressed: { backgroundColor: colors.well },
  menuIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuIconDanger: { backgroundColor: 'rgba(176,67,45,0.10)' },
  menuLabel: { fontFamily: fonts.sans, fontSize: 15.5, lineHeight: 21, fontWeight: '600', color: colors.ink },
  menuHint: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, color: colors.ink2, marginTop: 1 },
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
  confirmText: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 22, color: colors.ink2, marginTop: 2 },
  error: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 17, color: colors.error, marginTop: -2 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 6 },
  actionBtn: { flex: 1 },
  cancelBtn: {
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
  dangerBtn: {
    flex: 1,
    height: 46,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.error,
  },
  saveTxt: { fontFamily: fonts.sans, fontSize: 15, fontWeight: '700', color: colors.cream },
});