import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts, glassShadow, radius, tabular } from '../theme';
import type { Book } from '../types';
import {
  bookOfflineLocation,
  getBookContentBytes,
  hasBookContent,
  offlineDirHint,
} from '../books/storage';
import { webSavePlatform } from '../books/download';
import { formatBytes } from '../api/bridge';
import { Icon } from '../components/Icon';
import { Cover } from '../components/Cover';
import { DUR, EASE_OUT, NATIVE, SPRING_SOFT } from '../motion';
import { useIsDesktop } from '../layout';
import { useStore } from '../store';

type Props = {
  visible: boolean;
  books: Book[];
  /** 从「下载到本机」进入时自动开始下载未缓存的书；从「查看本机文件」进入则只展示 */
  autoStart?: boolean;
  onClose: () => void;
};

type LocalState = { ready: boolean; bytes: number };

type RowView = {
  status: 'done' | 'downloading' | 'queued' | 'error' | 'idle' | 'checking';
  percent: number;
  label: string;
  bytes?: number;
  loaded?: number;
  total?: number;
  error?: string;
};

/**
 * 离线阅读 · 本机离线文件独立页面。
 * 点击「我的 → 离线阅读 → 下载到本机」进入：
 * - 逐本展示下载进度（排队 / 读取云端字节百分比 / 写入本机 / 完成 / 失败）；
 * - 逐本展示实际存放位置，以及当前设备 / 浏览器使用的离线存储目录说明；
 * - 下载在 Store 中后台执行，关闭页面不会中断，再次进入可继续查看进度。
 */
