import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fonts, radius } from '../theme';
import type { Book, Folder } from '../types';
import { Sheet } from './Sheet';
import { Icon } from './Icon';
import { Cover } from './Cover';

type Props = {
  visible: boolean;
  folder: Folder | null;
  books: Book[];
  onClose: () => void;
  onAddBooks: (folderId: string, bookIds: string[]) => void;
  onRemoveBook: (folderId: string, bookId: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onOpenBook: (bookId: string) => void;
};

/** 文件夹详情：查看/移出书籍、多选批量加入、删除文件夹 */
export function FolderSheet({
  visible,
  folder,
  books,
  onClose,
  onAddBooks,
  onRemoveBook,
  onDeleteFolder,
  onOpenBook,
}: Props) {
  const [mode, setMode] = useState<'list' | 'add'>('list');
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (!visible) {
      setMode('list');
      setSelected([]);
    }
  }, [visible]);

  const folderBooks = useMemo(
    () => (folder ? folder.bookIds.map((id) => books.find((b) => b.id === id)).filter((b): b is Book => !!b) : []),
    [folder, books]
  );
  const candidates = useMemo(
    () => (folder ? books.filter((b) => !folder.bookIds.includes(b.id)) : []),
    [folder, books]
  );

  if (!folder) return null;

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const confirmAdd = () => {
    if (!selected.length) return;
    onAddBooks(folder.id, selected);
    setSelected([]);
    setMode('list');
  };

  const confirmDelete = () => {
    onDeleteFolder(folder.id);
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={styles.body}>
        <View style={styles.head}>
          <View style={styles.headIcon}>
            <Icon name="folder" size={20} color={colors.tint} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.title} numberOfLines={1}>
              {folder.name}
            </Text>
            <Text style={styles.sub}>
              {mode === 'add' ? `选择要加入的书籍 · 已选 ${selected.length} 本` : `${folderBooks.length} 本书`}
            </Text>
          </View>
          {mode === 'add' ? (
            <Pressable onPress={() => { setMode('list'); setSelected([]); }} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="返回">
              <Icon name="back" size={18} color={colors.ink2} />
            </Pressable>
          ) : (
            <Pressable onPress={onClose} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="关闭">
              <Icon name="close" size={18} color={colors.ink2} />
            </Pressable>
          )}
        </View>

        {mode === 'list' ? (
          <>
            <View style={styles.actionsRow}>
              <Pressable onPress={() => setMode('add')} style={styles.primaryBtn} accessibilityRole="button">
                <Icon name="plus" size={16} color={colors.cream} />
                <Text style={styles.primaryText}>添加书籍</Text>
              </Pressable>
              <Pressable onPress={confirmDelete} style={styles.dangerBtn} accessibilityRole="button">
                <Icon name="trash" size={15} color={colors.error} />
                <Text style={styles.dangerText}>删除文件夹</Text>
              </Pressable>
            </View>

            {folderBooks.length === 0 ? (
              <View style={styles.empty}>
                <Text style={styles.emptyTitle}>文件夹还是空的</Text>
                <Text style={styles.emptySub}>点「添加书籍」，从书架里挑几本放进来</Text>
              </View>
            ) : (
              <View style={styles.list}>
                {folderBooks.map((b) => (
                  <View key={b.id} style={styles.row}>
                    <Pressable
                      style={styles.rowMain}
                      onPress={() => {
                        onClose();
                        onOpenBook(b.id);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`打开 ${b.title}`}
                    >
                      <Cover book={b} size="xs" style={{ width: 32, height: 46 }} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.bookTitle} numberOfLines={1}>
                          {b.title}
                        </Text>
                        <Text style={styles.bookSub} numberOfLines={1}>
                          {b.author || '佚名'} · 已读 {b.progress ?? 0}%
                        </Text>
                      </View>
                    </Pressable>
                    <Pressable
                      onPress={() => onRemoveBook(folder.id, b.id)}
                      style={styles.removeBtn}
                      accessibilityRole="button"
                      accessibilityLabel={`从文件夹移出${b.title}`}
                    >
                      <Icon name="minus" size={16} color={colors.ink2} />
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
            <Text style={styles.note}>移出文件夹不会删除书籍，书仍保留在你的书架上。</Text>
          </>
        ) : candidates.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>书架里的书都在这个文件夹里了</Text>
            <Text style={styles.emptySub}>可以回到「全部书籍」继续导入或搜索新书</Text>
          </View>
        ) : (
          <>
            <View style={styles.list}>
              {candidates.map((b) => {
                const on = selected.includes(b.id);
                return (
                  <Pressable
                      key={b.id}
                      onPress={() => toggle(b.id)}
                      style={[styles.row, on && styles.rowOn]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`选择 ${b.title}`}
                    >
                    <View style={[styles.checkbox, on && styles.checkboxOn]}>
                      {on ? <Icon name="check" size={13} color={colors.cream} /> : null}
                    </View>
                    <Cover book={b} size="xs" style={{ width: 32, height: 46 }} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.bookTitle} numberOfLines={1}>
                        {b.title}
                      </Text>
                      <Text style={styles.bookSub} numberOfLines={1}>
                        {b.author || '佚名'} · 已读 {b.progress ?? 0}%
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              onPress={confirmAdd}
              disabled={!selected.length}
              style={[styles.confirmBtn, !selected.length && { opacity: 0.4 }]}
              accessibilityRole="button"
            >
              <Text style={styles.confirmText}>加入文件夹{selected.length ? `（${selected.length}）` : ''}</Text>
            </Pressable>
          </>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 18, paddingTop: 14, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 19, fontWeight: '800', color: colors.ink, fontFamily: fonts.sans },
  sub: { fontSize: 12.5, color: colors.ink2, marginTop: 2, fontFamily: fonts.sans },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionsRow: { flexDirection: 'row', gap: 10 },
  primaryBtn: {
    flex: 1,
    height: 42,
    borderRadius: radius.control,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryText: { color: colors.cream, fontSize: 14, fontWeight: '700', fontFamily: fonts.sans },
  dangerBtn: {
    height: 42,
    paddingHorizontal: 14,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dangerText: { color: colors.error, fontSize: 13.5, fontWeight: '600', fontFamily: fonts.sans },
  list: { gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
  },
  rowOn: { borderColor: colors.ink, backgroundColor: colors.cream },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 },
  bookTitle: { fontSize: 14.5, fontWeight: '700', color: colors.ink, fontFamily: fonts.sans },
  bookSub: { fontSize: 12, color: colors.ink2, marginTop: 2, fontFamily: fonts.sans },
  removeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.glass,
  },
  checkboxOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  confirmBtn: {
    height: 46,
    borderRadius: radius.control,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  confirmText: { color: colors.cream, fontSize: 15, fontWeight: '700', fontFamily: fonts.sans },
  empty: { alignItems: 'center', paddingVertical: 28, gap: 6 },
  emptyTitle: { fontSize: 15, fontWeight: '700', color: colors.ink, fontFamily: fonts.sans },
  emptySub: { fontSize: 12.5, color: colors.ink2, textAlign: 'center', fontFamily: fonts.sans },
  note: { fontSize: 11.5, color: colors.ink3, textAlign: 'center', fontFamily: fonts.sans, marginTop: 2 },
});