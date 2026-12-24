import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Animated,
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
import { Atmosphere } from '../components/Atmosphere';
import { Cover } from '../components/Cover';
import { GlassCircle, GlassPanel } from '../components/Glass';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { BookActionsSheet } from '../components/BookActionsSheet';
import { FolderScreen } from './FolderScreen';
import { ShelfEditorial } from './ShelfEditorial';
import { useShelfVariant } from '../shelfVariant';
import { FloatingAudioButton } from '../components/FloatingAudioButton';
import { DownloadDoneSheet, type DownloadDoneInfo } from '../components/DownloadDoneSheet';
import { onlineAudioSession } from '../audio/onlineSession';
import { listenSession } from '../audio/listenSession';
import { loadHideTitles, parseSessionBookId } from '../audio/listenLibrary';
import { EmptyShelfArt } from '../components/EmptyShelfArt';
import { MAX_WIDTH, fonts, radius, shelfSpace, tabular, type Palette } from '../theme';
import { useEditorial, usePalette } from '../display';
import { useIsDesktop, SIDEBAR_W, DESK_MAX_W, DESK_PAD_X } from '../layout';
import { Rise, usePressScale } from '../motion';
import { useShiftyNumber } from '../anim/useShiftyNumber';
import { useStore } from '../store';
import { hasBookContent } from '../books/storage';
import { downloadStageText } from '../books/downloadStatus';
import { enterFullscreen, isFullscreen, isIOSWeb, isStandalone } from '../webFullscreen';
import { folderPasswordValid, verifyFolderPassword } from '../folderLock';
import type { Book, Folder } from '../types';

/** 书架封角下载图标的墨色：半透明奶油白，压在淡墨遮罩上，任何封面底色都能隐约看见又不刺眼 */
/** 连续阅读卡书名最多 11 个字，超出以省略号收尾，保持单行节奏 */
function clipTitle(title: string): string {
  const chars = Array.from(title);
  return chars.length > 11 ? chars.slice(0, 11).join('') + '…' : title;
}

const DL_ICON = 'rgba(255,251,240,0.92)';

/**
 * 书架（纸面 · 编辑式）：
 * - 手机：纸面背景 → 紧凑工具条（标题 + 全屏/导入/搜索）→ 继续阅读卡 → 文件夹 → 全部书籍三列网格
 * - 桌面（Windows，≥960）：左侧导航由 Shell 提供，本页居中（最大 1120）
 */