export function OfflineScreen({ visible, books, autoStart, onClose }: Props) {
  const desktop = useIsDesktop();
  const insets = useSafeAreaInsets();
  const isIOS = Platform.OS === 'ios';
  const { width: winW } = useWindowDimensions();
  const {
    offlineBookStates,
    offlineRunning,
    cacheShelfOffline,
    showToast,
  } = useStore();

  const [mounted, setMounted] = useState(visible);
  const [localRows, setLocalRows] = useState<Record<string, LocalState>>({});
  const [scanning, setScanning] = useState(false);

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
    setScanning(true);
    try {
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
    } finally {
      setScanning(false);
    }
  }, []);

  // 进入 / 退出动画（与文件夹详情页保持一致的全屏推入 / 桌面淡入）
  useEffect(() => {
    if (visible) {
      autoStartedRef.current = false;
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
      void refreshLocal();
    } else if (mounted) {
      anim.stopAnimation();
      Animated.timing(anim, {
        toValue: 0,
        duration: desktop ? DUR.fast : 220,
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
  const totalPercent = rows.length
    ? Math.round(rows.reduce((sum, r) => sum + (r.view.status === 'done' ? 100 : 0), 0) / rows.length)
    : 0;
  const allDone = rows.length > 0 && doneCount >= rows.length;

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

  const slideX = anim.interpolate({ inputRange: [0, 1], outputRange: [desktop ? 0 : Math.max(winW, 320), 0] });
  const deskOpacity = anim.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  const deskScale = anim.interpolate({ inputRange: [0, 1], outputRange: [0.985, 1] });

  const webHint =
    webSavePlatform() === 'desktop'
      ? '缓存在当前浏览器的本地数据库（IndexedDB），不会写入电脑的下载文件夹。需要可拷贝的实体文件时，请到书架点该书封面右上角的下载按钮。'
      : '缓存在当前浏览器的本地数据库（IndexedDB），不会写入手机文件夹。需要实体文件时，请到书架点该书封面右上角的下载按钮。';
  const nativeHint = '每本书的正文以 JSON 存放在应用文档目录，卸载应用或清除应用数据后会一并清除。';

  const heroTitle = offlineRunning
    ? '正在下载到本机…'
    : allDone
      ? '全部书籍已在本机'
      : `${doneCount} / ${rows.length} 本已在本机`;
  const heroSub = offlineRunning
    ? '可先返回，下载会在后台继续，回到这里可看每本书的进度'
    : allDone
      ? '断网也能打开阅读；每本书的存放位置见下方列表'
      : doneCount > 0
        ? `还有 ${rows.length - doneCount} 本未完成，可继续全部下载，或在下面对单本重试`
        : '按顺序把书架里尚未缓存的书保存到本机，断网也能读';

  return (
    <Modal visible={mounted} animationType="none" onRequestClose={handleClose} statusBarTranslucent>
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

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={[
            styles.scroll,
            desktop && styles.scrollDesk,
            { paddingBottom: Math.max(insets.bottom, 16) + 32 },
          ]}
          showsVerticalScrollIndicator={false}
        >
          {/* 总览 + 主操作 */}
          <View style={styles.hero}>
            <View style={styles.heroRow}>
              <View style={styles.heroIcon}>
                <Icon name="download" size={25} color={colors.cream} strokeWidth={1.8} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.heroTitle} testID="offline-page-summary">
                  {heroTitle}
                </Text>
                <Text style={styles.heroSub}>{heroSub}</Text>
              </View>
            </View>

            <View style={styles.heroProgress}>
              <View style={styles.heroBarTrack}>
                <View
                  style={[
                    styles.heroBarFill,
                    allDone && styles.heroBarFillDone,
                    { width: `${totalPercent}%` },
                  ]}
                />
              </View>
              <Text style={[styles.heroPercent, tabular]} testID="offline-page-percent">
                {totalPercent}%
              </Text>
            </View>

            {offlineRunning ? (
              <View style={styles.runningPill} testID="offline-page-running">
                <ActivityIndicator size="small" color={colors.tint} />
                <Text style={styles.runningTxt}>下载在后台进行中，可先返回</Text>
              </View>
            ) : !allDone && rows.length > 0 ? (
              <Pressable
                testID="offline-page-download-all"
                onPress={() => void startAll()}
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel={errorCount > 0 ? '重试未完成的书籍' : '下载全部书籍到本机'}
              >
                <Icon name="download" size={16} color={colors.cream} strokeWidth={2.2} />
                <Text style={styles.primaryTxt}>
                  {errorCount > 0 ? `重试未完成（${errorCount}）` : '全部下载到本机'}
                </Text>
              </Pressable>
            ) : allDone ? (
              <View style={styles.donePill} testID="offline-page-all-done">
                <Icon name="check" size={15} color={colors.success} strokeWidth={2.2} />
                <Text style={styles.donePillTxt}>书架上的书都已在本机</Text>
              </View>
            ) : null}
          </View>

          {/* 全局存储位置 */}
          <View style={styles.locationCard} testID="offline-page-location">
            <View style={styles.locationHead}>
              <View style={styles.locationIcon}>
                <Icon name="folder" size={17} color={colors.tint} strokeWidth={1.8} />
              </View>
              <Text style={styles.locationLabel}>所在位置</Text>
            </View>
            <Text style={styles.locationPath} selectable testID="offline-page-location-path">
              {offlineDirHint()}
            </Text>
            <Text style={styles.locationHint}>{Platform.OS === 'web' ? webHint : nativeHint}</Text>
          </View>

          {/* 书籍列表：逐本进度 + 位置 */}
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>每本书的下载进度</Text>
            <Text style={[styles.sectionCount, tabular]}>
              {doneCount} / {rows.length} 本
            </Text>
          </View>

          {rows.length === 0 ? (
            <View style={styles.empty}>
              <View style={styles.emptyIcon}>
                <Icon name="download" size={22} color={colors.ink3} strokeWidth={1.8} />
              </View>
              <Text style={styles.emptyTitle}>书架还是空的</Text>
              <Text style={styles.emptySub}>先到书架导入或下载一本书，再回来缓存到本机</Text>
            </View>
          ) : (
            <View style={styles.list}>
              {rows.map(({ book: b, view }) => {
                const pct = Math.max(0, Math.min(100, Math.round(view.percent)));
                const done = view.status === 'done';
                const active = view.status === 'downloading';
                const queued = view.status === 'queued';
                const failed = view.status === 'error';
                const checking = view.status === 'checking';
                const canDownload = !offlineRunning && (failed || view.status === 'idle');
                let statusLine = view.label;
                if (done) {
                  statusLine = view.bytes ? `已保存到本机 · ${formatBytes(view.bytes)}` : '已保存到本机';
                } else if (active) {
                  const sizePart =
                    view.loaded && view.total
                      ? ` · ${formatBytes(view.loaded)} / ${formatBytes(view.total)}`
                      : '';
                  statusLine = `${view.label} · ${pct}%${sizePart}`;
                } else if (failed) {
                  statusLine = `下载失败：${view.error || view.label}`;
                }
                return (
                  <View key={b.id} style={styles.row} testID={`offline-page-book-${b.id}`}>
                    <View style={styles.rowTop}>
                      <Cover book={b} size="xs" width={34} style={{ width: 34, height: 48 }} />
                      <View style={styles.rowMain}>
                        <Text style={styles.bookTitle} numberOfLines={1}>
                          {b.title}
                        </Text>
                        <Text style={styles.bookSub} numberOfLines={1}>
                          {b.author || '佚名'}
                        </Text>
                        <Text
                          style={[
                            styles.statusTxt,
                            done && styles.statusTxtDone,
                            active && styles.statusTxtActive,
                            failed && styles.statusTxtError,
                          ]}
                          numberOfLines={2}
                          testID={`offline-page-status-${b.id}`}
                        >
                          {statusLine}
                        </Text>
                      </View>
                      {active || queued || checking ? (
                        <View style={styles.rowRight}>
                          {active ? (
                            <Text style={[styles.percentTxt, tabular]}>{pct}%</Text>
                          ) : (
                            <ActivityIndicator size="small" color={colors.tint} />
                          )}
                        </View>
                      ) : done ? (
                        <View style={[styles.doneBadge]}>
                          <Icon name="check" size={14} color={colors.success} strokeWidth={2.2} />
                        </View>
                      ) : (
                        <Pressable
                          testID={`offline-page-retry-${b.id}`}
                          onPress={() => void downloadOne(b)}
                          disabled={!canDownload}
                          style={({ pressed }) => [
                            styles.rowBtn,
                            !canDownload && { opacity: 0.5 },
                            pressed && styles.pressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityLabel={failed ? `重试下载 ${b.title}` : `下载 ${b.title} 到本机`}
                        >
                          <Text style={styles.rowBtnTxt}>{failed ? '重试' : '下载'}</Text>
                        </Pressable>
                      )}
                    </View>

                    {(done || active || queued) && (
                      <View style={styles.barTrack}>
                        <View
                          style={[
                            styles.barFill,
                            done && styles.barFillDone,
                            { width: `${done ? 100 : pct}%` },
                          ]}
                        />
                      </View>
                    )}

                    <View style={styles.locRow}>
                      <Icon name="folder" size={12} color={colors.ink3} strokeWidth={1.8} />
                      <Text
                        style={styles.locTxt}
                        numberOfLines={2}
                        selectable
                        testID={`offline-page-location-${b.id}`}
                      >
                        {bookOfflineLocation(b.id)}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          )}

          <Text style={styles.note}>
            下载会按顺序逐本进行，可随时返回；每本书的进度与存放位置都保留在这个页面。
          </Text>
        </ScrollView>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  pressed: { opacity: 0.72 },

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

  scroll: { paddingHorizontal: 16, paddingTop: 6, gap: 14 },
  scrollDesk: { maxWidth: 980, width: '100%', alignSelf: 'center', paddingHorizontal: 32, paddingTop: 14, gap: 16 },

  hero: {
    backgroundColor: colors.glass,
    borderRadius: radius.hero,
    borderWidth: 1,
    borderColor: colors.hairline,
    padding: 16,
    gap: 14,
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
  heroTitle: { fontSize: 21, fontWeight: '800', color: colors.ink, fontFamily: fonts.sans, letterSpacing: 0.2 },
  heroSub: { fontSize: 12.5, color: colors.ink2, marginTop: 4, lineHeight: 18, fontFamily: fonts.sans },
  heroProgress: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  heroBarTrack: { flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.well, overflow: 'hidden' },
  heroBarFill: { height: '100%', borderRadius: 3, backgroundColor: colors.tint },
  heroBarFillDone: { backgroundColor: colors.success },
  heroPercent: { minWidth: 40, textAlign: 'right', fontSize: 12.5, fontWeight: '700', color: colors.ink2, fontFamily: fonts.sans },
  primaryBtn: {
    height: 46,
    borderRadius: radius.control,
    backgroundColor: colors.ink,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryTxt: { color: colors.cream, fontSize: 14.5, fontWeight: '700', fontFamily: fonts.sans },
  runningPill: {
    height: 42,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.cream,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  runningTxt: { fontSize: 13, fontWeight: '600', color: colors.ink2, fontFamily: fonts.sans },
  donePill: {
    height: 42,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.cream,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  donePillTxt: { fontSize: 13, fontWeight: '700', color: colors.success, fontFamily: fonts.sans },

  locationCard: {
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
    padding: 14,
    gap: 8,
  },
  locationHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  locationIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  locationLabel: { fontSize: 13.5, fontWeight: '700', color: colors.ink, fontFamily: fonts.sans },
  locationPath: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: colors.ink, fontFamily: fonts.sans },
  locationHint: { fontSize: 12, lineHeight: 18, color: colors.ink2, fontFamily: fonts.sans },

  sectionHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    marginTop: 2,
  },
  sectionTitle: { fontSize: 13, fontWeight: '800', color: colors.ink, letterSpacing: 0.6, fontFamily: fonts.sans },
  sectionCount: { fontSize: 12, color: colors.ink3, fontFamily: fonts.sans },

  list: { gap: 10 },
  row: {
    borderRadius: radius.panel,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
    padding: 12,
    gap: 9,
  },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowMain: { flex: 1, minWidth: 0, gap: 2 },
  bookTitle: { fontSize: 15, fontWeight: '700', color: colors.ink, fontFamily: fonts.sans },
  bookSub: { fontSize: 12, color: colors.ink2, fontFamily: fonts.sans },
  statusTxt: { fontSize: 12, lineHeight: 17, color: colors.ink2, fontFamily: fonts.sans, marginTop: 1 },
  statusTxtDone: { color: colors.success, fontWeight: '600' },
  statusTxtActive: { color: colors.tint, fontWeight: '600' },
  statusTxtError: { color: colors.error },
  rowRight: { minWidth: 38, alignItems: 'center', justifyContent: 'center' },
  percentTxt: { fontSize: 13, fontWeight: '800', color: colors.tint, fontFamily: fonts.sans },
  doneBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(63,111,81,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBtn: {
    height: 34,
    paddingHorizontal: 13,
    borderRadius: radius.pill,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowBtnTxt: { color: colors.cream, fontSize: 12, fontWeight: '700', fontFamily: fonts.sans },

  barTrack: { height: 4, borderRadius: 2, backgroundColor: colors.well, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 2, backgroundColor: colors.tint },
  barFillDone: { backgroundColor: colors.success },

  locRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingTop: 7,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.hairline,
  },
  locTxt: { flex: 1, minWidth: 0, fontSize: 11.5, lineHeight: 16, color: colors.ink3, fontFamily: fonts.sans },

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
  note: {
    fontSize: 11.5,
    color: colors.ink3,
    textAlign: 'center',
    lineHeight: 17,
    fontFamily: fonts.sans,
    paddingHorizontal: 12,
  },
});