import React, { useEffect, useRef, useState } from 'react';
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
import { FolderSheet } from '../components/FolderSheet';
import { EmptyShelfArt } from '../components/EmptyShelfArt';
import { MAX_WIDTH, colors, fonts, radius, tabular } from '../theme';
import { useIsDesktop, SIDEBAR_W } from '../layout';
import { Rise, usePressScale } from '../motion';
import { useShiftyNumber } from '../anim/useShiftyNumber';
import { useStore } from '../store';
import { hasBookContent } from '../books/storage';
import { enterFullscreen, isFullscreen, isIOSWeb, isStandalone } from '../webFullscreen';
import type { Book } from '../types';

/**
 * 书架（纸面 · 编辑式）：
 * - 手机：纸面背景 → 紧凑工具条（标题 + 全屏/导入/搜索）→ 继续阅读卡 → 文件夹 → 全部书籍三列网格
 * - 桌面（Windows，≥960）：左侧导航由 Shell 提供，本页居中（最大 1120）
 */
export function ShelfScreen() {
  const {
    shelf,
    folders,
    openReader,
    setTab,
    importing,
    importLocalBooks,
    createFolder,
    deleteFolder,
    addBooksToFolder,
    removeBookFromFolder,
    showToast,
    bridge,
    readerId,
  } = useStore();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const desktop = useIsDesktop();
  const layoutWidth = desktop ? Math.min(width - SIDEBAR_W, 1120) : Math.min(width, MAX_WIDTH);

  const reading = shelf.filter((b) => (b.progress ?? 0) > 0 && (b.progress ?? 0) < 100);
  const done = shelf.filter((b) => (b.progress ?? 0) >= 100).length;
  const current: Book | undefined = reading[0] || shelf[0];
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

  // 手机三列；桌面按内容宽度取 4 / 5 列
  const cols = desktop ? (layoutWidth >= 1000 ? 5 : 4) : 3;
  const pagePad = desktop ? 40 : 16;
  const panelPad = desktop ? 24 : 16;
  const gap = desktop ? 16 : 12;
  const colW = desktop
    ? Math.floor((layoutWidth - pagePad * 2 - panelPad * 2 - gap * (cols - 1)) / cols) - 2
    : Math.floor((layoutWidth - 32 - 32 - gap * 2) / 3) - 2;

  /* 进度条数字滚动：Shifty 可中断补间，百分比文字、填充带与书签点共用同一条补间 */
  const markerPos = useRef(new Animated.Value(0)).current;
  const shownPct = useShiftyNumber(pct, {
    duration: 720,
    from: 0,
    onFrame: (v) => markerPos.setValue(v),
  });
  const [trackW, setTrackW] = useState(0);
  const contPress = usePressScale(0.985);

  /* 文件夹弹层与新建弹窗 */
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const activeFolder = folders.find((f) => f.id === activeFolderId) || null;
  /** 已经收进任意文件夹的书籍 id：书架下方「全部书籍」只展示未归档的 */
  const filedIds = new Set(folders.flatMap((f) => f.bookIds));
  const looseBooks = shelf.filter((b) => !filedIds.has(b.id));

  /** Web 全屏状态：全屏后隐藏顶部全屏按钮，避免无效点击 */
  const [fullscreen, setFullscreen] = useState(() => isFullscreen() || isStandalone());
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

  const submitNewFolder = () => {
    const name = folderName.trim();
    if (!name) return;
    const id = createFolder(name);
    if (!id) {
      showToast('文件夹名称不能为空');
      return;
    }
    setFolderName('');
    setNewFolderOpen(false);
    showToast(`已创建文件夹「${name}」`);
  };

  const heroBlock = current ? (
    <Rise delay={60} style={[styles.hero, desktop && styles.heroDesk]}>
      <Animated.View style={{ transform: [{ scale: contPress.scale }] }}>
        <Pressable
          onPress={() => openBook(current.id)}
          onPressIn={contPress.onPressIn}
          onPressOut={contPress.onPressOut}
          accessibilityRole="button"
          accessibilityLabel={`继续阅读 ${current.title}`}
        >
          <GlassPanel r={radius.panel} style={[styles.heroCard, desktop && styles.heroCardDesk]}>
            <View style={styles.heroRow}>
              <View style={{ width: desktop ? 108 : 76 }}>
                <Cover book={current} size="md" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.eyebrow}>{started ? '继续阅读' : '从这本开始'}</Text>
                <Text style={[styles.heroTitle, desktop && styles.heroTitleDesk]} numberOfLines={2}>
                  {current.title}
                </Text>
                <Text style={styles.heroMeta} numberOfLines={1}>
                  {current.author}
                  {current.at ? ` · ${current.at}` : ''}
                </Text>
                <View style={styles.progressRow}>
                  <View style={styles.track} onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}>
                    <View style={[styles.trackFill, { width: `${Math.max(2, started ? shownPct : 0)}%` }]} />
                  </View>
                  <Animated.View
                    style={[
                      styles.nowMarker,
                      {
                        opacity: trackW > 0 ? 1 : 0,
                        transform: [
                          {
                            translateX: markerPos.interpolate({
                              inputRange: [0, 100],
                              outputRange: [0, trackW],
                              extrapolate: 'clamp',
                            }),
                          },
                        ],
                      },
                    ]}
                    pointerEvents="none"
                  >
                    <View style={styles.nowDot} />
                  </Animated.View>
                  <Text testID="hero-pct" style={styles.heroPct}>
                    {started ? `${Math.round(shownPct)}%` : '未读'}
                  </Text>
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
    </Rise>
  ) : null;

  return (
    <View style={{ flex: 1 }}>
      <Atmosphere mode="scenic" />
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[styles.content, desktop && styles.contentDesk]}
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
        ) : (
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
                setFolderName('');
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
                  onPress={() => setActiveFolderId(f.id)}
                  style={({ pressed }) => [styles.folderCard, pressed && { opacity: 0.78, transform: [{ scale: 0.98 }] }]}
                  accessibilityRole="button"
                  accessibilityLabel={`文件夹 ${f.name}，${f.bookIds.length} 本`}
                >
                  <View style={styles.folderCardIcon}>
                    <Icon name="folder" size={22} color={colors.tint} />
                  </View>
                  <Text style={styles.folderCardName} numberOfLines={1}>
                    {f.name}
                  </Text>
                  <Text style={styles.folderCardCount}>{f.bookIds.length} 本</Text>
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
                  ? '点右上角导入本地 EPUB / TXT，或去「找书」挑一本。'
                  : '下面只显示还没归档的书；点开上方文件夹，可以继续添加、移出或删除。'}
              </Text>
            </GlassPanel>
          ) : (
            <GlassPanel r={radius.panel} style={desktop ? styles.bookPanelDesk : styles.bookPanel}>
              <View style={[styles.grid, desktop && { columnGap: gap, rowGap: 26 }]}>
                {looseBooks.map((b, i) => (
                  <ShelfBook
                    key={b.id}
                    book={b}
                    width={colW}
                    index={i}
                    desktop={desktop}
                    pendingDownload={localReady[b.id] === false}
                    onOpen={() => openBook(b.id)}
                  />
                ))}
              </View>
            </GlassPanel>
          )}
        </Rise>

        <Text style={[styles.tailNote, desktop && styles.tailNoteDesk]}>
          {bridge.ok
            ? '书架、文件夹与阅读进度会自动同步到云端；导入或下载的书，换设备登录同一地址就能接着读。'
            : '点右上角导入本机 EPUB / TXT · 连接书源后书架、文件夹与阅读进度会自动同步到云端'}
        </Text>
      </ScrollView>

      {/* 新建文件夹弹窗 */}
      <Sheet visible={newFolderOpen} onClose={() => setNewFolderOpen(false)}>
        <View style={styles.newFolderSheet}>
          <Text style={styles.sheetTitle}>新建文件夹</Text>
          <Text style={styles.sheetSub}>按系列、作者或阅读计划整理你的书架</Text>
          <TextInput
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
          <View style={styles.sheetActions}>
            <Pressable onPress={() => setNewFolderOpen(false)} style={[styles.cancelBtn, { flex: 1 }]} accessibilityRole="button">
              <Text style={styles.cancelTxt}>取消</Text>
            </Pressable>
            <Pressable
              onPress={submitNewFolder}
              disabled={!folderName.trim()}
              style={[styles.createBtn, { flex: 1 }, !folderName.trim() && { opacity: 0.4 }]}
              accessibilityRole="button"
            >
              <Text style={styles.createTxt}>创建</Text>
            </Pressable>
          </View>
        </View>
      </Sheet>

      {/* 文件夹详情弹层 */}
      <FolderSheet
        visible={!!activeFolder}
        folder={activeFolder}
        books={shelf}
        onClose={() => setActiveFolderId(null)}
        onAddBooks={addBooksToFolder}
        onRemoveBook={removeBookFromFolder}
        onDeleteFolder={(id) => {
          deleteFolder(id);
          showToast('已删除文件夹（书籍仍在书架）');
        }}
        onOpenBook={(id) => {
          setActiveFolderId(null);
          openBook(id);
        }}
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
  onOpen,
}: {
  book: Book;
  width: number;
  index: number;
  desktop?: boolean;
  pendingDownload?: boolean;
  onOpen: () => void;
}) {
  const { scale, onPressIn, onPressOut } = usePressScale(0.95);
  const p = book.progress ?? 0;
  return (
    <Rise delay={Math.min(index, 6) * 36} distance={8} style={{ width }}>
      <Animated.View style={{ width, transform: [{ scale }] }}>
        <Pressable
          onPress={onOpen}
          onPressIn={onPressIn}
          onPressOut={onPressOut}
          accessibilityRole="button"
          accessibilityLabel={`${book.title}，${book.author}`}
        >
          <Cover book={book} size={desktop ? 'md' : 'sm'} />
          <Text style={[styles.itemTitle, desktop && { fontSize: 16, lineHeight: 22, marginTop: 10 }]} numberOfLines={2}>
            {book.title}
          </Text>
          <Text style={styles.itemAuthor} numberOfLines={1}>
            {book.author}
          </Text>
          {pendingDownload ? (
            <View style={styles.itemPending}>
              <Icon name="download" size={11} color={colors.tint} strokeWidth={2} />
              <Text style={styles.itemPendingTxt}>未下载</Text>
            </View>
          ) : p > 0 && p < 100 ? (
            <View style={styles.itemProgress}>
              <View style={[styles.miniTrack, { flex: 1 }]}>
                <View style={[styles.miniTrackFill, { width: `${p}%` }]} />
              </View>
              <Text style={styles.itemPct}>{p}%</Text>
            </View>
          ) : p >= 100 ? (
            <Text style={styles.itemDone}>已读完</Text>
          ) : null}
        </Pressable>
      </Animated.View>
    </Rise>
  );
}