export function ShelfScreen() {
  const { colors, styles } = useThemed();
  const ed = useEditorial();
  const {
    shelf,
    folders,
    openReader,
    setTab,
    setListenNovelId,
    importing,
    importLocalBooks,
    createFolder,
    setFolderPassword,
    removeFolderPassword,
    deleteFolder,
    addBooksToFolder,
    removeBookFromFolder,
    showToast,
    bridge,
    readerId,
    exportShelfBookFile,
    downloadProgress,
    getBook,
  } = useStore();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const desktop = useIsDesktop();
  const layoutWidth = desktop ? Math.min(width - SIDEBAR_W, DESK_MAX_W) : Math.min(width, MAX_WIDTH);
  /** 书架首页 A/B：偶数日新版（编辑式纸面），奇数日经典版 */
  const shelfVariant = useShelfVariant();
  const editorial = shelfVariant === 'editorial';

  /** 仅出现在已加锁文件夹里的书：首页音频入口点开前仍需验证密码，不直接绕过锁 */
  const unlockedBookIds = new Set(folders.filter((f) => !f.lock).flatMap((f) => f.bookIds));
  const lockedBookIds = new Set(
    folders
      .filter((f) => f.lock)
      .flatMap((f) => f.bookIds)
      .filter((id) => !unlockedBookIds.has(id))
  );
  /** 已经收进任意文件夹的书籍 id：书架上只展示未归档的书，文件夹内的书在文件夹详情里看 */
  const filedIds = new Set(folders.flatMap((f) => f.bookIds));
  const looseBooks = shelf.filter((b) => !filedIds.has(b.id));
  /** 继续阅读只从「未归档」里挑，避免文件夹里的书同时出现在书架顶部（也避免绕过加锁文件夹） */
  const reading = looseBooks.filter((b) => (b.progress ?? 0) > 0 && (b.progress ?? 0) < 100);
  const done = shelf.filter((b) => (b.progress ?? 0) >= 100).length;
  const current: Book | undefined = reading[0] || looseBooks[0];
  const pct = current ? Math.max(0, Math.min(100, current.progress ?? 0)) : 0;
  const started = pct > 0;

  /** 哪些书已把正文缓存到本机：未下载的书在书架标出，点开阅读器直接给出下载入口 */
  const [localReady, setLocalReady] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let alive = true;
    (async () => {
      const entries = await Promise.all(
        shelf.map(async (b) => [b.id, b.id.startsWith('demo:') || (await hasBookContent(b.id))] as const)
      );
      if (!alive) return;
      const next: Record<string, boolean> = {};
      for (const [id, ok] of entries) next[id] = ok;
      setLocalReady((prev) => {
        const prevKeys = Object.keys(prev);
        if (prevKeys.length === entries.length && entries.every(([id, ok]) => prev[id] === ok)) return prev;
        return next;
      });
    })();
    return () => {
      alive = false;
    };
  }, [shelf, readerId]);
  const currentPending = !!current && localReady[current.id] === false;
  /** 书架单本下载：同一时间只导出一本，完成后用下载完成面板说明文件落点 */
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [downloadDone, setDownloadDone] = useState<DownloadDoneInfo | null>(null);
  const handleExportBook = async (book: Book) => {
    if (exportingId) return;
    setExportingId(book.id);
    try {
      const res = await exportShelfBookFile(book);
      if (!res.ok) {
        showToast(res.error || '下载失败');
        return;
      }
      setLocalReady((prev) => ({ ...prev, [book.id]: true }));
      setDownloadDone({
        name: res.name || book.title,
        bytes: res.bytes,
        readable: res.readable !== false,
        cloudPending: res.cloudPending,
        converted: res.converted,
        note: res.note,
      });
    } catch (e) {
      showToast(e instanceof Error ? e.message : '下载失败');
    } finally {
      setExportingId(null);
    }
  };

  // 手机三列；桌面按内容宽度取 6 / 7 列（封面约 140pt，宽屏下密度接近真实书架）
  const cols = desktop ? (layoutWidth >= 1120 ? 7 : 6) : 3;
  const pagePad = desktop ? DESK_PAD_X : 16;
  const panelPad = desktop ? 24 : 16;
  const gap = desktop ? 16 : 12;
  const colW = desktop
    ? Math.floor((layoutWidth - pagePad * 2 - panelPad * 2 - gap * (cols - 1)) / cols) - 2
    : Math.floor((layoutWidth - 32 - 32 - gap * 2) / 3) - 2;

  /* 进度数字滚动：Shifty 可中断补间，百分比数字从 0 滚到当前进度 */
  const shownPct = useShiftyNumber(pct, {
    duration: 720,
    from: 0,
  });
  const contPress = usePressScale(0.985);

  /* 文件夹弹层与新建弹窗 */
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  /** 长按书籍封面：打开改名 / 删除操作菜单 */
  const [actionsTarget, setActionsTarget] = useState<{ book: Book; step: 'menu' | 'delete' } | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [newFolderLock, setNewFolderLock] = useState(false);
  const [newFolderPwd, setNewFolderPwd] = useState('');
  const [newFolderPwd2, setNewFolderPwd2] = useState('');
  /* 打开已加锁文件夹 / 阅读加锁书籍前的密码弹窗 */
  const [unlockIntent, setUnlockIntent] = useState<{
    folder: Folder;
    next: { kind: 'folder' } | { kind: 'reader'; bookId: string };
  } | null>(null);
  const [unlockPwd, setUnlockPwd] = useState('');
  const [unlockErr, setUnlockErr] = useState('');
  const unlockTarget = unlockIntent?.folder ?? null;
  /** 解锁通过后要打开的文件夹：必须等密码 Sheet 的 Modal 完全退场后再挂载 FolderScreen 的 Modal（iOS 不允许同时叠两个 Modal，否则会卡死在书架） */
  const pendingFolderOpenRef = useRef<string | null>(null);
  const pendingOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (pendingOpenTimerRef.current) clearTimeout(pendingOpenTimerRef.current);
    };
  }, []);
  /** 退出动画期间 unlockIntent 已清空，用快照保留弹窗文案，避免闪出 undefined / 空值 */
  const [unlockCopy, setUnlockCopy] = useState({ reader: false, folderName: '', bookTitle: '' });

  /* 首页后台音频快捷入口：在线听书（听书 Tab / 阅读器内在线听书）或本机朗读任一生效时显示 */
  const onlineSnap = useSyncExternalStore(
    onlineAudioSession.subscribe,
    onlineAudioSession.getSnapshot,
    onlineAudioSession.getSnapshot
  );
  const listenSnap = useSyncExternalStore(
    listenSession.subscribe,
    listenSession.getSnapshot,
    listenSession.getSnapshot
  );
  /** 听书 Tab 的「隐藏全部书名」同步到首页，避免快捷入口泄露书名 */
  const [hideListenTitles, setHideListenTitles] = useState(false);
  useEffect(() => {
    let alive = true;
    void loadHideTitles().then((v) => {
      if (alive) setHideListenTitles(v);
    });
    return () => {
      alive = false;
    };
  }, []);
  const onlineBgActive =
    !!onlineSnap &&
    (onlineSnap.phase === 'loading' || onlineSnap.phase === 'playing' || onlineSnap.phase === 'paused');
  const listenBgActive =
    !!listenSnap &&
    (listenSnap.phase === 'loading' || listenSnap.phase === 'playing' || listenSnap.phase === 'paused');
  const onlineSessionNovelId = onlineBgActive ? parseSessionBookId(onlineSnap!.bookId) : null;
  const bgAudio = onlineBgActive
    ? {
        /** online-novel：听书 Tab 的在线小说；online-reader：阅读器内嵌的在线听书；read-aloud：本机朗读 */
        kind: (onlineSessionNovelId != null ? 'online-novel' : 'online-reader') as
          | 'online-novel'
          | 'online-reader',
        bookId: onlineSnap!.bookId,
        novelId: onlineSessionNovelId,
        title: onlineSnap!.bookTitle,
        chapterTitle: onlineSnap!.chapterTitle || onlineSnap!.title,
        index: onlineSnap!.index,
        total: onlineSnap!.total,
        playing: onlineSnap!.phase === 'playing',
        paused: onlineSnap!.phase === 'paused',
        loading: onlineSnap!.phase === 'loading',
      }
    : listenBgActive
      ? {
          kind: 'read-aloud' as const,
          bookId: listenSnap!.bookId,
          novelId: null as number | null,
          title: listenSnap!.bookTitle,
          chapterTitle: listenSnap!.chapterTitle,
          index: listenSnap!.chapterIndex,
          total: listenSnap!.chapterCount,
          playing: listenSnap!.phase === 'playing',
          paused: listenSnap!.phase === 'paused',
          loading: listenSnap!.phase === 'loading',
        }
      : null;
  const bgBook = bgAudio && bgAudio.kind !== 'online-novel' ? getBook(bgAudio.bookId) : null;
  const bgBookLocked = !!bgBook && lockedBookIds.has(bgBook.id);
  /** 听书 Tab 的在线小说不依赖本地书架；其余会话必须能在书架找到书才显示入口 */
  const bgAudioEntryVisible = !!bgAudio && (bgAudio.kind === 'online-novel' || !!bgBook);
  const bgAudioStatus = bgAudio?.loading ? '准备中' : bgAudio?.paused ? '已暂停' : bgAudio?.kind === 'read-aloud' ? '正在朗读' : '正在播放';
  let bgAudioTitle = '';
  if (bgAudio && bgAudioEntryVisible) {
    if (bgAudio.kind === 'online-novel') {
      bgAudioTitle = hideListenTitles ? '在线听书' : bgAudio.title || '在线听书';
    } else if (bgBook) {
      bgAudioTitle = bgBookLocked ? `${bgAudioStatus} · 已加锁` : bgBook.title;
    }
  }
  const activeFolder = folders.find((f) => f.id === activeFolderId) || null;
  const unlockForReader = unlockCopy.reader;

  /** Web 全屏状态：全屏后隐藏顶部全屏按钮，避免无效点击 */
  const [fullscreen, setFullscreen] = useState(() => isFullscreen() || isStandalone());
  /** 阅读卡右侧文字块实测高度：封面按 3:4.3 反推宽度，与文字区上下齐平 */
  const [heroTextH, setHeroTextH] = useState(0);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const sync = () => setFullscreen(isFullscreen() || isStandalone());
    sync();
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => {
      document.removeEventListener('fullscreenchange', sync);
      document.removeEventListener('webkitfullscreenchange', sync);
    };
  }, []);

  const openBook = (id: string) => {
    // 手机端尝试进入全屏隐藏浏览器地址栏；iPhone Safari 不支持元素全屏，不自动弹提示
    if (!desktop && Platform.OS === 'web' && !isIOSWeb() && !isStandalone()) {
      void enterFullscreen();
    }
    openReader(id);
  };

  const onFullscreenPress = async () => {
    const res = await enterFullscreen();
    setFullscreen(isFullscreen() || isStandalone());
    if (!res.ok && res.message) showToast(res.message);
  };

  const resetNewFolderForm = () => {
    setFolderName('');
    setNewFolderLock(false);
    setNewFolderPwd('');
    setNewFolderPwd2('');
  };

  const closeNewFolder = () => {
    setNewFolderOpen(false);
    resetNewFolderForm();
  };

  const submitNewFolder = () => {
    const name = folderName.trim();
    if (!name) return;
    if (newFolderLock) {
      if (!folderPasswordValid(newFolderPwd)) {
        showToast('密码长度需为 4–32 位');
        return;
      }
      if (newFolderPwd !== newFolderPwd2) {
        showToast('两次输入的密码不一致');
        return;
      }
    }
    const id = createFolder(name, newFolderLock ? newFolderPwd : undefined);
    if (!id) {
      showToast('文件夹名称不能为空');
      return;
    }
    const locked = newFolderLock;
    closeNewFolder();
    showToast(locked ? `已创建加锁文件夹「${name}」` : `已创建文件夹「${name}」`);
  };

  const clearPendingFolderOpen = () => {
    pendingFolderOpenRef.current = null;
    if (pendingOpenTimerRef.current) {
      clearTimeout(pendingOpenTimerRef.current);
      pendingOpenTimerRef.current = null;
    }
  };

  const openFolder = (folder: Folder) => {
    clearPendingFolderOpen();
    if (!folder.lock) {
      setActiveFolderId(folder.id);
      return;
    }
    setUnlockPwd('');
    setUnlockErr('');
    setUnlockCopy({ reader: false, folderName: folder.name, bookTitle: '' });
    setUnlockIntent({ folder, next: { kind: 'folder' } });
  };

  const closeUnlock = () => {
    clearPendingFolderOpen();
    setUnlockIntent(null);
    setUnlockPwd('');
    setUnlockErr('');
  };

  const handleUnlockClosed = () => {
    const id = pendingFolderOpenRef.current;
    pendingFolderOpenRef.current = null;
    if (!id) return;
    // iOS 上等一个很短的间隔，确保上一个 Modal 的 UIKit dismiss 事务真正结束
    pendingOpenTimerRef.current = setTimeout(
      () => {
        pendingOpenTimerRef.current = null;
        setActiveFolderId(id);
      },
      Platform.OS === 'ios' ? 90 : 0
    );
  };

  const submitUnlock = () => {
    if (!unlockTarget || !unlockIntent) return;
    if (!unlockPwd) {
      setUnlockErr('请输入密码');
      return;
    }
    if (!verifyFolderPassword(unlockTarget.lock, unlockPwd)) {
      setUnlockErr('密码不正确，请重试');
      return;
    }
    const intent = unlockIntent;
    clearPendingFolderOpen();
    // 只关密码弹层并清空输入；文件夹详情等 Sheet 完全退场后由 onClosed 回调打开
    setUnlockIntent(null);
    setUnlockPwd('');
    setUnlockErr('');
    if (intent.next.kind === 'reader') {
      const book = getBook(intent.next.bookId);
      if (book) openBook(book.id);
      else showToast('这本书已不在书架');
      return;
    }
    pendingFolderOpenRef.current = intent.folder.id;
  };

  /** 首页后台音频快捷入口：听书 Tab 在线小说 → 打开对应有声书章节页；其余 → 进入对应书籍阅读页；
   *  在加锁文件夹里的书先验证密码，不直接绕过锁进入 */
  const openBackgroundAudio = () => {
    if (!bgAudio) return;
    if (bgAudio.kind === 'online-novel' && bgAudio.novelId != null) {
      setActiveFolderId(null);
      setListenNovelId(bgAudio.novelId);
      setTab('listen');
      return;
    }
    if (!bgBook) {
      showToast('正在播放的书已不在书架');
      return;
    }
    if (bgBookLocked) {
      const lockedFolder = folders.find((f) => f.lock && f.bookIds.includes(bgBook.id));
      if (lockedFolder) {
        setUnlockPwd('');
        setUnlockErr('');
        setUnlockCopy({ reader: true, folderName: lockedFolder.name, bookTitle: bgBook.title });
        setUnlockIntent({ folder: lockedFolder, next: { kind: 'reader', bookId: bgBook.id } });
        return;
      }
    }
    openBook(bgBook.id);
  };

  const heroCoverW = heroTextH > 0 ? Math.round(heroTextH * (3 / 4.3)) : desktop ? 120 : 92;
  const inProgress = shelf.filter((b) => (b.progress ?? 0) > 0 && (b.progress ?? 0) < 100).length;

  const heroBlock = current ? (
    <Rise delay={60} style={[styles.hero, desktop && styles.heroDesk]}>
      <View style={desktop ? styles.heroWithSide : undefined}>
      <Animated.View style={[{ transform: [{ scale: contPress.scale }] }, desktop && { flex: 1, minWidth: 0 }]}>
        <Pressable
          onPress={() => openBook(current.id)}
          onPressIn={contPress.onPressIn}
          onPressOut={contPress.onPressOut}
          accessibilityRole="button"
          accessibilityLabel={`继续阅读 ${current.title}`}
        >
          <GlassPanel r={radius.panel} style={[styles.heroCard, desktop && styles.heroCardDesk]}>
            <View style={styles.heroRow}>
              <View style={{ width: heroCoverW }}>
                <Cover book={current} size="md" width={heroCoverW} />
              </View>
              <View
                style={[styles.heroText, desktop && styles.heroTextDesk]}
                onLayout={(e) => {
                  const h = Math.round(e.nativeEvent.layout.height);
                  if (h > 0 && Math.abs(h - heroTextH) > 0.5) setHeroTextH(h);
                }}
              >
                <Text style={styles.eyebrow}>{started ? '继续阅读' : '从这本开始'}</Text>
                <Text style={[styles.heroTitle, desktop && styles.heroTitleDesk]} numberOfLines={1}>
                  {clipTitle(current.title)}
                </Text>
                <Text style={styles.heroMeta} numberOfLines={1}>
                  {current.author}
                  {current.at ? ` · ${current.at}` : ''}
                </Text>
                <View style={styles.progressRow}>
                  <View style={styles.pctPill}>
                    <Text style={styles.pctLabel}>{started ? '已读' : '进度'}</Text>
                    <Text testID="hero-pct" style={styles.heroPct}>
                      {started ? `${Math.round(shownPct)}%` : '未读'}
                    </Text>
                  </View>
                </View>
                <View style={styles.heroFoot}>
                  <Text style={styles.note} numberOfLines={1}>
                    书架共 {shelf.length} 本 · 读完 {done} 本
                  </Text>
                  <View style={styles.heroGo}>
                    <Text style={styles.heroGoTxt}>{currentPending ? '下载' : started ? '继续' : '开始'}</Text>
                    <Icon name="chevron" size={14} color={colors.tint} strokeWidth={2} />
                  </View>
                </View>
              </View>
            </View>
          </GlassPanel>
        </Pressable>
      </Animated.View>
      {desktop ? (
        <GlassPanel r={radius.panel} style={styles.statPanel}>
          <Text style={styles.statKicker}>书架概览</Text>
          <View style={styles.statRow}>
            <View style={styles.statItem}>
              <Text style={styles.statNum}>{shelf.length}</Text>
              <Text style={styles.statLabel}>藏书</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statItem}>
              <Text style={[styles.statNum, { color: colors.tint }]}>{inProgress}</Text>
              <Text style={styles.statLabel}>在读</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.statItem}>
              <Text style={styles.statNum}>{done}</Text>
              <Text style={styles.statLabel}>读完</Text>
            </View>
          </View>
        </GlassPanel>
      ) : null}
      </View>
    </Rise>
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: editorial ? ed.paper : undefined }}>
      {editorial ? null : <Atmosphere mode="scenic" />}
      {editorial ? (
        <ShelfEditorial
          shelf={shelf}
          folders={folders}
          visibleBooks={looseBooks}
          current={current}
          pct={pct}
          started={started}
          currentPending={currentPending}
          done={done}
          bridgeOk={bridge.ok}
          desktop={desktop}
          layoutWidth={layoutWidth}
          insetsTop={insets.top}
          insetsBottom={insets.bottom}
          fullscreen={fullscreen}
          importing={importing}
          localReady={localReady}
          exportingId={exportingId}
          downloadProgress={downloadProgress}
          onFullscreen={() => void onFullscreenPress()}
          onImport={() => void importLocalBooks()}
          onSearch={() => setTab('search')}
          onOpenBook={openBook}
          onOpenCurrent={() => {
            if (current) openBook(current.id);
          }}
          onNewFolder={() => {
            resetNewFolderForm();
            setNewFolderOpen(true);
          }}
          onOpenFolder={openFolder}
          onDownload={(b) => void handleExportBook(b)}
          onBookActions={(b) => setActionsTarget({ book: b, step: 'menu' })}
        />
      ) : (
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.content,
          desktop && styles.contentDesk,
          { paddingBottom: (desktop ? 64 : 140) + Math.max(insets.bottom, 0) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {desktop ? (
          <Rise style={styles.toolbarDesk} distance={6} duration={360}>
            <View>
              <Text style={styles.deskTitle} accessibilityRole="header">
                我的书架
              </Text>
              <Text style={styles.deskSub}>
                共 {shelf.length} 本 · 读完 {done} 本 · {bridge.ok ? '已开启云端同步' : '进度保存在本机'}
              </Text>
            </View>
            <View style={styles.tools}>
              <Pressable
                style={({ pressed }) => [styles.importPill, pressed && { opacity: 0.75, transform: [{ scale: 0.98 }] }]}
                onPress={importLocalBooks}
                disabled={importing}
                accessibilityRole="button"
                accessibilityLabel="导入本地书籍"
              >
                {importing ? (
                  <ActivityIndicator size="small" color={colors.ink} />
                ) : (
                  <Icon name="upload" size={17} color={colors.ink} />
                )}
                <Text style={styles.importPillText}>{importing ? '正在导入…' : '导入本地书籍'}</Text>
              </Pressable>
              <GlassCircle icon="search" label="找书" onPress={() => setTab('search')} />
            </View>
          </Rise>
        ) : null}
        {desktop ? <View style={styles.toolbarRule} /> : null}
        {desktop ? null : (
          /* 手机工具条：左侧标题不挤压，右侧三个圆形工具钮 */
          <Rise style={[styles.toolbar, { paddingTop: insets.top + 8 }]} distance={6} duration={360}>
            <View style={styles.mobileTitleWrap}>
              <Text style={styles.mobileTitle} accessibilityRole="header">
                我的书架
              </Text>
              <Text style={styles.mobileSub} numberOfLines={1}>
                共 {shelf.length} 本 · 读完 {done} 本
              </Text>
            </View>
            <View style={styles.mobileTools}>
              {Platform.OS === 'web' && !fullscreen ? (
                <Pressable
                  style={({ pressed }) => [styles.toolCircle, pressed && { opacity: 0.7, transform: [{ scale: 0.97 }] }]}
                  onPress={onFullscreenPress}
                  accessibilityRole="button"
                  accessibilityLabel="全屏阅读"
                >
                  <Icon name="fullscreen" size={19} color={colors.ink} />
                </Pressable>
              ) : null}
              <Pressable
                style={({ pressed }) => [styles.toolCircle, pressed && { opacity: 0.7, transform: [{ scale: 0.97 }] }]}
                onPress={importLocalBooks}
                disabled={importing}
                accessibilityRole="button"
                accessibilityLabel="导入本地书籍"
              >
                {importing ? (
                  <ActivityIndicator size="small" color={colors.tint} />
                ) : (
                  <Icon name="upload" size={19} color={colors.ink} />
                )}
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.toolCircle, pressed && { opacity: 0.7, transform: [{ scale: 0.97 }] }]}
                onPress={() => setTab('search')}
                accessibilityRole="button"
                accessibilityLabel="找书"
              >
                <Icon name="search" size={19} color={colors.ink} />
              </Pressable>
            </View>
          </Rise>
        )}

        {heroBlock}

        {/* 文件夹 */}
        <Rise delay={120}>
          <View style={[styles.folderHead, desktop && styles.folderHeadDesk]}>
            <Text style={[styles.sectionLabel, desktop && styles.sectionLabelDesk, styles.folderHeadLabel]}>
              文件夹 · {folders.length}
            </Text>
            <Pressable
              onPress={() => {
                resetNewFolderForm();
                setNewFolderOpen(true);
              }}
              style={({ pressed }) => [styles.newFolderBtn, pressed && { opacity: 0.7 }]}
              accessibilityRole="button"
              accessibilityLabel="新建文件夹"
            >
              <Icon name="plus" size={15} color={colors.tint} strokeWidth={2} />
              <Text style={styles.newFolderTxt}>新建文件夹</Text>
            </Pressable>
          </View>

          {folders.length === 0 ? (
            <Text style={[styles.folderHint, desktop && styles.folderHintDesk]}>
              还没有文件夹，点右上角「新建文件夹」把书按系列或主题整理起来。
            </Text>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={[styles.folderRow, desktop && { paddingHorizontal: 0 }]}
            >
              {folders.map((f) => (
                <Pressable
                  key={f.id}
                  testID={`folder-card-${f.id}`}
                  onPress={() => openFolder(f)}
                  style={({ pressed }) => [styles.folderCard, pressed && { opacity: 0.78, transform: [{ scale: 0.98 }] }]}
                  accessibilityRole="button"
                  accessibilityLabel={
                    f.lock ? `文件夹 ${f.name}，已加锁` : `文件夹 ${f.name}，${f.bookIds.length} 本`
                  }
                >
                  <View style={styles.folderCardIcon}>
                    <Icon name="folder" size={22} color={colors.tint} />
                    {f.lock ? (
                      <View style={styles.folderLockBadge}>
                        <Icon name="lock" size={10} color={colors.cream} strokeWidth={2} />
                      </View>
                    ) : null}
                  </View>
                  <View style={styles.folderCardBody}>
                    <Text style={styles.folderCardName} numberOfLines={1}>
                      {f.name}
                    </Text>
                    <Text style={styles.folderCardCount} numberOfLines={1}>
                      {f.lock ? '已加锁' : `${f.bookIds.length} 本`}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </ScrollView>
          )}
        </Rise>

        {/* 全部书籍：只展示尚未收进文件夹的书 */}
        <Rise delay={180}>
          <Text style={[styles.sectionLabel, desktop && styles.sectionLabelDesk]}>全部书籍 · {looseBooks.length}</Text>
          {looseBooks.length === 0 ? (
            <GlassPanel r={radius.panel} style={[styles.emptyShelfPanel, desktop && styles.emptyShelfPanelDesk]}>
              <EmptyShelfArt width={desktop ? 240 : 210} height={desktop ? 162 : 144} />
              <Text style={styles.emptyShelfTitle}>
                {shelf.length === 0 ? '书架还是空的' : '都收进文件夹了'}
              </Text>
              <Text style={styles.emptyShelfSub}>
                {shelf.length === 0
                  ? '点右上角导入本地书籍（EPUB / TXT / PDF / MOBI / AZW3 / FB2 / DJVU / RTF），或去「找书」挑一本。'
                  : '下面只显示还没归档的书；点开上方文件夹，可以继续添加、移出或删除。'}
              </Text>
            </GlassPanel>
          ) : (
            <GlassPanel r={radius.panel} style={desktop ? styles.bookPanelDesk : styles.bookPanel}>
              <View style={[styles.grid, desktop && { columnGap: gap, rowGap: 24 }]}>
                {looseBooks.map((b, i) => (
                  <ShelfBook
                    key={b.id}
                    book={b}
                    width={colW}
                    index={i}
                    desktop={desktop}
                    pendingDownload={localReady[b.id] === false}
                    busy={exportingId === b.id || !!downloadProgress[b.id]}
                    busyLabel={downloadStageText(downloadProgress[b.id])}
                    onDownload={() => void handleExportBook(b)}
                    onOpen={() => openBook(b.id)}
                    onActions={() => setActionsTarget({ book: b, step: 'menu' })}
                  />
                ))}
              </View>
            </GlassPanel>
          )}
        </Rise>

        <Text style={[styles.tailNote, desktop && styles.tailNoteDesk]}>
          {bridge.ok
            ? '书架、文件夹与阅读进度会自动同步到云端；导入或下载的书，换设备登录同一地址就能接着读。'
            : '点右上角导入本机书籍 · EPUB / TXT / PDF / MOBI / AZW3 / FB2 / DJVU / RTF · 连接书源后书架、文件夹与阅读进度会自动同步到云端'}
        </Text>
      </ScrollView>
      )}

      {/* 新建文件夹弹窗 */}
      <Sheet visible={newFolderOpen} onClose={closeNewFolder}>
        <View style={styles.newFolderSheet}>
          <Text style={styles.sheetTitle}>新建文件夹</Text>
          <Text style={styles.sheetSub}>按系列、作者或阅读计划整理你的书架</Text>
          <TextInput
            testID="folder-name-input"
            value={folderName}
            onChangeText={setFolderName}
            placeholder="例如：武侠 / 待读清单"
            placeholderTextColor={colors.ink3}
            maxLength={24}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={submitNewFolder}
            style={styles.input}
          />
          <Pressable
            testID="folder-new-lock-toggle"
            onPress={() => {
              const next = !newFolderLock;
              setNewFolderLock(next);
              if (!next) {
                setNewFolderPwd('');
                setNewFolderPwd2('');
              }
            }}
            style={styles.lockToggle}
            accessibilityRole="switch"
            accessibilityState={{ checked: newFolderLock }}
            accessibilityLabel="给文件夹加锁"
          >
            <View style={[styles.lockCheckbox, newFolderLock && styles.lockCheckboxOn]}>
              {newFolderLock ? <Icon name="check" size={13} color={colors.cream} /> : null}
            </View>
            <Icon name="lock" size={16} color={newFolderLock ? colors.tint : colors.ink2} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.lockToggleTitle}>给文件夹加锁</Text>
              <Text style={styles.lockToggleSub}>打开文件夹前需要输入密码</Text>
            </View>
          </Pressable>
          {newFolderLock ? (
            <>
              <TextInput
                testID="folder-new-password"
                value={newFolderPwd}
                onChangeText={setNewFolderPwd}
                placeholder="设置密码（4–32 位）"
                placeholderTextColor={colors.ink3}
                secureTextEntry
                maxLength={32}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="next"
                style={styles.input}
              />
              <TextInput
                testID="folder-new-password2"
                value={newFolderPwd2}
                onChangeText={setNewFolderPwd2}
                placeholder="再输入一次密码"
                placeholderTextColor={colors.ink3}
                secureTextEntry
                maxLength={32}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={submitNewFolder}
                style={styles.input}
              />
            </>
          ) : null}
          <View style={styles.sheetActions}>
            <Pressable onPress={closeNewFolder} style={[styles.cancelBtn, { flex: 1 }]} accessibilityRole="button">
              <Text style={styles.cancelTxt}>取消</Text>
            </Pressable>
            <Pressable
              testID="folder-create-submit"
              onPress={submitNewFolder}
              disabled={!folderName.trim()}
              style={[styles.createBtn, { flex: 1 }, !folderName.trim() && { opacity: 0.4 }]}
              accessibilityRole="button"
            >
              <Text style={styles.createTxt}>{newFolderLock ? '创建并加锁' : '创建'}</Text>
            </Pressable>
          </View>
        </View>
      </Sheet>

      {/* 已加锁文件夹：打开前输入密码 */}
      <Sheet visible={!!unlockTarget} onClose={closeUnlock} onClosed={handleUnlockClosed}>
        <View style={styles.unlockSheet} testID="folder-unlock-sheet">
          <View style={styles.unlockHead}>
            <View style={styles.unlockIcon}>
              <Icon name="lock" size={20} color={colors.tint} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.sheetTitle}>{unlockForReader ? '文件已加密' : '文件夹已加锁'}</Text>
              <Text style={styles.sheetSub} numberOfLines={1}>
                {unlockForReader
                  ? `输入密码阅读《${unlockCopy.bookTitle || '这本书'}》`
                  : `输入密码打开「${unlockCopy.folderName}」`}
              </Text>
            </View>
          </View>
          <TextInput
            testID="folder-unlock-password"
            value={unlockPwd}
            onChangeText={(v) => {
              setUnlockPwd(v);
              if (unlockErr) setUnlockErr('');
            }}
            placeholder={unlockForReader ? '输入密码' : '输入文件夹密码'}
            placeholderTextColor={colors.ink3}
            secureTextEntry
            autoFocus
            maxLength={32}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={submitUnlock}
            style={[styles.input, unlockErr ? styles.inputError : null]}
          />
          {unlockErr ? (
            <Text testID="folder-unlock-error" style={styles.unlockError}>
              {unlockErr}
            </Text>
          ) : null}
          <View style={styles.sheetActions}>
            <Pressable onPress={closeUnlock} style={[styles.cancelBtn, { flex: 1 }]} accessibilityRole="button">
              <Text style={styles.cancelTxt}>取消</Text>
            </Pressable>
            <Pressable
              testID="folder-unlock-submit"
              onPress={submitUnlock}
              disabled={!unlockPwd}
              style={[styles.createBtn, { flex: 1 }, !unlockPwd && { opacity: 0.4 }]}
              accessibilityRole="button"
            >
              <Text style={styles.createTxt}>{unlockForReader ? '开始阅读' : '打开'}</Text>
            </Pressable>
          </View>
        </View>
      </Sheet>

      {/* 文件夹详情：独立全屏页面 */}
      <FolderScreen
        visible={!!activeFolder}
        folder={activeFolder}
        books={shelf}
        folders={folders}
        onClose={() => setActiveFolderId(null)}
        onAddBooks={addBooksToFolder}
        onRemoveBook={removeBookFromFolder}
        onSetPassword={(id, pwd) => {
          const ok = setFolderPassword(id, pwd);
          showToast(ok ? '文件夹密码已保存' : '设置密码失败');
        }}
        onRemovePassword={(id) => {
          removeFolderPassword(id);
          showToast('已取消文件夹加锁');
        }}
        onDeleteFolder={(id) => {
          deleteFolder(id);
          showToast('已删除文件夹（书籍仍在书架）');
        }}
        onOpenBook={(id) => {
          setActiveFolderId(null);
          openBook(id);
        }}
        onDownloadBook={(b) => {
          // 先收起文件夹弹层，避免与下载完成面板叠两个 Modal
          setActiveFolderId(null);
          void handleExportBook(b);
        }}
        onRequestDeleteBook={(b) => {
          // 先收起文件夹全屏页，再打开删除确认，避免 iOS 上两个 Modal 叠层冲突
          setActiveFolderId(null);
          setTimeout(() => setActionsTarget({ book: b, step: 'delete' }), 260);
        }}
        busyBookId={exportingId}
      />

      {/* 首页后台音频快捷入口：有后台播放 / 暂停的音频时出现，点击回到对应阅读或听书页面 */}
      {!readerId && bgAudio && bgAudioEntryVisible ? (
        <View
          pointerEvents="box-none"
          style={desktop ? styles.audioFloatLayerDesk : [styles.audioFloatLayer, { bottom: Math.max(insets.bottom, 8) + 86 }]}
        >
          <FloatingAudioButton
            playing={bgAudio.playing}
            paused={bgAudio.paused}
            onPress={openBackgroundAudio}
            testID="home-audio-float"
            accessibilityLabel={
              bgAudio.kind === 'online-novel'
                ? hideListenTitles
                  ? `${bgAudioStatus}，点击返回听书`
                  : `《${bgAudioTitle}》${bgAudioStatus}，点击返回听书`
                : bgBookLocked
                  ? '后台有音频播放，点击输入密码开始阅读'
                  : `《${bgAudioTitle}》${bgAudioStatus}，点击返回阅读`
            }
          />
        </View>
      ) : null}

      <DownloadDoneSheet visible={!!downloadDone} info={downloadDone} onClose={() => setDownloadDone(null)} />
      <BookActionsSheet
        book={actionsTarget?.book ?? null}
        initialStep={actionsTarget?.step ?? 'menu'}
        onClose={() => setActionsTarget(null)}
      />
    </View>
  );
}

