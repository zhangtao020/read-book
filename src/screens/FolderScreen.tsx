import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts, radius, tabular, type Palette } from '../theme';
import { useDisplayMode, useEditorial, usePalette } from '../display';
import type { Book, Folder } from '../types';
import { folderPasswordValid } from '../folderLock';
import { cleanUserBookTitle } from '../books/title';
import { Icon } from '../components/Icon';
import { Cover } from '../components/Cover';
import { DUR, EASE_OUT, NATIVE } from '../motion';
import { useIsDesktop } from '../layout';
import { useStore } from '../store';
import { INK_PAPER, useInkMode } from '../ink';
import { InkGrain } from '../components/InkGrain';
import { useShelfVariant } from '../shelfVariant';

type Props = {
  visible: boolean;
  folder: Folder | null;
  books: Book[];
  /** 全部文件夹：添加书籍时排除已归入其他文件夹的书 */
  folders?: Folder[];
  onClose: () => void;
  onAddBooks: (folderId: string, bookIds: string[]) => void;
  onRemoveBook: (folderId: string, bookId: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onSetPassword: (folderId: string, password: string) => void;
  onRemovePassword: (folderId: string) => void;
  onOpenBook: (bookId: string) => void;
  onDownloadBook?: (book: Book) => void;
  onRequestDeleteBook?: (book: Book) => void;
  busyBookId?: string | null;
};

type Mode = 'list' | 'add' | 'lock';

/**
 * 文件夹详情：独立的全屏页面（不再是底部弹层）。
 * - 进入/退出动画区分平台：移动端整页轻淡入（去掉了 iOS 弹簧横向推入，消除打开时从右侧闪入的割裂感），桌面/Web 淡入缩放。
 * - 列表 / 添加书籍 / 密码加锁 三个子视图共用同一页头，返回键逐级回退。
 * - 加锁子视图的密码输入框做了键盘避让：键盘升起时页面底部留出键盘高度并把表单滚到底。
 */
export function FolderScreen({
  visible,
  folder,
  books,
  folders = [],
  onClose,
  onAddBooks,
  onRemoveBook,
  onDeleteFolder,
  onSetPassword,
  onRemovePassword,
  onOpenBook,
  onDownloadBook,
  onRequestDeleteBook,
  busyBookId,
}: Props) {
  const { colors, styles } = useThemed();
  const desktop = useIsDesktop();
  const insets = useSafeAreaInsets();
  const isIOS = Platform.OS === 'ios';
  const ink = useInkMode();
  const { renameBook, showToast } = useStore();

  const [mounted, setMounted] = useState(visible);
  const [snap, setSnap] = useState<Folder | null>(folder);
  const [mode, setMode] = useState<Mode>('list');
  const [selected, setSelected] = useState<string[]>([]);
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [pwdFocus, setPwdFocus] = useState<0 | 1 | 2>(0);
  const [kb, setKb] = useState(0);
  /** 页内改名：不关闭文件夹、不跳回书架，避免已加锁文件夹需要再次输密码 */
  const [renameTarget, setRenameTarget] = useState<Book | null>(null);
  /** 页内操作菜单：文件夹设置 / 单本书的更多操作 */
  const [menu, setMenu] = useState<{ kind: 'folder' } | { kind: 'book'; book: Book } | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [renameError, setRenameError] = useState('');
  const [renameFocused, setRenameFocused] = useState(false);
  const renameInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);

  const anim = useRef(new Animated.Value(0)).current;
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const renameFocusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const closeRename = () => {
    if (renameFocusTimer.current) clearTimeout(renameFocusTimer.current);
    setRenameTarget(null);
    setRenameTitle('');
    setRenameError('');
    setRenameFocused(false);
    if (Platform.OS !== 'web') Keyboard.dismiss();
  };

  const openRename = (book: Book) => {
    if (renameFocusTimer.current) clearTimeout(renameFocusTimer.current);
    setMenu(null);
    setRenameTarget(book);
    setRenameTitle(book.title);
    setRenameError('');
    setRenameFocused(false);
    renameFocusTimer.current = setTimeout(() => renameInputRef.current?.focus(), 140);
  };

  const submitRename = () => {
    if (!renameTarget) return;
    const next = cleanUserBookTitle(renameTitle);
    if (!next) {
      setRenameError('书名不能为空');
      return;
    }
    if (next === renameTarget.title) {
      closeRename();
      return;
    }
    const ok = renameBook(renameTarget.id, next);
    if (!ok) {
      setRenameError('没有找到这本书，可能已被移出书架');
      return;
    }
    showToast('书名已修改');
    closeRename();
  };

  // 进入时重置子视图状态；退出动画期间保留当前内容，避免页面在关闭瞬间闪回列表
  useEffect(() => {
    if (visible) {
      setMode('list');
      setSelected([]);
      setPassword('');
      setPassword2('');
      setPwdError('');
      setPwdFocus(0);
      setKb(0);
      setMenu(null);
      if (renameFocusTimer.current) clearTimeout(renameFocusTimer.current);
      setRenameTarget(null);
      setRenameTitle('');
      setRenameError('');
      setRenameFocused(false);
      if (folder) setSnap(folder);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, folder?.id]);

  // 全屏页面的进入 / 退出动画
  useEffect(() => {
    if (visible) {
      setMounted(true);
      anim.stopAnimation();
      anim.setValue(0);
      if (desktop) {
        Animated.timing(anim, { toValue: 1, duration: DUR.base, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
      } else {
        Animated.timing(anim, { toValue: 1, duration: 180, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
      }
    } else if (mounted) {
      anim.stopAnimation();
      Animated.timing(anim, {
        toValue: 0,
        duration: desktop ? DUR.fast : 150,
        easing: EASE_OUT,
        useNativeDriver: NATIVE,
      }).start(({ finished }) => {
        if (finished) {
          setMounted(false);
          setKb(0);
        }
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // 软键盘高度（原生端）：加锁视图里的密码输入框需要避让
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const showEvent = isIOS ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = isIOS ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKb(e?.endCoordinates?.height ?? 0);
      if (revealTimer.current) clearTimeout(revealTimer.current);
      revealTimer.current = setTimeout(
        () => scrollRef.current?.scrollToEnd({ animated: true }),
        isIOS ? 260 : 140,
      );
    });
    const hideSub = Keyboard.addListener(hideEvent, () => setKb(0));
    return () => {
      showSub.remove();
      hideSub.remove();
      if (revealTimer.current) clearTimeout(revealTimer.current);
    };
  }, [isIOS]);

  const data = folder ?? snap;
  const folderBooks = useMemo(
    () => (data ? data.bookIds.map((id) => books.find((b) => b.id === id)).filter((b): b is Book => !!b) : []),
    [data, books],
  );
  const otherFolderBookIds = useMemo(
    () => new Set(folders.filter((f) => f.id !== data?.id).flatMap((f) => f.bookIds)),
    [folders, data?.id],
  );
  const candidates = useMemo(
    () => (data ? books.filter((b) => !data.bookIds.includes(b.id) && !otherFolderBookIds.has(b.id)) : []),
    [data, books, otherFolderBookIds],
  );

  if (!data || !mounted) return null;

  const folderCount = folderBooks.length;
  const avgPct = folderCount
    ? Math.round(folderBooks.reduce((s, b) => s + (b.progress ?? 0), 0) / folderCount)
    : 0;
  const coverStack = folderBooks.slice(0, 3);

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleAll = () => {
    setSelected((prev) => (prev.length >= candidates.length ? [] : candidates.map((b) => b.id)));
  };

  const confirmAdd = () => {
    if (!selected.length) return;
    onAddBooks(data.id, selected);
    setSelected([]);
    setMode('list');
  };

  const confirmDelete = () => {
    onDeleteFolder(data.id);
    onClose();
  };

  const backToList = () => {
    setMenu(null);
    setMode('list');
    setSelected([]);
    setPassword('');
    setPassword2('');
    setPwdError('');
    setPwdFocus(0);
  };

  const confirmSavePassword = () => {
    if (!folderPasswordValid(password)) {
      setPwdError('密码长度需为 4–32 位');
      return;
    }
    if (password !== password2) {
      setPwdError('两次输入的密码不一致');
      return;
    }
    onSetPassword(data.id, password);
    setPassword('');
    setPassword2('');
    setPwdError('');
    setPwdFocus(0);
    setMode('list');
  };

  const confirmRemoveLock = () => {
    onRemovePassword(data.id);
    backToList();
  };

  // 聚焦密码框时延迟滚动到底部，保证输入框与「设置密码」按钮都在键盘之上
  const revealPasswordFields = () => {
    if (Platform.OS === 'web') return;
    if (revealTimer.current) clearTimeout(revealTimer.current);
    revealTimer.current = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), isIOS ? 280 : 160);
  };

  const handleRequestClose = () => {
    if (renameTarget) {
      closeRename();
      return;
    }
    if (menu) {
      setMenu(null);
      return;
    }
    if (mode !== 'list') {
      backToList();
      return;
    }
    onCloseRef.current();
  };

  const viewTitle = mode === 'add' ? '添加书籍' : data.lock ? '修改密码' : '文件夹加锁';

  const deskOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  const deskScale = anim.interpolate({ inputRange: [0, 1], outputRange: [0.985, 1] });

  const kbOn = kb > 0;
  const bottomPad = kbOn ? kb + 32 : Math.max(insets.bottom, 16) + (mode === 'add' ? 28 : 32);

  return (
    <Modal visible={mounted} animationType="none" onRequestClose={handleRequestClose} statusBarTranslucent>
      <View style={[styles.root, ink && styles.rootInk]}>
      <Animated.View
        style={[
          styles.page,
          desktop
            ? { opacity: deskOpacity, transform: [{ scale: deskScale }] }
            : { opacity: anim },
        ]}
      >
        {/* 顶部导航：列表态只留返回与设置，标题落在正文刊头；子视图显示页名 */}
        <View style={[styles.topBar, { paddingTop: Math.max(insets.top, desktop ? 16 : 8) + (desktop ? 8 : 4) }]}>
          <View style={[styles.topInner, desktop && styles.colDesk]}>
            <Pressable
              onPress={mode === 'list' ? onClose : backToList}
              style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={mode === 'list' ? '返回书架' : '返回文件夹'}
            >
              <Icon name="back" size={19} color={colors.ink} strokeWidth={2} />
            </Pressable>
            {mode === 'list' ? (
              <View style={{ flex: 1 }} />
            ) : (
              <Text style={styles.navTitle} numberOfLines={1}>
                {viewTitle}
              </Text>
            )}
            {mode === 'list' ? (
              <Pressable
                testID="folder-more"
                onPress={() => setMenu({ kind: 'folder' })}
                style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="文件夹设置"
              >
                <Icon name="more" size={19} color={colors.ink} strokeWidth={2} />
              </Pressable>
            ) : (
              <View style={styles.topSpacer} />
            )}
          </View>
        </View>

        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={[styles.scroll, desktop && styles.scrollDesk, { paddingBottom: bottomPad }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={isIOS ? 'interactive' : 'on-drag'}
        >
          {mode === 'list' ? (
            <>
              {/* 文件夹页头卡片：标签 + 刊名 + 统计 + 封面叠放 + 主操作 */}
              <View style={styles.headCard}>
                <View style={styles.headTop}>
                  <View style={styles.headMain}>
                    <View style={styles.kickerRow}>
                      <View style={styles.kickerMark} />
                      <Text style={styles.kickerTxt}>文件夹</Text>
                      {data.lock ? (
                        <View style={styles.lockChip}>
                          <Icon name="lock" size={10} color={colors.tint} strokeWidth={2.2} />
                          <Text style={styles.lockChipTxt}>已加锁</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.headTitle} numberOfLines={2}>
                      {data.name}
                    </Text>
                    <Text style={[styles.headMeta, tabular]}>
                      {folderCount} 本书 · {folderCount ? `平均已读 ${avgPct}%` : '等待添书'}
                    </Text>
                  </View>
                  <View style={styles.headStack}>
                    {coverStack.length ? (
                      coverStack.map((b, idx) => (
                        <View
                          key={b.id}
                          style={[
                            styles.stackItem,
                            idx > 0 && styles.stackItemOverlap,
                            { zIndex: 10 - idx, transform: [{ rotate: idx === 0 ? '-7deg' : idx === 1 ? '0deg' : '7deg' }] },
                          ]}
                        >
                          <Cover book={b} size="xs" width={40} style={{ width: 40, height: 57 }} />
                        </View>
                      ))
                    ) : (
                      <View style={styles.stackEmpty}>
                        <Icon name="folder" size={22} color={colors.ink3} strokeWidth={1.8} />
                      </View>
                    )}
                    {folderCount > 3 ? (
                      <View style={styles.stackMore}>
                        <Text style={styles.stackMoreTxt}>+{folderCount - 3}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
                <Pressable
                  onPress={() => setMode('add')}
                  style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel="添加书籍"
                >
                  <Icon name="plus" size={16} color={colors.cream} strokeWidth={2.2} />
                  <Text style={styles.primaryTxt}>添加书籍</Text>
                </Pressable>
              </View>

              {/* 书籍列表：每行只留一个「⋯」，改名/下载/移出/删除收进菜单 */}
              {folderBooks.length === 0 ? (
                <View style={styles.empty}>
                  <View style={styles.emptyIcon}>
                    <Icon name="folder" size={24} color={colors.ink3} strokeWidth={1.8} />
                  </View>
                  <Text style={styles.emptyTitle}>文件夹里还没有书</Text>
                  <Text style={styles.emptySub}>点上方「添加书籍」，从书架里挑几本放进来。</Text>
                </View>
              ) : (
                <View style={styles.list}>
                  {folderBooks.map((b, idx) => (
                    <View
                      key={b.id}
                      style={[styles.row, idx === folderBooks.length - 1 && styles.rowLast]}
                    >
                      <Pressable
                        style={styles.rowMain}
                        onPress={() => {
                          onClose();
                          onOpenBook(b.id);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`打开 ${b.title}`}
                      >
                        <Cover book={b} size="xs" width={38} style={{ width: 38, height: 54 }} />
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
                        testID={`folder-more-${b.id}`}
                        onPress={() => setMenu({ kind: 'book', book: b })}
                        style={({ pressed }) => [styles.moreBtn, pressed && styles.pressed]}
                        accessibilityRole="button"
                        accessibilityLabel={`${b.title} 的更多操作`}
                      >
                        <Icon name="more" size={18} color={colors.ink2} strokeWidth={2} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              )}
              <Text style={styles.note}>点「⋯」管理单本书；移出文件夹不会删除书籍。</Text>
            </>
          ) : mode === 'lock' ? (
            <>
              <View style={styles.lockInfo}>
                <View style={styles.lockInfoIcon}>
                  <Icon name="lock" size={18} color={colors.tint} />
                </View>
                <Text style={styles.lockInfoTxt}>
                  {data.lock
                    ? '文件夹已加锁。保存新密码后，下次打开文件夹需输入新密码。'
                    : '设置后每次打开这个文件夹都需要输入密码，请牢记密码。'}
                </Text>
              </View>
              <View style={styles.formCard}>
                <View style={styles.field}>
                  <Text style={styles.label}>{data.lock ? '新密码' : '密码'}</Text>
                  <TextInput
                    testID="folder-lock-password"
                    value={password}
                    onChangeText={(v) => {
                      setPassword(v);
                      if (pwdError) setPwdError('');
                    }}
                    placeholder={data.lock ? '输入新密码（4–32 位）' : '设置密码（4–32 位）'}
                    placeholderTextColor={colors.ink3}
                    secureTextEntry
                    autoFocus
                    maxLength={32}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="next"
                    onFocus={() => {
                      setPwdFocus(1);
                      revealPasswordFields();
                    }}
                    onBlur={() => setPwdFocus((f) => (f === 1 ? 0 : f))}
                    style={[styles.pwdInput, pwdFocus === 1 && styles.pwdInputFocused]}
                    selectionColor={colors.tint}
                  />
                </View>
                <View style={styles.field}>
                  <Text style={styles.label}>确认密码</Text>
                  <TextInput
                    testID="folder-lock-password2"
                    value={password2}
                    onChangeText={(v) => {
                      setPassword2(v);
                      if (pwdError) setPwdError('');
                    }}
                    placeholder="再输入一次密码"
                    placeholderTextColor={colors.ink3}
                    secureTextEntry
                    maxLength={32}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="done"
                    onFocus={() => {
                      setPwdFocus(2);
                      revealPasswordFields();
                    }}
                    onBlur={() => setPwdFocus((f) => (f === 2 ? 0 : f))}
                    onSubmitEditing={confirmSavePassword}
                    style={[
                      styles.pwdInput,
                      pwdFocus === 2 && styles.pwdInputFocused,
                      pwdError ? styles.pwdInputError : null,
                    ]}
                    selectionColor={colors.tint}
                  />
                </View>
                {pwdError ? (
                  <Text testID="folder-lock-error" style={styles.pwdError}>
                    {pwdError}
                  </Text>
                ) : null}
                <Pressable
                  testID="folder-lock-save"
                  onPress={confirmSavePassword}
                  disabled={!password || !password2}
                  style={({ pressed }) => [
                    styles.confirmBtn,
                    (!password || !password2) && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                >
                  <Text style={styles.confirmTxt}>{data.lock ? '保存新密码' : '设置密码'}</Text>
                </Pressable>
              </View>
              {data.lock ? (
                <Pressable
                  testID="folder-lock-remove"
                  onPress={confirmRemoveLock}
                  style={({ pressed }) => [styles.removeLockBtn, pressed && styles.pressed]}
                  accessibilityRole="button"
                >
                  <Icon name="lock" size={14} color={colors.error} />
                  <Text style={styles.removeLockTxt}>取消加锁</Text>
                </Pressable>
              ) : null}
            </>
          ) : candidates.length === 0 ? (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Icon name="check" size={22} color={colors.ink3} strokeWidth={2} />
              </View>
              <Text style={styles.emptyTitle}>没有可添加的书了</Text>
              <Text style={styles.emptySub}>书架上的书都已经收进文件夹（本文件夹或其他文件夹）。</Text>
            </View>
          ) : (
            <>
              <View style={styles.sectionHead}>
                <Text style={styles.sectionTitle}>从书架选择</Text>
                <Pressable onPress={toggleAll} hitSlop={8} accessibilityRole="button" accessibilityLabel="全选或取消全选">
                  <Text style={styles.selectAllTxt}>
                    {selected.length >= candidates.length ? '取消全选' : '全选'}
                  </Text>
                </Pressable>
              </View>
              <View style={styles.pickList}>
                {candidates.map((b, idx) => {
                  const on = selected.includes(b.id);
                  return (
                    <Pressable
                      key={b.id}
                      onPress={() => toggle(b.id)}
                      style={({ pressed }) => [
                        styles.pickRow,
                        idx === candidates.length - 1 && styles.rowLast,
                        on && styles.pickRowOn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`选择 ${b.title}`}
                    >
                      <View style={[styles.checkbox, on && styles.checkboxOn]}>
                        {on ? <Icon name="check" size={13} color={colors.cream} strokeWidth={2.4} /> : null}
                      </View>
                      <Cover book={b} size="xs" width={38} style={{ width: 38, height: 54 }} />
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
            </>
          )}
        </ScrollView>

        {mode === 'add' ? (
          <View
            style={[
              styles.footer,
              desktop && styles.footerDesk,
              { paddingBottom: Math.max(insets.bottom, 12) + 10 },
            ]}
          >
            <Pressable
              onPress={confirmAdd}
              disabled={!selected.length}
              style={({ pressed }) => [
                styles.confirmBtn,
                !selected.length && styles.disabled,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="加入文件夹"
            >
              <Text style={styles.confirmTxt}>加入文件夹{selected.length ? `（${selected.length}）` : ''}</Text>
            </Pressable>
          </View>
        ) : null}

        {/* 页内操作菜单：文件夹设置 / 单本书的更多操作 */}
        {menu ? (
          <View style={[styles.menuLayer, desktop && styles.menuLayerDesk]}>
            <Pressable
              style={styles.sheetBackdrop}
              onPress={() => setMenu(null)}
              accessibilityRole="button"
              accessibilityLabel="关闭操作菜单"
            />
            <View
              testID="folder-action-sheet"
              style={[
                styles.menuSheet,
                desktop && styles.menuSheetDesk,
                { marginBottom: desktop ? 0 : Math.max(insets.bottom, 12) + 8 },
              ]}
            >
              {!desktop ? <View style={styles.renameGrab} /> : null}
              {menu.kind === 'folder' ? (
                <>
                  <Text style={styles.menuLabel}>文件夹设置</Text>
                  <Text style={styles.menuTitle} numberOfLines={1}>
                    {data.name}
                  </Text>
                  <View style={styles.menuList}>
                    <Pressable
                      testID="folder-lock-manage"
                      onPress={() => {
                        setMenu(null);
                        setPassword('');
                        setPassword2('');
                        setPwdError('');
                        setPwdFocus(0);
                        setMode('lock');
                      }}
                      style={({ pressed }) => [styles.menuItem, pressed && styles.menuItemPressed]}
                      accessibilityRole="button"
                      accessibilityLabel={data.lock ? '修改文件夹密码或取消加锁' : '给文件夹加锁'}
                    >
                      <View style={[styles.menuItemIcon, data.lock && styles.menuItemIconLocked]}>
                        <Icon name="lock" size={17} color={data.lock ? colors.tint : colors.ink2} strokeWidth={1.8} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.menuItemTitle}>
                          {data.lock ? '修改密码或取消加锁' : '给文件夹加锁'}
                        </Text>
                        <Text style={styles.menuItemSub}>
                          {data.lock ? '已加锁，打开时需要输入密码' : '打开前需要输入密码'}
                        </Text>
                      </View>
                      <Icon name="chevron" size={16} color={colors.ink3} />
                    </Pressable>
                    <View style={styles.menuDivider} />
                    <Pressable
                      testID="folder-delete-folder"
                      onPress={() => {
                        setMenu(null);
                        confirmDelete();
                      }}
                      style={({ pressed }) => [styles.menuItem, pressed && styles.menuItemPressed]}
                      accessibilityRole="button"
                      accessibilityLabel="删除文件夹"
                    >
                      <View style={[styles.menuItemIcon, styles.menuItemIconDanger]}>
                        <Icon name="trash" size={17} color={colors.error} strokeWidth={1.8} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.menuItemTitle, styles.menuItemTitleDanger]}>删除文件夹</Text>
                        <Text style={styles.menuItemSub}>只删除文件夹，里面的书会留在书架</Text>
                      </View>
                    </Pressable>
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.menuLabel}>书籍操作</Text>
                  <Text style={styles.menuTitle} numberOfLines={2}>
                    {menu.book.title}
                  </Text>
                  <View style={styles.menuList}>
                    <Pressable
                      testID={`folder-rename-${menu.book.id}`}
                      onPress={() => openRename(menu.book)}
                      style={({ pressed }) => [styles.menuItem, pressed && styles.menuItemPressed]}
                      accessibilityRole="button"
                      accessibilityLabel={`修改 ${menu.book.title} 的书名`}
                    >
                      <View style={styles.menuItemIcon}>
                        <Icon name="edit" size={17} color={colors.ink2} strokeWidth={1.8} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.menuItemTitle}>修改书名</Text>
                        <Text style={styles.menuItemSub}>只改书架上的显示名称</Text>
                      </View>
                    </Pressable>
                    {onDownloadBook ? (
                      <>
                        <View style={styles.menuDivider} />
                        <Pressable
                          testID={`folder-download-${menu.book.id}`}
                          disabled={busyBookId === menu.book.id}
                          onPress={() => {
                            const target = menu.book;
                            setMenu(null);
                            onDownloadBook(target);
                          }}
                          style={({ pressed }) => [
                            styles.menuItem,
                            busyBookId === menu.book.id && styles.disabled,
                            pressed && styles.menuItemPressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel={`下载 ${menu.book.title} 到本机`}
                        >
                          <View style={styles.menuItemIcon}>
                            {busyBookId === menu.book.id ? (
                              <ActivityIndicator size="small" color={colors.tint} />
                            ) : (
                              <Icon name="download" size={17} color={colors.ink2} strokeWidth={1.8} />
                            )}
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.menuItemTitle}>下载到本机</Text>
                            <Text style={styles.menuItemSub}>
                              {busyBookId === menu.book.id ? '正在下载…' : '离线也能阅读'}
                            </Text>
                          </View>
                        </Pressable>
                      </>
                    ) : null}
                    <View style={styles.menuDivider} />
                    <Pressable
                      testID={`folder-remove-${menu.book.id}`}
                      onPress={() => {
                        const target = menu.book;
                        setMenu(null);
                        onRemoveBook(data.id, target.id);
                      }}
                      style={({ pressed }) => [styles.menuItem, pressed && styles.menuItemPressed]}
                      accessibilityRole="button"
                      accessibilityLabel={`从文件夹移出${menu.book.title}`}
                    >
                      <View style={styles.menuItemIcon}>
                        <Icon name="minus" size={17} color={colors.ink2} strokeWidth={1.8} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.menuItemTitle}>移出文件夹</Text>
                        <Text style={styles.menuItemSub}>书仍保留在书架</Text>
                      </View>
                    </Pressable>
                    {onRequestDeleteBook ? (
                      <>
                        <View style={styles.menuDivider} />
                        <Pressable
                          testID={`folder-delete-${menu.book.id}`}
                          onPress={() => {
                            const target = menu.book;
                            setMenu(null);
                            onRequestDeleteBook(target);
                          }}
                          style={({ pressed }) => [styles.menuItem, pressed && styles.menuItemPressed]}
                          accessibilityRole="button"
                          accessibilityLabel={`删除 ${menu.book.title}`}
                        >
                          <View style={[styles.menuItemIcon, styles.menuItemIconDanger]}>
                            <Icon name="trash" size={17} color={colors.error} strokeWidth={1.8} />
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={[styles.menuItemTitle, styles.menuItemTitleDanger]}>删除书籍</Text>
                            <Text style={styles.menuItemSub}>从书架彻底删除这本书</Text>
                          </View>
                        </Pressable>
                      </>
                    ) : null}
                  </View>
                </>
              )}
              <Pressable
                testID="folder-menu-cancel"
                onPress={() => setMenu(null)}
                style={({ pressed }) => [styles.menuCancel, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="取消"
              >
                <Text style={styles.menuCancelTxt}>取消</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {/* 页内改名弹层：留在当前文件夹页面，不解锁/跳转回书架 */}
        {renameTarget ? (
          <View style={[styles.renameLayer, desktop && styles.renameLayerDesk]}>
            <Pressable
              style={styles.renameBackdrop}
              onPress={closeRename}
              accessibilityRole="button"
              accessibilityLabel="关闭修改书名"
            />
            <View
              testID="folder-rename-sheet"
              style={[
                styles.renameSheet,
                desktop && styles.renameSheetDesk,
                { marginBottom: desktop ? 0 : (kbOn ? kb : 0) + Math.max(insets.bottom, 12) + 8 },
              ]}
            >
              {!desktop ? <View style={styles.renameGrab} /> : null}
              <View style={styles.renameHead}>
                <View style={styles.renameHeadIcon}>
                  <Icon name="edit" size={18} color={colors.ink} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.renameTitle}>修改书名</Text>
                  <Text style={styles.renameSub} numberOfLines={1}>
                    原书名：{renameTarget.title}
                  </Text>
                </View>
                <Pressable
                  testID="folder-rename-close"
                  onPress={closeRename}
                  style={({ pressed }) => [styles.renameCloseBtn, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel="关闭修改书名"
                >
                  <Icon name="close" size={15} color={colors.ink2} />
                </Pressable>
              </View>

              <View
                style={[
                  styles.renameField,
                  renameFocused && styles.renameFieldFocused,
                  renameError ? styles.renameFieldError : null,
                ]}
              >
                <TextInput
                  ref={renameInputRef}
                  testID="rename-book-input"
                  value={renameTitle}
                  onChangeText={(v) => {
                    setRenameTitle(v);
                    if (renameError) setRenameError('');
                  }}
                  onFocus={() => setRenameFocused(true)}
                  onBlur={() => setRenameFocused(false)}
                  onSubmitEditing={submitRename}
                  placeholder="输入新的书名"
                  placeholderTextColor={colors.ink3}
                  maxLength={80}
                  returnKeyType="done"
                  selectTextOnFocus
                  style={styles.renameInput}
                  selectionColor={colors.tint}
                  accessibilityLabel="书名输入框"
                />
                {renameTitle ? (
                  <Pressable
                    testID="rename-book-clear"
                    onPress={() => {
                      setRenameTitle('');
                      setRenameError('');
                      renameInputRef.current?.focus();
                    }}
                    hitSlop={8}
                    style={({ pressed }) => [styles.renameClearBtn, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel="清空书名"
                  >
                    <Icon name="close" size={13} color={colors.ink2} />
                  </Pressable>
                ) : null}
              </View>
              {renameError ? (
                <Text testID="rename-book-error" style={styles.renameError}>
                  {renameError}
                </Text>
              ) : (
                <Text style={styles.renameHint}>只修改书架上的显示名称，不改动正文与阅读进度。</Text>
              )}

              <View style={styles.renameActions}>
                <Pressable
                  testID="rename-book-cancel"
                  onPress={closeRename}
                  style={({ pressed }) => [styles.renameCancelBtn, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel="取消修改书名"
                >
                  <Text style={styles.renameCancelTxt}>取消</Text>
                </Pressable>
                <Pressable
                  testID="rename-book-save"
                  onPress={submitRename}
                  style={({ pressed }) => [styles.renameSaveBtn, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel="保存书名"
                >
                  <Text style={styles.renameSaveTxt}>保存</Text>
                </Pressable>
              </View>
            </View>
          </View>
        ) : null}
      </Animated.View>
      {ink ? <InkGrain /> : null}
      </View>
    </Modal>
  );
}

/**
 * 主题化样式：色板随时间 / 模式切换重建。
 * 纸质书皮肤 + 日间时，文件夹整页（沉浸式全屏页）改用编辑式纸面色板，
 * 与书架纸面 #EFECE2 / 抬升卡 #F8F5EC / 墨色 #1B1A17 完全一致，关闭/打开时不再出现色差。
 */
function useThemed() {
  const base = usePalette();
  const ed = useEditorial();
  const mode = useDisplayMode();
  const variant = useShelfVariant();
  const colors = React.useMemo<Palette>(() => {
    if (variant !== 'editorial' || mode !== 'day') return base;
    return {
      ...base,
      canvas: ed.paper,
      well: ed.paper2,
      hairline: ed.hair,
      ink: ed.ink,
      ink2: ed.ink2,
      ink3: ed.ink3,
      tint: ed.seal,
      tintSoft: 'rgba(178,53,34,0.10)',
      amberWash: ed.sealSoft,
      glow: ed.paper2,
      mist: ed.paper2,
      warm: ed.paperHi,
      cream: ed.onInk,
      glass: ed.paperHi,
      glassClear: ed.paperSel,
      rim: ed.hair,
    };
  }, [base, ed, mode, variant]);
  const classic = variant === 'classic';
  const styles = React.useMemo(() => makeStyles(colors, classic), [colors, classic]);
  return { colors, styles };
}

const makeStyles = (colors: Palette, classic: boolean) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  rootInk: { backgroundColor: INK_PAPER },
  page: { flex: 1 },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.4 },

  topBar: { paddingHorizontal: 20, paddingBottom: 4 },
  topInner: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  colDesk: { maxWidth: 1040, width: '100%', alignSelf: 'center' },
  navBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navTitle: { flex: 1, minWidth: 0, fontSize: 17, fontWeight: '700', color: colors.ink, fontFamily: fonts.sans },
  topSpacer: { width: 38 },

  scroll: { paddingHorizontal: 20, paddingTop: 8 },
  scrollDesk: { maxWidth: 1080, width: '100%', alignSelf: 'center', paddingTop: 16 },

  headCard: {
    marginTop: 4,
    paddingHorizontal: 16,
    paddingTop: 15,
    paddingBottom: 16,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairline,
    borderTopWidth: 2,
    borderTopColor: colors.tint,
    borderRadius: classic ? 16 : 2,
  },
  headTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  headMain: { flex: 1, minWidth: 0 },
  kickerRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 },
  kickerMark: { width: 6, height: 6, borderRadius: 1, backgroundColor: colors.tint },
  kickerTxt: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '600',
    color: colors.ink2,
    letterSpacing: 1.4,
    fontFamily: fonts.sans,
  },
  lockChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.tintSoft,
    marginLeft: 2,
  },
  lockChipTxt: { fontSize: 10.5, lineHeight: 14, fontWeight: '600', color: colors.tint, fontFamily: fonts.sans },
  headTitle: {
    fontFamily: fonts.serif,
    fontSize: 26,
    lineHeight: 33,
    fontWeight: '700',
    color: colors.ink,
    letterSpacing: 0.2,
  },
  headMeta: { fontSize: 12.5, lineHeight: 18, color: colors.ink2, fontFamily: fonts.sans, marginTop: 6 },
  headStack: { flexDirection: 'row', alignItems: 'center', paddingTop: 2, paddingLeft: 12, paddingRight: 4 },
  stackItem: { width: 40, height: 57 },
  stackItemOverlap: { marginLeft: -22 },
  stackEmpty: {
    width: 56,
    height: 56,
    borderRadius: classic ? 14 : 4,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.hairline,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stackMore: {
    position: 'absolute',
    right: 0,
    bottom: 4,
    zIndex: 20,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: radius.pill,
    backgroundColor: colors.ink,
  },
  stackMoreTxt: { fontSize: 10.5, lineHeight: 14, fontWeight: '700', color: colors.cream, fontFamily: fonts.sans },
  primaryBtn: {
    marginTop: 16,
    height: 44,
    borderRadius: classic ? 14 : radius.control,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryTxt: { color: colors.cream, fontSize: 14.5, fontWeight: '700', fontFamily: fonts.sans },
  rule: { height: 1, backgroundColor: colors.hairline, marginTop: 18 },

  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    marginTop: 4,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 12.5, fontWeight: '600', color: colors.ink2, fontFamily: fonts.sans },
  selectAllTxt: { fontSize: 13, fontWeight: '600', color: colors.tint, fontFamily: fonts.sans },

  list: { marginTop: 14 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  rowLast: { borderBottomWidth: 0 },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14, minWidth: 0, paddingRight: 8 },
  bookTitle: { fontFamily: fonts.serif, fontSize: 17, lineHeight: 23, fontWeight: '600', color: colors.ink },
  bookSub: { fontSize: 12.5, lineHeight: 17, color: colors.ink2, marginTop: 3, fontFamily: fonts.sans },
  moreBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cream,
  },
  checkboxOn: { backgroundColor: colors.ink, borderColor: colors.ink },

  pickList: {
    marginTop: 2,
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
    overflow: 'hidden',
  },
  pickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  pickRowOn: { backgroundColor: colors.cream },

  empty: {
    alignItems: 'center',
    paddingVertical: 56,
    paddingHorizontal: 24,
    gap: 10,
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: { fontSize: 19, fontWeight: '700', color: colors.ink, fontFamily: fonts.serif, textAlign: 'center' },
  emptySub: {
    fontSize: 13,
    color: colors.ink2,
    textAlign: 'center',
    lineHeight: 20,
    fontFamily: fonts.sans,
    maxWidth: 300,
  },
  note: {
    fontSize: 12,
    color: colors.ink3,
    textAlign: 'center',
    lineHeight: 18,
    fontFamily: fonts.sans,
    paddingHorizontal: 16,
    marginTop: 20,
  },

  lockInfo: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radius.panel,
    backgroundColor: colors.well,
  },
  lockInfoIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.glass,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockInfoTxt: { flex: 1, fontSize: 13, lineHeight: 20, color: colors.ink2, fontFamily: fonts.sans },
  formCard: {
    marginTop: 14,
    backgroundColor: colors.glass,
    borderRadius: radius.hero,
    borderWidth: 1,
    borderColor: colors.hairline,
    padding: 16,
    gap: 14,
  },
  field: { gap: 7 },
  label: { fontSize: 12.5, fontWeight: '700', color: colors.ink2, letterSpacing: 0.4, fontFamily: fonts.sans },
  pwdInput: {
    height: 48,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.cream,
    paddingHorizontal: 14,
    fontFamily: fonts.sans,
    fontSize: 15.5,
    color: colors.ink,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null),
  },
  pwdInputFocused: { borderColor: colors.tint },
  pwdInputError: { borderColor: colors.error },
  pwdError: { fontSize: 12.5, color: colors.error, fontFamily: fonts.sans, marginTop: -4 },
  confirmBtn: {
    height: 48,
    borderRadius: radius.control,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmTxt: { color: colors.cream, fontSize: 15, fontWeight: '700', fontFamily: fonts.sans },
  removeLockBtn: {
    marginTop: 12,
    height: 46,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  removeLockTxt: { fontSize: 14, fontWeight: '600', color: colors.error, fontFamily: fonts.sans },

  menuLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    alignItems: 'center',
    zIndex: 30,
  },
  menuLayerDesk: { justifyContent: 'center' },
  sheetBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(22,20,16,0.28)',
  },
  menuSheet: {
    width: '100%',
    maxWidth: 560,
    backgroundColor: colors.glass,
    borderTopLeftRadius: radius.hero,
    borderTopRightRadius: radius.hero,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.hairline,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 14,
    zIndex: 31,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 -18px 50px rgba(20,18,14,0.18)' } as any)
      : {
          shadowColor: '#14120E',
          shadowOpacity: 0.18,
          shadowRadius: 24,
          shadowOffset: { width: 0, height: -8 },
          elevation: 18,
        }),
  },
  menuSheetDesk: {
    maxWidth: 400,
    borderRadius: radius.hero,
    borderBottomWidth: 1,
    paddingTop: 20,
    paddingBottom: 14,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 24px 60px rgba(20,18,14,0.2)' } as any)
      : null),
  },
  menuLabel: { fontFamily: fonts.sans, fontSize: 12.5, color: colors.ink2, fontWeight: '600' },
  menuTitle: {
    fontFamily: fonts.serif,
    fontSize: 20,
    lineHeight: 27,
    fontWeight: '700',
    color: colors.ink,
    marginTop: 3,
  },
  menuList: {
    marginTop: 14,
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.cream,
    overflow: 'hidden',
  },
  menuItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, paddingHorizontal: 12 },
  menuItemPressed: { backgroundColor: colors.well },
  menuItemIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuItemIconLocked: { backgroundColor: colors.glow },
  menuItemIconDanger: { backgroundColor: 'rgba(176,67,45,0.09)' },
  menuItemTitle: { fontFamily: fonts.sans, fontSize: 14.5, fontWeight: '600', color: colors.ink },
  menuItemTitleDanger: { color: colors.error },
  menuItemSub: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, color: colors.ink2, marginTop: 2 },
  menuDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.hairline,
    marginLeft: 60,
  },
  menuCancel: {
    marginTop: 8,
    height: 44,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuCancelTxt: { fontFamily: fonts.sans, fontSize: 14.5, fontWeight: '600', color: colors.ink2 },

  renameLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    alignItems: 'center',
    zIndex: 40,
  },
  renameLayerDesk: { justifyContent: 'center' },
  renameBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(22,20,16,0.28)',
  },
  renameSheet: {
    width: '100%',
    maxWidth: 560,
    backgroundColor: colors.glass,
    borderTopLeftRadius: radius.hero,
    borderTopRightRadius: radius.hero,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: colors.hairline,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 16,
    zIndex: 41,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 -18px 50px rgba(20,18,14,0.18)' } as any)
      : {
          shadowColor: '#14120E',
          shadowOpacity: 0.18,
          shadowRadius: 24,
          shadowOffset: { width: 0, height: -8 },
          elevation: 18,
        }),
  },
  renameSheetDesk: {
    maxWidth: 420,
    borderRadius: radius.hero,
    borderBottomWidth: 1,
    paddingTop: 18,
    paddingBottom: 20,
  },
  renameGrab: {
    alignSelf: 'center',
    width: 34,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.hairline,
    marginBottom: 12,
  },
  renameHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  renameHeadIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameTitle: { fontFamily: fonts.serif, fontSize: 20, lineHeight: 27, fontWeight: '700', color: colors.ink },
  renameSub: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 18, color: colors.ink2, marginTop: 1 },
  renameCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameField: {
    height: 48,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.cream,
    paddingLeft: 14,
    paddingRight: 8,
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
  },
  renameFieldFocused: { borderColor: colors.tint },
  renameFieldError: { borderColor: colors.error },
  renameInput: {
    flex: 1,
    minWidth: 0,
    height: '100%',
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.ink,
    paddingVertical: 0,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null),
  },
  renameClearBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  renameHint: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, color: colors.ink2, marginTop: 8 },
  renameError: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 17, color: colors.error, marginTop: 8 },
  renameActions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  renameCancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.glass,
  },
  renameCancelTxt: { fontFamily: fonts.sans, fontSize: 15, fontWeight: '600', color: colors.ink2 },
  renameSaveBtn: {
    flex: 1,
    height: 46,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
  },
  renameSaveTxt: { fontFamily: fonts.sans, fontSize: 15, fontWeight: '700', color: colors.cream },

  footer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
    backgroundColor: colors.canvas,
  },
  footerDesk: { maxWidth: 760, width: '100%', alignSelf: 'center' },
});