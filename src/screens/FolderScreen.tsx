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
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts, glassShadow, radius, tabular } from '../theme';
import type { Book, Folder } from '../types';
import { folderPasswordValid } from '../folderLock';
import { cleanUserBookTitle } from '../books/title';
import { Icon } from '../components/Icon';
import { Cover } from '../components/Cover';
import { DUR, EASE_OUT, NATIVE, SPRING_SOFT } from '../motion';
import { useIsDesktop } from '../layout';
import { useStore } from '../store';

type Props = {
  visible: boolean;
  folder: Folder | null;
  books: Book[];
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
 * - 进入/退出动画区分平台：iOS 弹簧推入、Android EASE_OUT 时间曲线、桌面/Web 淡入缩放。
 * - 列表 / 添加书籍 / 密码加锁 三个子视图共用同一页头，返回键逐级回退。
 * - 加锁子视图的密码输入框做了键盘避让：键盘升起时页面底部留出键盘高度并把表单滚到底。
 */
export function FolderScreen({
  visible,
  folder,
  books,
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
  const desktop = useIsDesktop();
  const insets = useSafeAreaInsets();
  const isIOS = Platform.OS === 'ios';
  const { width: winW } = useWindowDimensions();
  const { renameBook, showToast } = useStore();

  const [mounted, setMounted] = useState(visible);
  const [snap, setSnap] = useState<Folder | null>(folder);
  const [mode, setMode] = useState<Mode>('list');
  const [selected, setSelected] = useState<string[]>([]);
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [kb, setKb] = useState(0);
  /** 页内改名：不关闭文件夹、不跳回书架，避免已加锁文件夹需要再次输密码 */
  const [renameTarget, setRenameTarget] = useState<Book | null>(null);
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
      setKb(0);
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
      } else if (isIOS) {
        Animated.spring(anim, { toValue: 1, useNativeDriver: NATIVE, ...SPRING_SOFT }).start();
      } else {
        Animated.timing(anim, { toValue: 1, duration: 300, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
      }
    } else if (mounted) {
      anim.stopAnimation();
      Animated.timing(anim, {
        toValue: 0,
        duration: desktop ? DUR.fast : 220,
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
  const candidates = useMemo(
    () => (data ? books.filter((b) => !data.bookIds.includes(b.id)) : []),
    [data, books],
  );

  if (!data || !mounted) return null;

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
    setMode('list');
    setSelected([]);
    setPassword('');
    setPassword2('');
    setPwdError('');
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
    if (mode !== 'list') {
      backToList();
      return;
    }
    onCloseRef.current();
  };

  const headerTitle = mode === 'add' ? '添加书籍' : mode === 'lock' ? (data.lock ? '修改密码' : '文件夹加锁') : data.name;
  const headerEyebrow = mode === 'add' ? '选择书籍' : mode === 'lock' ? '访问保护' : '文件夹';

  const slideX = anim.interpolate({ inputRange: [0, 1], outputRange: [desktop ? 0 : Math.max(winW, 320), 0] });
  const deskOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  const deskScale = anim.interpolate({ inputRange: [0, 1], outputRange: [0.985, 1] });

  const kbOn = kb > 0;
  const bottomPad = kbOn ? kb + 32 : Math.max(insets.bottom, 16) + (mode === 'add' ? 28 : 32);

  return (
    <Modal visible={mounted} animationType="none" onRequestClose={handleRequestClose} statusBarTranslucent>
      <Animated.View
        style={[
          styles.root,
          desktop
            ? { opacity: deskOpacity, transform: [{ scale: deskScale }] }
            : { transform: [{ translateX: slideX }] },
        ]}
      >
        {/* 顶部导航栏 */}
        <View style={[styles.topBar, { paddingTop: Math.max(insets.top, desktop ? 16 : 10) + (desktop ? 10 : 6) }]}>
          <View style={[styles.topInner, desktop && styles.topInnerDesk]}>
            <Pressable
              onPress={mode === 'list' ? onClose : backToList}
              style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={mode === 'list' ? '返回书架' : '返回文件夹'}
            >
              <Icon name="back" size={19} color={colors.ink} strokeWidth={2} />
            </Pressable>
            <View style={styles.topTitleWrap}>
              <Text style={styles.topEyebrow}>{headerEyebrow}</Text>
              <Text style={styles.topTitle} numberOfLines={1}>
                {headerTitle}
              </Text>
            </View>
            {mode === 'list' ? (
              data.lock ? (
                <View style={styles.lockPill}>
                  <Icon name="lock" size={12} color={colors.tint} strokeWidth={2} />
                  <Text style={styles.lockPillTxt}>已加锁</Text>
                </View>
              ) : (
                <View style={styles.topSpacer} />
              )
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
              {/* 文件夹概览 + 主操作 */}
              <View style={styles.hero}>
                <View style={styles.heroRow}>
                  <View style={styles.heroIcon}>
                    <Icon name="folder" size={25} color={colors.cream} strokeWidth={1.8} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.heroTitle} numberOfLines={2}>
                      {data.name}
                    </Text>
                    <Text style={styles.heroSub}>
                      {`${folderBooks.length} 本书${data.lock ? ' · 已加锁' : ''}`}
                    </Text>
                  </View>
                </View>
                <View style={styles.heroActions}>
                  <Pressable
                    onPress={() => setMode('add')}
                    style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel="添加书籍"
                  >
                    <Icon name="plus" size={16} color={colors.cream} strokeWidth={2.2} />
                    <Text style={styles.primaryTxt}>添加书籍</Text>
                  </Pressable>
                  <Pressable
                    onPress={confirmDelete}
                    style={({ pressed }) => [styles.dangerBtn, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel="删除文件夹"
                  >
                    <Icon name="trash" size={15} color={colors.error} />
                    <Text style={styles.dangerTxt}>删除文件夹</Text>
                  </Pressable>
                </View>
              </View>

              {/* 加锁管理 */}
              <Pressable
                testID="folder-lock-manage"
                onPress={() => {
                  setPassword('');
                  setPassword2('');
                  setPwdError('');
                  setMode('lock');
                }}
                style={({ pressed }) => [
                  styles.lockManageBtn,
                  data.lock && styles.lockManageOn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={data.lock ? '修改文件夹密码或取消加锁' : '给文件夹加锁'}
              >
                <View style={[styles.lockManageIcon, data.lock && styles.lockManageIconOn]}>
                  <Icon name="lock" size={17} color={data.lock ? colors.tint : colors.ink2} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.lockManageTitle}>{data.lock ? '文件夹已加锁' : '给文件夹加锁'}</Text>
                  <Text style={styles.lockManageSub}>{data.lock ? '修改密码或取消加锁' : '打开前需要输入密码'}</Text>
                </View>
                <Icon name="chevron" size={16} color={colors.ink3} />
              </Pressable>

              {/* 书籍列表 */}
              <View style={styles.sectionHead}>
                <Text style={styles.sectionTitle}>文件夹内的书</Text>
                <Text style={[styles.sectionCount, tabular]}>{folderBooks.length} 本</Text>
              </View>

              {folderBooks.length === 0 ? (
                <View style={styles.empty}>
                  <View style={styles.emptyIcon}>
                    <Icon name="folder" size={22} color={colors.ink3} strokeWidth={1.8} />
                  </View>
                  <Text style={styles.emptyTitle}>文件夹还是空的</Text>
                  <Text style={styles.emptySub}>点「添加书籍」，从书架里挑几本放进来</Text>
                  <Pressable
                    onPress={() => setMode('add')}
                    style={({ pressed }) => [styles.emptyBtn, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel="添加书籍"
                  >
                    <Icon name="plus" size={15} color={colors.cream} strokeWidth={2.2} />
                    <Text style={styles.emptyBtnTxt}>添加书籍</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.list}>
                  {folderBooks.map((b) => (
                    <View key={b.id} style={[styles.row, desktop && styles.rowDesk]}>
                      <Pressable
                        style={styles.rowMain}
                        onPress={() => {
                          onClose();
                          onOpenBook(b.id);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`打开 ${b.title}`}
                      >
                        <Cover book={b} size="xs" width={34} style={{ width: 34, height: 48 }} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text style={styles.bookTitle} numberOfLines={1}>
                            {b.title}
                          </Text>
                          <Text style={styles.bookSub} numberOfLines={1}>
                            {b.author || '佚名'} · 已读 {b.progress ?? 0}%
                          </Text>
                        </View>
                      </Pressable>
                      <View style={styles.rowActions}>
                        <Pressable
                          testID={`folder-rename-${b.id}`}
                          onPress={() => openRename(b)}
                          style={({ pressed }) => [styles.rowBtn, pressed && styles.pressed]}
                          accessibilityRole="button"
                          accessibilityLabel={`修改 ${b.title} 的书名`}
                        >
                          <Icon name="edit" size={15} color={colors.ink2} strokeWidth={2} />
                        </Pressable>
                        {onDownloadBook ? (
                          <Pressable
                            testID={`folder-download-${b.id}`}
                            onPress={() => onDownloadBook(b)}
                            disabled={busyBookId === b.id}
                            style={({ pressed }) => [
                              styles.rowBtn,
                              busyBookId === b.id && { opacity: 0.55 },
                              pressed && styles.pressed,
                            ]}
                            accessibilityRole="button"
                            accessibilityLabel={`下载 ${b.title} 到本机`}
                          >
                            {busyBookId === b.id ? (
                              <ActivityIndicator size="small" color={colors.tint} />
                            ) : (
                              <Icon name="download" size={15} color={colors.ink2} strokeWidth={2} />
                            )}
                          </Pressable>
                        ) : null}
                        <Pressable
                          onPress={() => onRemoveBook(data.id, b.id)}
                          style={({ pressed }) => [styles.rowBtn, pressed && styles.pressed]}
                          accessibilityRole="button"
                          accessibilityLabel={`从文件夹移出${b.title}`}
                        >
                          <Icon name="minus" size={16} color={colors.ink2} />
                        </Pressable>
                        {onRequestDeleteBook ? (
                          <Pressable
                            testID={`folder-delete-${b.id}`}
                            onPress={() => onRequestDeleteBook(b)}
                            style={({ pressed }) => [styles.rowBtn, pressed && styles.pressed]}
                            accessibilityRole="button"
                            accessibilityLabel={`删除 ${b.title}`}
                          >
                            <Icon name="trash" size={15} color={colors.error} />
                          </Pressable>
                        ) : null}
                      </View>
                    </View>
                  ))}
                </View>
              )}
              <Text style={styles.note}>移出文件夹不会删除书籍；点垃圾桶可彻底删除这本书。</Text>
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
                    onFocus={revealPasswordFields}
                    style={styles.pwdInput}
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
                    onFocus={revealPasswordFields}
                    onSubmitEditing={confirmSavePassword}
                    style={[styles.pwdInput, pwdError ? styles.pwdInputError : null]}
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
              <Text style={styles.emptyTitle}>书架里的书都在这个文件夹里了</Text>
              <Text style={styles.emptySub}>可以回到「全部书籍」继续导入或搜索新书</Text>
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
              <View style={styles.list}>
                {candidates.map((b) => {
                  const on = selected.includes(b.id);
                  return (
                    <Pressable
                      key={b.id}
                      onPress={() => toggle(b.id)}
                      style={({ pressed }) => [
                        styles.row,
                        desktop && styles.rowDesk,
                        on && styles.rowOn,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`选择 ${b.title}`}
                    >
                      <View style={[styles.checkbox, on && styles.checkboxOn]}>
                        {on ? <Icon name="check" size={13} color={colors.cream} strokeWidth={2.4} /> : null}
                      </View>
                      <Cover book={b} size="xs" width={34} style={{ width: 34, height: 48 }} />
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
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.4 },

  topBar: { paddingHorizontal: 16, paddingBottom: 8 },
  topInner: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  topInnerDesk: { maxWidth: 980, width: '100%', alignSelf: 'center', paddingHorizontal: 16 },
  navBtn: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    ...glassShadow,
  },
  topTitleWrap: { flex: 1, minWidth: 0 },
  topEyebrow: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1.4,
    color: colors.ink3,
    fontFamily: fonts.sans,
  },
  topTitle: { fontSize: 19, fontWeight: '800', color: colors.ink, fontFamily: fonts.sans, marginTop: 1 },
  topSpacer: { width: 40 },
  lockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: colors.cream,
    borderWidth: 1,
    borderColor: colors.glow,
  },
  lockPillTxt: { fontSize: 11.5, fontWeight: '700', color: colors.tint, fontFamily: fonts.sans },

  scroll: { paddingHorizontal: 16, paddingTop: 6, gap: 14 },
  scrollDesk: { maxWidth: 980, width: '100%', alignSelf: 'center', paddingHorizontal: 32, paddingTop: 14, gap: 16 },

  hero: {
    backgroundColor: colors.glass,
    borderRadius: radius.hero,
    borderWidth: 1,
    borderColor: colors.hairline,
    padding: 16,
    gap: 16,
    ...glassShadow,
  },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  heroIcon: {
    width: 54,
    height: 54,
    borderRadius: 16,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitle: { fontSize: 22, fontWeight: '800', color: colors.ink, fontFamily: fonts.sans, letterSpacing: 0.2 },
  heroSub: { fontSize: 12.5, color: colors.ink2, marginTop: 4, fontFamily: fonts.sans },
  heroActions: { flexDirection: 'row', gap: 10 },
  primaryBtn: {
    flex: 1,
    height: 46,
    borderRadius: radius.control,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryTxt: { color: colors.cream, fontSize: 14.5, fontWeight: '700', fontFamily: fonts.sans },
  dangerBtn: {
    height: 46,
    paddingHorizontal: 16,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.cream,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dangerTxt: { color: colors.error, fontSize: 13.5, fontWeight: '700', fontFamily: fonts.sans },

  lockManageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingLeft: 12,
    paddingRight: 14,
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
  },
  lockManageOn: { borderColor: colors.glow, backgroundColor: colors.cream },
  lockManageIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockManageIconOn: { backgroundColor: colors.glow },
  lockManageTitle: { fontSize: 14.5, fontWeight: '700', color: colors.ink, fontFamily: fonts.sans },
  lockManageSub: { fontSize: 12, color: colors.ink2, marginTop: 2, fontFamily: fonts.sans },

  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginTop: 2,
  },
  sectionTitle: { fontSize: 13, fontWeight: '800', color: colors.ink, letterSpacing: 0.6, fontFamily: fonts.sans },
  sectionCount: { fontSize: 12, color: colors.ink3, fontFamily: fonts.sans },
  selectAllTxt: { fontSize: 12.5, fontWeight: '700', color: colors.tint, fontFamily: fonts.sans },

  list: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    paddingRight: 10,
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
    flexGrow: 1,
    flexBasis: '100%',
  },
  rowDesk: { flexBasis: '46%' },
  rowOn: { borderColor: colors.ink, backgroundColor: colors.cream },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minWidth: 0 },
  bookTitle: { fontSize: 15, fontWeight: '700', color: colors.ink, fontFamily: fonts.sans },
  bookSub: { fontSize: 12, color: colors.ink2, marginTop: 3, fontFamily: fonts.sans },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowBtn: {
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
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cream,
  },
  checkboxOn: { backgroundColor: colors.ink, borderColor: colors.ink },

  empty: {
    alignItems: 'center',
    paddingVertical: 34,
    paddingHorizontal: 20,
    gap: 8,
    borderRadius: radius.hero,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.hairline,
    backgroundColor: colors.glassClear,
  },
  emptyIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTitle: { fontSize: 15.5, fontWeight: '700', color: colors.ink, fontFamily: fonts.sans, textAlign: 'center' },
  emptySub: {
    fontSize: 12.5,
    color: colors.ink2,
    textAlign: 'center',
    lineHeight: 19,
    fontFamily: fonts.sans,
    maxWidth: 300,
  },
  emptyBtn: {
    marginTop: 10,
    height: 40,
    paddingHorizontal: 18,
    borderRadius: radius.pill,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  emptyBtnTxt: { color: colors.cream, fontSize: 13.5, fontWeight: '700', fontFamily: fonts.sans },
  note: {
    fontSize: 11.5,
    color: colors.ink3,
    textAlign: 'center',
    lineHeight: 17,
    fontFamily: fonts.sans,
    paddingHorizontal: 12,
  },

  lockInfo: {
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
    backgroundColor: colors.glass,
    borderRadius: radius.hero,
    borderWidth: 1,
    borderColor: colors.hairline,
    padding: 16,
    gap: 14,
    ...glassShadow,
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
  },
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
  renameTitle: { fontFamily: fonts.sans, fontSize: 19, lineHeight: 25, fontWeight: '700', color: colors.ink },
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
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
    backgroundColor: colors.canvas,
  },
  footerDesk: { maxWidth: 980, width: '100%', alignSelf: 'center', paddingHorizontal: 32 },
});