/** 书格：按压缩到 0.95 再回弹；入场按列小错峰上浮 */
function ShelfBook({
  book,
  width,
  index,
  desktop,
  pendingDownload,
  busy,
  busyLabel,
  onOpen,
  onDownload,
  onActions,
}: {
  book: Book;
  width: number;
  index: number;
  desktop?: boolean;
  pendingDownload?: boolean;
  busy?: boolean;
  busyLabel?: string;
  onOpen: () => void;
  onDownload: () => void;
  onActions: () => void;
}) {
  const { colors, styles } = useThemed();
  const { scale, onPressIn, onPressOut } = usePressScale(0.95);
  const p = Math.max(0, Math.min(100, book.progress ?? 0));
  const unread = p <= 0;
  const finished = p >= 100;
  const fillPct = unread ? 0 : Math.max(6, p);
  return (
    <Rise delay={Math.min(index, 6) * 36} distance={8} style={{ width }}>
      <Animated.View style={{ width, transform: [{ scale }] }}>
        <Pressable
          testID={`shelf-book-${book.id}`}
          onPress={onOpen}
          onLongPress={onActions}
          delayLongPress={420}
          onPressIn={onPressIn}
          onPressOut={onPressOut}
          accessibilityRole="button"
          accessibilityLabel={`${book.title}，${book.author}`}
          accessibilityHint="长按可修改书名或删除书籍"
          style={{ flex: 1 }}
        >
          <Cover book={book} size={desktop ? 'md' : 'sm'} width={width} />
          {/* 封面已自带书名，下方只保留作者与进度，避免重复并压紧书格 */}
          <Text style={styles.itemAuthor} numberOfLines={1}>
            {book.author}
          </Text>
          <View style={styles.itemFooter}>
            {pendingDownload ? (
              <View style={styles.itemPending}>
                <Icon name="download" size={11} color={colors.tint} strokeWidth={2} />
                <Text style={styles.itemPendingTxt}>未下载</Text>
              </View>
            ) : (
              <>
                <View style={styles.miniTrack}>
                  <View style={[styles.miniTrackFill, { width: `${fillPct}%` }]} />
                </View>
                <Text style={styles.itemPct} numberOfLines={1}>
                  {finished ? '已读完' : unread ? '未读' : `${Math.round(p)}%`}
                </Text>
              </>
            )}
          </View>
        </Pressable>
        {/* 单本下载入口：弱化成封角上的一枚半透明小图标，只做提示不抢封面；与打开阅读的点击区域分开，避免误触 */}
        <Pressable
          testID={`shelf-download-${book.id}`}
          onPress={onDownload}
          disabled={busy}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={busy ? busyLabel || `正在下载 ${book.title}` : `下载 ${book.title} 到本机`}
          style={({ pressed }) => [
            styles.bookDlBtn,
            busy && styles.bookDlBtnBusy,
            pressed && !busy && { opacity: 1, transform: [{ scale: 0.92 }] },
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={DL_ICON} />
          ) : (
            <Icon name="download" size={12} color={DL_ICON} strokeWidth={1.8} />
          )}
        </Pressable>
      </Animated.View>
    </Rise>
  );
}