const styles = StyleSheet.create({
  itemPending: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 },
  itemPendingTxt: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 15, color: colors.tint },
  content: { paddingBottom: 140 },
  contentDesk: {
    width: '100%',
    maxWidth: 1120,
    alignSelf: 'center',
    paddingHorizontal: 40,
    paddingTop: 28,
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
    fontSize: 32,
    lineHeight: 39,
    fontWeight: '500',
    letterSpacing: -0.4,
    color: colors.ink,
  },
  deskSub: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 20, color: colors.ink2, marginTop: 4 },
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
  hero: { paddingHorizontal: 20, marginTop: 18 },
  heroDesk: { paddingHorizontal: 0, marginTop: 36 },
  /* 手机卡片必须有内边距：GlassPanel 的 panel 自带 overflow hidden，无 padding 会让封面与百分比贴边裁切 */
  heroCard: { maxWidth: 760, padding: 16 },
  heroCardDesk: { maxWidth: 760, padding: 24 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  eyebrow: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '500',
    color: colors.ink2,
  },
  heroTitle: {
    fontFamily: fonts.sans,
    fontSize: 21,
    lineHeight: 28,
    fontWeight: '600',
    color: colors.ink,
    marginTop: 3,
  },
  heroTitleDesk: { fontSize: 28, lineHeight: 36 },
  heroMeta: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 19,
    color: colors.ink2,
    marginTop: 3,
  },
  progressRow: {
    height: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 12,
  },
  track: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.well,
    overflow: 'hidden',
  },
  trackFill: {
    height: 3,
    borderRadius: 2,
    backgroundColor: colors.tint,
  },
  nowMarker: {
    position: 'absolute',
    left: 0,
    top: 2,
    width: 14,
    height: 14,
    marginLeft: -7,
    borderRadius: 7,
    backgroundColor: colors.glass,
    borderWidth: 2,
    borderColor: colors.tint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nowDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: colors.tint },
  heroPct: {
    minWidth: 44,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '600',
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
    marginTop: 24,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  folderHeadDesk: { paddingHorizontal: 0, marginTop: 36, marginBottom: 12 },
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
    width: 124,
    padding: 12,
    borderRadius: radius.panel,
    backgroundColor: colors.glass,
    borderWidth: 1,
    borderColor: colors.hairline,
    gap: 6,
  },
  folderCardIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderCardName: { fontFamily: fonts.sans, fontSize: 14.5, fontWeight: '700', color: colors.ink, marginTop: 2 },
  folderCardCount: { fontFamily: fonts.sans, fontSize: 12, color: colors.ink2 },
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
    marginTop: 24,
    marginBottom: 8,
  },
  sectionLabelDesk: {
    paddingHorizontal: 0,
    marginTop: 40,
    marginBottom: 12,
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
  itemTitle: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '500',
    color: colors.ink,
    marginTop: 8,
  },
  itemAuthor: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    color: colors.ink2,
    marginTop: 1,
  },
  itemProgress: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  miniTrack: {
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
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    color: colors.ink2,
    ...tabular,
  },
  itemDone: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    color: colors.ink2,
    marginTop: 6,
  },
  tailNote: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.ink2,
    paddingHorizontal: 20,
    marginTop: 14,
  },
  tailNoteDesk: {
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 0,
    marginTop: 18,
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
});