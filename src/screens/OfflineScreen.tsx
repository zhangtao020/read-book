import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts, radius, tabular, type Palette } from '../theme';
import { usePalette } from '../display';
import type { Book } from '../types';
import {
  getBookContentBytes,
  getBookOfflineLocationInfo,
  getOfflineStorageStatus,
  hasBookContent,
  migrateOfflineFilesToVisibleDirectory,
  offlineDirHint,
  openBookOfflineDirectory,
  type BookOfflineLocationInfo,
  type OfflineStorageStatus,
} from '../books/storage';
import { webSavePlatform } from '../books/download';
import { formatBytes } from '../api/bridge';
import { Icon } from '../components/Icon';
import { Cover } from '../components/Cover';
import { DUR, EASE_OUT, NATIVE } from '../motion';
import { useIsDesktop } from '../layout';
import { useStore } from '../store';
import { INK_PAPER, useInkMode } from '../ink';
import { InkGrain } from '../components/InkGrain';

type Props = {
  visible: boolean;
  books: Book[];
  /** 从「下载到本机」进入时自动开始下载未缓存的书；从「查看本机文件」进入则只展示 */
  autoStart?: boolean;
  onClose: () => void;
};

type LocalState = { ready: boolean; bytes: number };
type FilterKey = 'all' | 'done' | 'pending';

type RowView = {
  status: 'done' | 'downloading' | 'queued' | 'error' | 'idle' | 'checking';
  percent: number;
  label: string;
  bytes?: number;
  loaded?: number;
  total?: number;
  error?: string;
};

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'done', label: '已在本机' },
  { key: 'pending', label: '未下载' },
];

/**
 * 离线阅读 · 本机离线文件页。
 * 页面只回答三个问题：多少书已可离线阅读、每本书是什么状态、下一步做什么。
 * 存储路径等细节收进「文件存在哪里」折叠说明；书籍较多时用筛选、搜索与虚拟列表承载。
 */