/** 主题化样式：色板随日间 / 深夜切换重建 */
function useThemed() {
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  /* 单本下载入口：封角内侧的低对比小圆点 —— 只留一层淡墨遮罩，不描边、不投影、不悬浮出封面，静置时再降一点透明度 */
  bookDlBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    zIndex: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(26,25,22,0.3)',
    opacity: 0.8,
  },
  bookDlBtnBusy: { opacity: 1, backgroundColor: 'rgba(26,25,22,0.5)' },
  itemPending: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 18 },
  itemPendingTxt: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 18, color: colors.tint },
  content: { paddingBottom: 140 },
  contentDesk: {
    width: '100%',
    maxWidth: DESK_MAX_W,
    alignSelf: 'center',
    paddingHorizontal: DESK_PAD_X,
    paddingTop: 32,
    paddingBottom: 64,
  },
  toolbar: {
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  toolbarDesk: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  toolbarRule: { height: 1, backgroundColor: colors.hairline, marginTop: 20 },
  mobileTitleWrap: { flex: 1, minWidth: 0 },
  mobileTitle: {
    fontFamily: fonts.sans,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.4,
    color: colors.ink,
  },
  mobileSub: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 17,
    color: colors.ink2,
    marginTop: 2,
  },
  mobileTools: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
  deskTitle: {
    fontFamily: fonts.sans,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '600',
    letterSpacing: -0.3,
    color: colors.ink,
  },
  deskSub: { fontFamily: fonts.sans, fontSize: 13.5, lineHeight: 19, color: colors.ink2, marginTop: 4, ...tabular },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  importPill: {
    height: 44,
    borderRadius: radius.control,
    paddingHorizontal: 16,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.hairline,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  importPillText: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 20, fontWeight: '500', color: colors.ink },
  toolCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hero: { paddingHorizontal: 20, marginTop: shelfSpace.module },
  heroDesk: { paddingHorizontal: 0, marginTop: shelfSpace.moduleDesk },
  /* 手机卡片必须有内边距：GlassPanel 的 panel 自带 overflow hidden，无 padding 会让封面与百分比贴边裁切 */
  heroCard: { maxWidth: 760, padding: 16 },
  heroCardDesk: { maxWidth: '100%' as unknown as number, padding: 24 },
  heroWithSide: { flexDirection: 'row', alignItems: 'stretch', gap: 20 },
  statPanel: { width: 272, padding: 20, justifyContent: 'space-between' },
  statKicker: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
    color: colors.ink2,
    letterSpacing: 0.4,
  },
  statRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 },
  statItem: { flex: 1, alignItems: 'center', gap: 4 },
  statNum: {
    fontFamily: fonts.sans,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '600',
    color: colors.ink,
    ...tabular,
  },
  statLabel: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, color: colors.ink2, letterSpacing: 0.4 },
  statDivider: { width: 1, height: 34, backgroundColor: colors.hairline },
  heroRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  heroText: { flex: 1, minWidth: 0, minHeight: 136, justifyContent: 'space-between' },
  heroTextDesk: { minHeight: 182 },
  eyebrow: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '500',
    color: colors.ink2,
  },
  heroTitle: {
    fontFamily: fonts.sans,
    fontSize: 16.5,
    lineHeight: 23,
    fontWeight: '600',
    color: colors.ink,
    marginTop: 3,
  },
  heroTitleDesk: { fontSize: 20, lineHeight: 28 },
  heroMeta: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 19,
    color: colors.ink2,
    marginTop: 3,
  },
  /* 百分比重做：去掉不可操作的进度条，改成「已读 + 百分比」小胶囊 */
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
  },
  pctPill: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.well,
  },
  pctLabel: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '500',
    color: colors.ink2,
    letterSpacing: 0.2,
  },
  heroPct: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '700',
    color: colors.ink,
    ...tabular,
  },
  heroFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 10,
  },
  note: {
    flex: 1,
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.ink2,
  },
  heroGo: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  heroGoTxt: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.tint },

  folderHead: {
    paddingHorizontal: 20,
    marginTop: shelfSpace.module,
    marginBottom: shelfSpace.head,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  folderHeadDesk: {
    paddingHorizontal: 0,
    marginTop: shelfSpace.moduleDesk,
    marginBottom: shelfSpace.headDesk,
  },
  folderHeadLabel: { paddingHorizontal: 0, marginTop: 0, marginBottom: 0 },
  newFolderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 8,
    marginRight: -4,
  },
  newFolderTxt: { fontFamily: fonts.sans, fontSize: 13.5, fontWeight: '600', color: colors.tint },
  folderHint: {
    paddingHorizontal: 20,
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.ink2,
  },
  folderHintDesk: { paddingHorizontal: 0 },
  folderEmpty: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: radius.panel,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairline,
    borderStyle: 'dashed',
  },
  folderEmptyMobile: { marginHorizontal: 20 },
  folderEmptyDesk: { marginHorizontal: 0 },
  folderEmptyIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderEmptyTitle: { fontFamily: fonts.sans, fontSize: 14.5, fontWeight: '600', color: colors.ink },
  folderEmptySub: { fontFamily: fonts.sans, fontSize: 12.5, color: colors.ink2, marginTop: 2 },
  folderRow: { paddingHorizontal: 20, gap: 10, paddingBottom: 2 },
  folderCard: {
    minWidth: 118,
    maxWidth: 196,
    minHeight: 64,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: radius.panel,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairline,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
  },
  folderCardIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  folderCardBody: {
    flexShrink: 1,
    minWidth: 0,
    maxWidth: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderLockBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 19,
    height: 19,
    borderRadius: 10,
    backgroundColor: colors.ink,
    borderWidth: 2,
    borderColor: colors.glass,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderCardName: {
    fontFamily: fonts.sans,
    fontSize: 14.5,
    lineHeight: 19,
    fontWeight: '700',
    color: colors.ink,
    textAlign: 'center',
  },
  folderCardCount: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    color: colors.ink2,
    marginTop: 2,
    textAlign: 'center',
  },
  folderAddCard: {
    width: 72,
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: colors.hairline,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: 'transparent',
  },
  folderAddTxt: { fontFamily: fonts.sans, fontSize: 12.5, fontWeight: '600', color: colors.ink2 },

  sectionLabel: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
    color: colors.ink2,
    paddingHorizontal: 20,
    marginTop: shelfSpace.module,
    marginBottom: shelfSpace.head,
  },
  sectionLabelDesk: {
    paddingHorizontal: 0,
    marginTop: shelfSpace.moduleDesk,
    marginBottom: shelfSpace.headDesk,
  },
  bookPanel: { marginHorizontal: 16, padding: 16 },
  bookPanelDesk: { marginHorizontal: 0, padding: 24 },
  emptyShelfPanel: {
    marginHorizontal: 16,
    paddingVertical: 26,
    paddingHorizontal: 24,
    alignItems: 'center',
  },
  emptyShelfPanelDesk: {
    marginHorizontal: 0,
    paddingVertical: 34,
  },
  emptyShelfTitle: {
    marginTop: 12,
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '600',
    color: colors.ink,
  },
  emptyShelfSub: {
    marginTop: 6,
    maxWidth: 360,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 19,
    color: colors.ink2,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 12,
    rowGap: 18,
  },
  itemAuthor: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    color: colors.ink2,
    marginTop: 8,
  },
  itemFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 18,
    marginTop: 7,
  },
  miniTrack: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.well,
    overflow: 'hidden',
  },
  miniTrackFill: {
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.tint,
  },
  itemPct: {
    width: 38,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 18,
    color: colors.ink2,
    ...tabular,
  },
  tailNote: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.ink2,
    paddingHorizontal: 20,
    marginTop: shelfSpace.footer,
  },
  tailNoteDesk: {
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 0,
    marginTop: shelfSpace.footerDesk,
  },
  newFolderSheet: { paddingHorizontal: 20, paddingTop: 16, gap: 10 },
  sheetTitle: { fontFamily: fonts.sans, fontSize: 21, lineHeight: 27, fontWeight: '700', color: colors.ink },
  sheetSub: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2 },
  input: {
    height: 46,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.cream,
    paddingHorizontal: 14,
    fontFamily: fonts.sans,
    fontSize: 15.5,
    color: colors.ink,
    marginTop: 4,
  },
  inputError: { borderColor: colors.error },
  lockToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
    marginTop: 4,
  },
  lockCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.glass,
  },
  lockCheckboxOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  lockToggleTitle: { fontFamily: fonts.sans, fontSize: 14, fontWeight: '700', color: colors.ink },
  lockToggleSub: { fontFamily: fonts.sans, fontSize: 11.5, color: colors.ink2, marginTop: 1 },
  unlockSheet: { paddingHorizontal: 20, paddingTop: 16, gap: 10 },
  unlockHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  unlockIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unlockError: { fontFamily: fonts.sans, fontSize: 12.5, color: colors.error, marginTop: -4 },
  sheetActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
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
  createBtn: {
    height: 46,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.ink,
  },
  createTxt: { fontFamily: fonts.sans, fontSize: 15, fontWeight: '700', color: colors.cream },
  audioFloatLayer: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 100,
    zIndex: 20,
  },
  audioFloatLayerDesk: {
    position: 'absolute',
    right: 28,
    bottom: 28,
    width: 360,
    zIndex: 20,
  },
});