export function OfflineScreen({ visible, books, autoStart, onClose }: Props) {
  const { colors, styles } = useThemed();
  const desktop = useIsDesktop();
  const insets = useSafeAreaInsets();
  const isIOS = Platform.OS === 'ios';
  const ink = useInkMode();
  const {
    offlineBookStates,
    offlineRunning,
    cacheShelfOffline,
    showToast,
  } = useStore();

  const [mounted, setMounted] = useState(visible);
  const [localRows, setLocalRows] = useState<Record<string, LocalState>>({});
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');
  const [showLocation, setShowLocation] = useState(false);
  const [pathTarget, setPathTarget] = useState<Book | null>(null);
  const [pathInfo, setPathInfo] = useState<BookOfflineLocationInfo | null>(null);
  const [pathLoading, setPathLoading] = useState(false);
  const [openingDir, setOpeningDir] = useState(false);
  const [storageStatus, setStorageStatus] = useState<OfflineStorageStatus | null>(null);
  const [migrating, setMigrating] = useState(false);
  const pathRequestRef = useRef(0);

  const anim = useRef(new Animated.Value(0)).current;
  const autoStartedRef = useRef(false);
  const wasRunningRef = useRef(offlineRunning);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const bookKey = books.map((b) => b.id).join('|');
  const booksRef = useRef(books);
  booksRef.current = books;

  const refreshLocal = useCallback(async () => {
    const list = booksRef.current;
    if (!list.length) {
      setLocalRows({});
      return;
    }
    const entries = await Promise.all(
      list.map(async (b) => {
        if (b.id.startsWith('demo:')) {
          return [b.id, { ready: false, bytes: 0 }] as const;
        }
        const ready = await hasBookContent(b.id);
        const bytes = ready ? await getBookContentBytes(b.id) : 0;
        return [b.id, { ready, bytes }] as const;
      })
    );
    const map: Record<string, LocalState> = {};
    for (const [id, state] of entries) map[id] = state;
    setLocalRows(map);
  }, []);

  // 进入 / 退出动画：移动端只做整页轻淡入，不再从右侧横向推入（避免 iOS 打开新页面时闪一下）
  useEffect(() => {
    if (visible) {
      autoStartedRef.current = false;
      setMounted(true);
      setFilter('all');
      setQuery('');
      setShowLocation(false);
      setPathTarget(null);
      setPathInfo(null);
      setPathLoading(false);
      setOpeningDir(false);
      anim.stopAnimation();
      anim.setValue(0);
      if (desktop) {
        Animated.timing(anim, { toValue: 1, duration: DUR.base, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
      } else {
        Animated.timing(anim, { toValue: 1, duration: 180, easing: EASE_OUT, useNativeDriver: NATIVE }).start();
      }
      void refreshLocal();
    } else if (mounted) {
      anim.stopAnimation();
      Animated.timing(anim, {
        toValue: 0,
        duration: desktop ? DUR.fast : 150,
        easing: EASE_OUT,
        useNativeDriver: NATIVE,
      }).start(({ finished }) => {
        if (finished) setMounted(false);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // 书架变化（例如同步拉取新书）时刷新本机扫描
  useEffect(() => {
    if (visible) void refreshLocal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookKey]);

  // 后台下载批次结束时重新扫描实际落盘状态（字节数 / 是否可读）
  useEffect(() => {
    const was = wasRunningRef.current;
    wasRunningRef.current = offlineRunning;
    if (was && !offlineRunning && visible) void refreshLocal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offlineRunning]);

  // 从「下载到本机」进入：自动开始批量下载（Store 会跳过已在本机的书）
  useEffect(() => {
    if (!visible || !autoStart || autoStartedRef.current) return;
    autoStartedRef.current = true;
    if (!booksRef.current.length) return;
    void cacheShelfOffline();
  }, [visible, autoStart, cacheShelfOffline]);

  const handleClose = () => onCloseRef.current();

  const openPathSheet = (book: Book) => {
    const req = ++pathRequestRef.current;
    setPathTarget(book);
    setPathInfo(null);
    setPathLoading(true);
    setOpeningDir(false);
    void getBookOfflineLocationInfo(book.id)
      .then((info) => {
        if (pathRequestRef.current === req) setPathInfo(info);
      })
      .finally(() => {
        if (pathRequestRef.current === req) setPathLoading(false);
      });
  };

  const closePathSheet = () => {
    pathRequestRef.current += 1;
    setPathTarget(null);
    setPathInfo(null);
    setPathLoading(false);
    setOpeningDir(false);
  };

  const handleRequestClose = () => {
    if (pathTarget) {
      closePathSheet();
      return;
    }
    handleClose();
  };

  const handleOpenDirectory = async () => {
    if (!pathInfo || openingDir) return;
    setOpeningDir(true);
    const res = await openBookOfflineDirectory(pathInfo);
    setOpeningDir(false);
    if (!res.ok) showToast(res.error || '无法打开所在目录');
  };

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    void getOfflineStorageStatus()
      .then((s) => {
        if (alive) setStorageStatus(s);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [visible]);

  const handleMigrateStorage = async () => {
    if (migrating) return;
    setMigrating(true);
    try {
      const res = await migrateOfflineFilesToVisibleDirectory();
      if (res.cancelled) return;
      if (!res.ok) {
        showToast(res.error || '迁移失败');
        return;
      }
      const next = await getOfflineStorageStatus();
      setStorageStatus(next);
      showToast(
        res.moved > 0
          ? `已迁移 ${res.moved} 本书到「${res.targetLabel || '藏卷'}」`
          : '已设置可见文件夹'
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : '迁移失败');
    } finally {
      setMigrating(false);
    }
  };

  const resolveRow = (b: Book): RowView => {
    const st = offlineBookStates[b.id];
    const local = localRows[b.id];
    if (st?.status === 'done' || local?.ready) {
      return {
        status: 'done',
        percent: 100,
        label: '已保存到本机',
        bytes: st?.bytes || local?.bytes || 0,
      };
    }
    if (st?.status === 'downloading') {
      return {
        status: 'downloading',
        percent: Math.max(0, Math.min(100, st.percent ?? 3)),
        label: st.label || '正在下载…',
        loaded: st.loaded,
        total: st.total,
      };
    }
    if (st?.status === 'queued') {
      return { status: 'queued', percent: 0, label: st.label || '排队等待下载…' };
    }
    if (st?.status === 'error') {
      return {
        status: 'error',
        percent: Math.max(0, Math.min(100, st.percent ?? 0)),
        label: st.error || st.label || '下载失败',
        error: st.error || st.label || '下载失败',
      };
    }
    if (!local) {
      return { status: 'checking', percent: 0, label: '正在检查本机文件…' };
    }
    return { status: 'idle', percent: 0, label: '尚未下载到本机' };
  };

  const rows = books.map((b) => ({ book: b, view: resolveRow(b) }));
  const doneCount = rows.filter((r) => r.view.status === 'done').length;
  const errorCount = rows.filter((r) => r.view.status === 'error').length;
  const remaining = rows.length - doneCount;
  const totalPercent = rows.length
    ? Math.round(rows.reduce((sum, r) => sum + (r.view.status === 'done' ? 100 : 0), 0) / rows.length)
    : 0;
  const allDone = rows.length > 0 && doneCount >= rows.length;
  const totalBytes = rows.reduce(
    (sum, r) => sum + (r.view.status === 'done' ? r.view.bytes || 0 : 0),
    0
  );

  const normalizedQuery = query.trim().toLowerCase();
  const filteredRows = rows.filter(({ book, view }) => {
    if (filter === 'done' && view.status !== 'done') return false;
    if (filter === 'pending' && view.status === 'done') return false;
    if (normalizedQuery) {
      const hay = `${book.title} ${book.author || ''}`.toLowerCase();
      if (!hay.includes(normalizedQuery)) return false;
    }
    return true;
  });
  const counts: Record<FilterKey, number> = {
    all: rows.length,
    done: doneCount,
    pending: remaining,
  };
  const showSearch = rows.length >= 6 || query.length > 0;

  const startAll = async () => {
    if (offlineRunning || !books.length) return;
    try {
      const res = await cacheShelfOffline();
      if (res.failed > 0) {
        showToast(`已下载 ${res.downloaded} 本，${res.failed} 本失败`);
      } else if (res.downloaded > 0) {
        showToast(`已下载 ${res.downloaded} 本到本机`);
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : '下载失败');
    }
  };

  const downloadOne = async (b: Book) => {
    if (offlineRunning) return;
    try {
      const res = await cacheShelfOffline({ bookIds: [b.id] });
      if (res.failed > 0 && res.error) showToast(res.error);
    } catch (e) {
      showToast(e instanceof Error ? e.message : '下载失败');
    }
  };

  if (!mounted) return null;

  const deskOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  const deskScale = anim.interpolate({ inputRange: [0, 1], outputRange: [0.985, 1] });

  const webHint =
    webSavePlatform() === 'desktop'
      ? '保存在当前浏览器的本地空间，不会出现在电脑「下载」文件夹。清除浏览器数据会一并清除；需要实体文件时，请到书架点封面上的下载按钮。'
      : '保存在当前浏览器的本地空间，不会出现在手机文件夹里。清除浏览器数据会一并清除；需要实体文件时，请到书架点封面上的下载按钮。';
  
  const summarySub = offlineRunning
    ? `正在保存剩余 ${remaining} 本，离开页面也会继续`
    : allDone
      ? '断网也能打开书架里的每一本书'
      : doneCount > 0
        ? `断网可读这 ${doneCount} 本，还有 ${remaining} 本未下载`
        : '把书保存到本机，断网也能继续读';

  const actionLabel =
    errorCount > 0 && errorCount === remaining
      ? `重试未完成（${errorCount}）`
      : doneCount === 0
        ? '全部下载到本机'
        : `继续下载（${remaining} 本）`;

  const header = (
    <View style={styles.header}>
      {/* 总览：只保留已在本机数量、占用空间、进度和主操作 */}
      <View style={styles.summary}>
        <View style={styles.summaryTop}>
          <Text
            testID="offline-page-summary"
            accessibilityLabel={`${doneCount} / ${rows.length} 本已在本机`}
            style={styles.countLine}
            numberOfLines={1}
          >
            <Text style={styles.countBig}>{doneCount} / {rows.length}</Text>
            <Text style={styles.countUnit}> 本已在本机</Text>
          </Text>
          <View style={styles.sizeBox}>
            <Text style={styles.sizeLabel}>已占空间</Text>
            <Text style={[styles.sizeVal, tabular]} numberOfLines={1}>
              {totalBytes > 0 ? formatBytes(totalBytes) : '—'}
            </Text>
          </View>
        </View>

        <View style={styles.progressRow}>
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                allDone && styles.progressFillDone,
                { width: `${totalPercent}%` },
              ]}
            />
          </View>
          <Text style={[styles.percentTxt, tabular]} testID="offline-page-percent">
            {totalPercent}%
          </Text>
        </View>
        <Text style={styles.summarySub}>{summarySub}</Text>

        {offlineRunning ? (
          <View style={styles.runningPill} testID="offline-page-running">
            <ActivityIndicator size="small" color={colors.tint} />
            <Text style={styles.runningTxt}>后台下载中，可先返回</Text>
          </View>
        ) : !allDone && rows.length > 0 ? (
          <Pressable
            testID="offline-page-download-all"
            onPress={() => void startAll()}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel={errorCount > 0 ? '重试未完成的书籍' : '下载剩余书籍到本机'}
          >
            <Icon name="download" size={16} color={colors.cream} strokeWidth={2} />
            <Text style={styles.primaryTxt}>{actionLabel}</Text>
          </Pressable>
        ) : allDone ? (
          <View style={styles.donePill} testID="offline-page-all-done">
            <Icon name="check" size={15} color={colors.success} strokeWidth={2.2} />
            <Text style={styles.donePillTxt}>全部可离线阅读</Text>
          </View>
        ) : null}
      </View>

      {/* 存储位置：默认收起，避免把路径和存储术语堆在首屏 */}
      <Pressable
        testID="offline-page-location-toggle"
        onPress={() => setShowLocation((v) => !v)}
        style={({ pressed }) => [styles.storageRow, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={showLocation ? '收起文件存放说明' : '查看文件存放在哪里'}
      >
        <Icon name="folder" size={15} color={colors.ink2} />
        <Text style={styles.storageTitle}>这些文件存在哪里？</Text>
        <View style={{ transform: [{ rotate: showLocation ? '90deg' : '0deg' }] }}>
          <Icon name="chevron" size={14} color={colors.ink3} />
        </View>
      </Pressable>
      {showLocation ? (
        <View style={styles.storageBody} testID="offline-page-location">
          <Text style={styles.storagePath} selectable testID="offline-page-location-path">
            {storageStatus?.label || offlineDirHint()}
          </Text>
          <Text style={styles.storageHint}>
            {Platform.OS === 'web'
              ? webHint
              : storageStatus
                ? storageStatus.hint
                : '正在读取存放位置…'}
          </Text>
          {storageStatus?.canMigrate ? (
            <Pressable
              testID="offline-page-migrate-visible"
              onPress={() => void handleMigrateStorage()}
              disabled={migrating}
              style={({ pressed }) => [
                styles.migrateBtn,
                migrating && styles.migrateBtnDisabled,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={
                storageStatus.kind === 'android-saf' ? '更改可见文件夹' : '迁移到可见文件夹'
              }
            >
              {migrating ? (
                <ActivityIndicator size="small" color={colors.cream} />
              ) : (
                <Icon name="folder" size={15} color={colors.cream} strokeWidth={1.8} />
              )}
              <Text style={styles.migrateBtnTxt}>
                {migrating
                  ? '正在迁移…'
                  : storageStatus.kind === 'android-saf'
                    ? '更改可见文件夹'
                    : '迁移到可见文件夹'}
              </Text>
            </Pressable>
          ) : null}
          {Platform.OS === 'android' && storageStatus?.kind === 'android-private' ? (
            <Text style={styles.storageHint}>
              迁移时会打开系统文件夹选择器，在所选位置创建「藏卷」文件夹并搬入全部离线正文；原文件会在校验成功后清理。
            </Text>
          ) : null}
        </View>
      ) : null}

      {rows.length > 0 ? (
        <>
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>书架里的书</Text>
            <Text style={[styles.sectionCount, tabular]}>
              {filteredRows.length === rows.length
                ? `${rows.length} 本`
                : `${filteredRows.length} / ${rows.length} 本`}
            </Text>
          </View>

          <View style={styles.tabs}>
            {FILTERS.map((f) => {
              const active = filter === f.key;
              return (
                <Pressable
                  key={f.key}
                  testID={`offline-page-filter-${f.key}`}
                  onPress={() => setFilter(f.key)}
                  style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${f.label} ${counts[f.key]} 本`}
                >
                  <Text style={[styles.tabTxt, active && styles.tabTxtOn]}>{f.label}</Text>
                  <Text style={[styles.tabCount, active && styles.tabCountOn, tabular]}>
                    {counts[f.key]}
                  </Text>
                  <View style={[styles.tabLine, active && styles.tabLineOn]} />
                </Pressable>
              );
            })}
          </View>

          {showSearch ? (
            <View style={styles.searchWrap}>
              <Icon name="search" size={15} color={colors.ink3} />
              <TextInput
                testID="offline-page-search"
                value={query}
                onChangeText={setQuery}
                placeholder="搜索书名或作者"
                placeholderTextColor={colors.ink3}
                style={styles.searchInput}
                returnKeyType="search"
                autoCorrect={false}
                autoCapitalize="none"
                accessibilityLabel="搜索书名或作者"
              />
              {query ? (
                <Pressable
                  testID="offline-page-search-clear"
                  onPress={() => setQuery('')}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="清除搜索"
                >
                  <Icon name="close" size={14} color={colors.ink2} />
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );

  const emptyState =
    rows.length === 0 ? (
      <View style={styles.empty} testID="offline-page-empty">
        <View style={styles.emptyIcon}>
          <Icon name="download" size={20} color={colors.ink3} strokeWidth={1.8} />
        </View>
        <Text style={styles.emptyTitle}>书架还是空的</Text>
        <Text style={styles.emptySub}>先到书架导入或下载一本书，再回来保存到本机</Text>
      </View>
    ) : (
      <View style={styles.empty} testID="offline-page-empty-filter">
        <Text style={styles.emptyTitle}>没有找到符合的书</Text>
        <Text style={styles.emptySub}>
          {normalizedQuery ? '换个关键词，或清除搜索条件' : '切回「全部」看看其他书'}
        </Text>
        <Pressable
          testID="offline-page-clear-filter"
          onPress={() => {
            setQuery('');
            setFilter('all');
          }}
          style={({ pressed }) => [styles.emptyBtn, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="清除搜索和筛选"
        >
          <Text style={styles.emptyBtnTxt}>清除筛选</Text>
        </Pressable>
      </View>
    );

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
        {/* 顶部导航栏 */}
        <View style={[styles.topBar, { paddingTop: Math.max(insets.top, desktop ? 16 : 10) + (desktop ? 10 : 6) }]}>
          <View style={styles.topInner}>
            <Pressable
              testID="offline-page-back"
              onPress={handleClose}
              style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="返回我的"
            >
              <Icon name="back" size={19} color={colors.ink} strokeWidth={2} />
            </Pressable>
            <View style={styles.topTitleWrap}>
              <Text style={styles.topEyebrow}>离线阅读</Text>
              <Text style={styles.topTitle} numberOfLines={1}>
                本机离线文件
              </Text>
            </View>
            <View style={styles.topSpacer} />
          </View>
        </View>

        <FlatList
          style={{ flex: 1 }}
          data={filteredRows}
          keyExtractor={(item) => item.book.id}
          ListHeaderComponent={header}
          ListEmptyComponent={emptyState}
          ListFooterComponent={<View style={{ height: 8 }} />}
          contentContainerStyle={[
            styles.scroll,
            desktop && styles.scrollDesk,
            { paddingBottom: Math.max(insets.bottom, 16) + 32 },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={isIOS ? 'interactive' : 'on-drag'}
          initialNumToRender={14}
          maxToRenderPerBatch={12}
          windowSize={7}
          renderItem={({ item: { book: b, view }, index }) => {
            const pct = Math.max(0, Math.min(100, Math.round(view.percent)));
            const done = view.status === 'done';
            const active = view.status === 'downloading';
            const queued = view.status === 'queued';
            const failed = view.status === 'error';
            const checking = view.status === 'checking';
            const canDownload = !offlineRunning && (failed || view.status === 'idle');
            let statusLine = view.label;
            if (done) {
              statusLine = view.bytes ? `已在本机 · ${formatBytes(view.bytes)}` : '已在本机';
            } else if (failed) {
              statusLine = `下载失败：${view.error || view.label}`;
            } else if (checking) {
              statusLine = '正在检查…';
            } else if (view.status === 'idle') {
              statusLine = '尚未下载';
            }
            const metaLine = `${b.author ? `${b.author} · ` : ''}${statusLine}`;
            const rowStyle = [
              styles.row,
              index === 0 && styles.rowFirst,
              index === filteredRows.length - 1 && styles.rowLast,
            ];
            const rowBody = (
              <>
                <Cover book={b} size="xs" width={30} style={{ width: 30, height: 42 }} />
                <View style={styles.rowMain}>
                  <Text style={styles.bookTitle} numberOfLines={1}>
                    {b.title}
                  </Text>
                  <Text
                    testID={`offline-page-status-${b.id}`}
                    style={[
                      styles.rowMeta,
                      active && styles.rowMetaActive,
                      failed && styles.rowMetaError,
                    ]}
                    numberOfLines={2}
                  >
                    {metaLine}
                  </Text>
                  {active ? (
                    <View style={styles.barTrack}>
                      <View style={[styles.barFill, { width: `${pct}%` }]} />
                    </View>
                  ) : null}
                </View>

                {active ? (
                  <Text style={[styles.rowPct, tabular]}>{pct}%</Text>
                ) : queued || checking ? (
                  <ActivityIndicator size="small" color={colors.tint} />
                ) : done ? (
                  <View style={styles.rowDoneRight}>
                    <View style={styles.doneMark}>
                      <Icon name="check" size={13} color={colors.success} strokeWidth={2.2} />
                    </View>
                    <Icon name="chevron" size={13} color={colors.ink3} />
                  </View>
                ) : (
                  <Pressable
                    testID={`offline-page-retry-${b.id}`}
                    onPress={() => void downloadOne(b)}
                    disabled={!canDownload}
                    style={({ pressed }) => [
                      styles.rowBtn,
                      failed && styles.rowBtnError,
                      !canDownload && styles.rowBtnDisabled,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={failed ? `重试下载 ${b.title}` : `下载 ${b.title} 到本机`}
                  >
                    <Text style={[styles.rowBtnTxt, failed && styles.rowBtnTxtError]}>
                      {failed ? '重试' : '下载'}
                    </Text>
                  </Pressable>
                )}
              </>
            );
            if (done) {
              return (
                <Pressable
                  testID={`offline-page-book-${b.id}`}
                  onPress={() => openPathSheet(b)}
                  style={({ pressed }) => [...rowStyle, pressed && styles.rowPressed]}
                  accessibilityRole="button"
                  accessibilityLabel={`查看《${b.title}》本机地址`}
                >
                  {rowBody}
                </Pressable>
              );
            }
            return (
              <View testID={`offline-page-book-${b.id}`} style={rowStyle}>
                {rowBody}
              </View>
            );
          }}
        />

        {/* 本机地址弹层：点已在本机的书卡片打开；Web 端不显示「打开所在目录」 */}
        {pathTarget ? (
          <View style={[styles.pathLayer, desktop && styles.pathLayerDesk]} pointerEvents="box-none">
            <Pressable
              style={styles.pathBackdrop}
              onPress={closePathSheet}
              accessibilityRole="button"
              accessibilityLabel="关闭本机地址"
            />
            <View
              testID="offline-path-sheet"
              style={[
                styles.pathSheet,
                desktop && styles.pathSheetDesk,
                { paddingBottom: Math.max(insets.bottom, 16) + 14 },
              ]}
            >
              {!desktop ? <View style={styles.pathGrab} /> : null}
              <View style={styles.pathHead}>
                <View style={styles.pathHeadIcon}>
                  <Icon name="folder" size={18} color={colors.ink} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.pathTitle}>本机地址</Text>
                  <Text style={styles.pathSub} numberOfLines={1}>
                    {pathTarget.title}
                  </Text>
                </View>
                <Pressable
                  testID="offline-path-close"
                  onPress={closePathSheet}
                  style={({ pressed }) => [styles.pathCloseBtn, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel="关闭本机地址"
                >
                  <Icon name="close" size={15} color={colors.ink2} />
                </Pressable>
              </View>

              {pathLoading ? (
                <View style={styles.pathLoading}>
                  <ActivityIndicator size="small" color={colors.tint} />
                  <Text style={styles.pathLoadingTxt}>正在读取本机地址…</Text>
                </View>
              ) : (
                <>
                  <View style={styles.pathBox}>
                    <Text style={styles.pathLabel}>
                      {Platform.OS === 'web' ? '缓存地址' : '文件路径'}
                    </Text>
                    <Text
                      testID="offline-path-address"
                      style={styles.pathValue}
                      selectable
                    >
                      {pathInfo?.address || '—'}
                    </Text>
                  </View>
                  <Text style={styles.pathNote}>
                    {Platform.OS === 'web'
                      ? '浏览器端只展示缓存地址，不支持打开系统文件夹。'
                      : '点击下方按钮，在系统文件管理器中打开所在目录。'}
                  </Text>
                </>
              )}

              <View style={styles.pathActions}>
                {Platform.OS !== 'web' ? (
                  <>
                    <Pressable
                      testID="offline-path-close-btn"
                      onPress={closePathSheet}
                      style={({ pressed }) => [styles.pathCancelBtn, pressed && styles.pressed]}
                      accessibilityRole="button"
                      accessibilityLabel="关闭本机地址"
                    >
                      <Text style={styles.pathCancelTxt}>关闭</Text>
                    </Pressable>
                    <Pressable
                      testID="offline-path-open-dir"
                      onPress={() => void handleOpenDirectory()}
                      disabled={pathLoading || openingDir || !pathInfo?.directoryUri}
                      style={({ pressed }) => [
                        styles.pathOpenBtn,
                        (pathLoading || openingDir || !pathInfo?.directoryUri) && styles.pathOpenBtnDisabled,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel="打开文件所在目录"
                    >
                      {openingDir ? (
                        <ActivityIndicator size="small" color={colors.cream} />
                      ) : (
                        <Icon name="folder" size={15} color={colors.cream} strokeWidth={1.8} />
                      )}
                      <Text style={styles.pathOpenTxt}>打开所在目录</Text>
                    </Pressable>
                  </>
                ) : (
                  <Pressable
                    testID="offline-path-close-btn"
                    onPress={closePathSheet}
                    style={({ pressed }) => [styles.pathCloseFullBtn, pressed && styles.pressed]}
                    accessibilityRole="button"
                    accessibilityLabel="关闭本机地址"
                  >
                    <Text style={styles.pathCancelTxt}>关闭</Text>
                  </Pressable>
                )}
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

/** 主题化样式：色板随日间 / 深夜切换重建 */
function useThemed() {
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  rootInk: { backgroundColor: INK_PAPER },
  page: { flex: 1 },
  pressed: { opacity: 0.68 },

  topBar: { paddingHorizontal: 20, paddingBottom: 6 },
  topInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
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
  topTitleWrap: { flex: 1, minWidth: 0 },
  topEyebrow: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 1.4,
    color: colors.ink3,
    fontFamily: fonts.sans,
  },
  topTitle: {
    fontSize: 23,
    lineHeight: 28,
    fontWeight: '700',
    color: colors.ink,
    fontFamily: fonts.serif,
    marginTop: 1,
  },
  topSpacer: { width: 38 },

  scroll: { paddingHorizontal: 20, paddingTop: 4 },
  scrollDesk: { width: '100%', maxWidth: 760, alignSelf: 'center' },

  header: { paddingBottom: 10 },

  summary: {
    backgroundColor: colors.glass,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colors.hairline,
    borderTopWidth: 2,
    borderTopColor: colors.ink,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 15,
  },
  summaryTop: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 10,
  },
  countLine: { flex: 1, minWidth: 0, color: colors.ink },
  countBig: {
    fontFamily: fonts.serif,
    fontSize: 29,
    lineHeight: 34,
    fontWeight: '700',
    color: colors.ink,
    letterSpacing: 0.1,
  },
  countUnit: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.ink2,
  },
  sizeBox: { alignItems: 'flex-end', flexShrink: 0, paddingBottom: 2 },
  sizeLabel: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: '600',
    letterSpacing: 0.5,
    color: colors.ink3,
  },
  sizeVal: {
    marginTop: 2,
    fontFamily: fonts.serif,
    fontSize: 15.5,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.ink,
  },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 11 },
  progressTrack: { flex: 1, height: 2, backgroundColor: colors.well, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: colors.tint },
  progressFillDone: { backgroundColor: colors.success },
  percentTxt: {
    minWidth: 34,
    textAlign: 'right',
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: '600',
    color: colors.ink2,
    fontFamily: fonts.sans,
  },
  summarySub: {
    marginTop: 8,
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.ink2,
    fontFamily: fonts.sans,
  },
  primaryBtn: {
    marginTop: 12,
    height: 42,
    borderRadius: 2,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryTxt: { color: colors.cream, fontSize: 13.5, fontWeight: '600', fontFamily: fonts.sans },
  runningPill: {
    marginTop: 12,
    height: 42,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glassClear,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  runningTxt: { fontSize: 12.5, fontWeight: '600', color: colors.ink2, fontFamily: fonts.sans },
  donePill: {
    marginTop: 11,
    height: 22,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  donePillTxt: { fontSize: 12.5, fontWeight: '600', color: colors.success, fontFamily: fonts.sans },

  storageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 42,
    marginTop: 8,
    paddingHorizontal: 2,
  },
  storageTitle: {
    flex: 1,
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.ink2,
  },
  storageBody: {
    marginTop: 2,
    padding: 12,
    gap: 6,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glassClear,
  },
  storagePath: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 17,
    fontWeight: '600',
    color: colors.ink2,
  },
  storageHint: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 18,
    color: colors.ink3,
  },
  migrateBtn: {
    marginTop: 10,
    height: 42,
    borderRadius: 2,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  migrateBtnDisabled: { opacity: 0.55 },
  migrateBtnTxt: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.cream,
  },

  sectionHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 8,
  },
  sectionTitle: {
    fontFamily: fonts.serif,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: 0.3,
    color: colors.ink,
  },
  sectionCount: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.ink3,
  },
  tabs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    marginTop: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.hairline,
  },
  tab: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    paddingTop: 9,
    paddingBottom: 9,
  },
  tabTxt: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    color: colors.ink2,
  },
  tabTxtOn: {
    fontWeight: '700',
    color: colors.ink,
  },
  tabCount: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: '500',
    color: colors.ink3,
  },
  tabCountOn: { color: colors.ink2 },
  tabLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -StyleSheet.hairlineWidth,
    height: 2,
    backgroundColor: 'transparent',
  },
  tabLineOn: { backgroundColor: colors.ink },

  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 38,
    marginTop: 10,
    paddingHorizontal: 11,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    height: 36,
    paddingVertical: 0,
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.ink,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null),
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 62,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: colors.glass,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: colors.hairline,
  },
  rowFirst: { borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  rowLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
  },
  rowMain: { flex: 1, minWidth: 0 },
  bookTitle: {
    fontFamily: fonts.serif,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.ink,
  },
  rowMeta: {
    marginTop: 2,
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16.5,
    color: colors.ink2,
  },
  rowMetaActive: { color: colors.tint, fontWeight: '600' },
  rowMetaError: { color: colors.error },
  barTrack: {
    height: 2,
    marginTop: 5,
    backgroundColor: colors.well,
    overflow: 'hidden',
  },
  barFill: { height: '100%', backgroundColor: colors.tint },
  rowPct: {
    minWidth: 40,
    textAlign: 'right',
    fontFamily: fonts.serif,
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '700',
    color: colors.tint,
  },
  doneMark: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(63,111,81,0.26)',
    backgroundColor: 'rgba(63,111,81,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBtn: {
    minWidth: 50,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBtnError: { borderColor: colors.error },
  rowBtnDisabled: { opacity: 0.35 },
  rowBtnTxt: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.ink,
  },
  rowBtnTxtError: { color: colors.error },
  rowPressed: { backgroundColor: colors.glassClear },
  rowDoneRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },

  pathLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'flex-end',
    alignItems: 'center',
    zIndex: 30,
  },
  pathLayerDesk: { justifyContent: 'center' },
  pathBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(22,20,16,0.28)',
  },
  pathSheet: {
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
  pathSheetDesk: {
    maxWidth: 520,
    borderRadius: radius.hero,
    borderBottomWidth: 1,
    paddingTop: 20,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 24px 70px rgba(20,18,14,0.24)' } as any)
      : {
          shadowColor: '#14120E',
          shadowOpacity: 0.24,
          shadowRadius: 36,
          shadowOffset: { width: 0, height: 14 },
        }),
  },
  pathGrab: {
    alignSelf: 'center',
    width: 34,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.hairline,
    marginBottom: 12,
  },
  pathHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    marginBottom: 14,
  },
  pathHeadIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pathTitle: {
    fontFamily: fonts.serif,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
    color: colors.ink,
  },
  pathSub: {
    marginTop: 1,
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: colors.ink2,
  },
  pathCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pathLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 76,
    paddingHorizontal: 14,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glassClear,
  },
  pathLoadingTxt: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    color: colors.ink2,
  },
  pathBox: {
    padding: 13,
    gap: 6,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glassClear,
  },
  pathLabel: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: colors.ink3,
  },
  pathValue: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 19,
    fontWeight: '500',
    color: colors.ink,
  },
  pathNote: {
    marginTop: 9,
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 17,
    color: colors.ink3,
  },
  pathActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 16,
  },
  pathCancelBtn: {
    height: 44,
    paddingHorizontal: 18,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pathCancelTxt: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  pathOpenBtn: {
    flex: 1,
    height: 44,
    borderRadius: 2,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  pathOpenBtnDisabled: { opacity: 0.42 },
  pathOpenTxt: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.cream,
  },
  pathCloseFullBtn: {
    flex: 1,
    height: 44,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colors.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },

  empty: {
    marginTop: 12,
    alignItems: 'center',
    paddingVertical: 30,
    paddingHorizontal: 20,
    gap: 7,
    borderRadius: 2,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.hairline,
    backgroundColor: colors.glassClear,
  },
  emptyIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  emptyTitle: {
    fontFamily: fonts.serif,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '700',
    color: colors.ink,
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 12.5,
    color: colors.ink2,
    textAlign: 'center',
    lineHeight: 19,
    fontFamily: fonts.sans,
    maxWidth: 280,
  },
  emptyBtn: {
    marginTop: 6,
    height: 34,
    paddingHorizontal: 16,
    borderRadius: 2,
    borderWidth: 1,
    borderColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBtnTxt: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.ink,
  },
});