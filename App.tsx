import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StoreProvider, useStore } from './src/store';
import { listenSession } from './src/audio/listenSession';
import { ListenMiniBar } from './src/components/ListenMiniBar';
import { onlineAudioSession } from './src/audio/onlineSession';
import { parseSessionBookId } from './src/audio/listenLibrary';
import { OnlineAudioMiniBar } from './src/components/OnlineAudioMiniBar';
import { BootSplash } from './src/components/BootSplash';
import { TabBar } from './src/components/TabBar';
import { PullToRefresh } from './src/components/PullToRefresh';
import { refreshWebApp } from './src/webRefresh';
import { DesktopSidebar } from './src/components/DesktopSidebar';
import { useIsDesktop } from './src/layout';
import { ToastHost } from './src/components/ToastHost';
import { ShelfScreen } from './src/screens/ShelfScreen';
import { ListenScreen } from './src/screens/ListenScreen';
import { SearchScreen } from './src/screens/SearchScreen';
import { MeScreen } from './src/screens/MeScreen';
import { ReaderScreen } from './src/screens/ReaderScreen';
import { AuthScreen } from './src/screens/AuthScreen';
import { InkGrain } from './src/components/InkGrain';
import { INK_PAPER, InkModeProvider } from './src/ink';
import { colors, MAX_WIDTH, readerThemes } from './src/theme';
import { editorialColors } from './src/editorialTheme';
import { useShelfVariant } from './src/shelfVariant';

/** 根据纸面颜色判断是否需要浅色状态栏图标（深色背景配白字） */
function isDarkHexColor(hex: string): boolean {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 128;
}

let bootPlayed = false;

/** 冷启动只播一次品牌动效；Web 预览可用 ?noboot=1 跳过（录屏 / 自动化） */
function skipBoot(): boolean {
  if (bootPlayed) return true;
  try {
    const search = String((globalThis as { location?: { search?: string } }).location?.search || '');
    if (Platform.OS === 'web' && /[?&]noboot\b/.test(search)) {
      bootPlayed = true;
      return true;
    }
  } catch {
    // 忽略
  }
  return false;
}

function Shell() {
  const { tab, setTab, listenNovelId, setListenNovelId, readerId, getBook, openReader, closeReader, prefs, authReady, authUser } = useStore();
  const book = readerId ? getBook(readerId) : null;
  const [booting, setBooting] = useState(() => !skipBoot());
  const desktop = useIsDesktop();
  const insets = useSafeAreaInsets();
  const inkMode = !!prefs.inkMode || prefs.theme === 'ink';
  const shelfVariant = useShelfVariant();
  // 编辑式书架（偶数日新版）整页是偏暖的纸色 #EFECE2；听书 Tab 的新版 UI 也是同一张纸，
  // 页面级 chrome 必须同步，否则 iOS PWA/浏览器的状态栏条带仍是旧版画布色，顶部会出现一道浅色断层
  const editorialShelf = !inkMode && (tab === 'shelf' || tab === 'listen') && shelfVariant === 'editorial';
  // 听书 Tab 进入章节列表页：全屏视图（隐藏 TabBar，返回键先回听书馆）
  const listenChaptersOpen = tab === 'listen' && listenNovelId != null;
  // 阅读器打开时，页面级 chrome（PWA/浏览器状态栏条带、overscroll 底色）跟随当前阅读主题纸色，保持沉浸式
  const readerTheme = readerId && book
    ? inkMode
      ? readerThemes.ink
      : readerThemes[prefs.theme === 'ink' ? 'paper' : prefs.theme]
    : null;
  const chromeBg = readerTheme
    ? readerTheme.bg
    : inkMode
      ? INK_PAPER
      : editorialShelf
        ? editorialColors.paper
        : colors.canvas;
  const pageTone = inkMode
    ? { backgroundColor: INK_PAPER }
    : editorialShelf
      ? { backgroundColor: editorialColors.paper }
      : null;
  const readerDark = !!readerTheme && isDarkHexColor(readerTheme.bg);
  const sessionSnap = useSyncExternalStore(listenSession.subscribe, listenSession.getSnapshot, listenSession.getSnapshot);
  // 首页书架改由悬浮音频图标承接（点击打开书籍详情），其他页签仍显示底部迷你条；
  // 听书 Tab 的章节页自带迷你播放条，不再叠一条朗读条
  const showListenBar =
    Platform.OS !== 'web' &&
    !!authUser &&
    !readerId &&
    tab !== 'shelf' &&
    !listenChaptersOpen &&
    !!sessionSnap &&
    (sessionSnap.phase === 'loading' || sessionSnap.phase === 'playing' || sessionSnap.phase === 'paused');
  const listenBarBottom = desktop ? 20 : Math.max(insets.bottom, 8) + 12 + 62 + 8;

  /* 在线听书：独立播放线程，离开阅读器也继续播，这里只放一条控制条 */
  const onlineSnap = useSyncExternalStore(
    onlineAudioSession.subscribe,
    onlineAudioSession.getSnapshot,
    onlineAudioSession.getSnapshot
  );
  // 听书 Tab 自己的章节页已有两种风格的迷你条；其它页签仍显示经典迷你条
  const onlineActive =
    Platform.OS !== 'web' &&
    !!authUser &&
    !readerId &&
    tab !== 'shelf' &&
    tab !== 'listen' &&
    !!onlineSnap &&
    (onlineSnap.phase === 'loading' || onlineSnap.phase === 'playing' || onlineSnap.phase === 'paused');
  const onlineBarBottom = showListenBar ? listenBarBottom + 64 : listenBarBottom;

  /* 退出登录时停掉后台听书，避免记到上一个账号头上 */
  useEffect(() => {
    if (authReady && !authUser) {
      listenSession.stop();
      onlineAudioSession.stop();
    }
  }, [authReady, authUser]);

  /* 全局墨水屏滤镜 + 页面级主题色：Web 端同步所有 theme-color、html/body/#root 背景，
     让 iOS/Android 浏览器与 PWA 的顶部状态栏条带跟随当前阅读背景（夜间即纯黑沉浸） */
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const root = document.documentElement;
    root.classList.toggle('cangjuan-ink', inkMode);
    const metas = Array.from(document.querySelectorAll('meta[name="theme-color"]')) as HTMLMetaElement[];
    for (const meta of metas) meta.setAttribute('content', chromeBg);
    const body = document.body;
    body.style.backgroundColor = chromeBg;
    root.style.backgroundColor = chromeBg;
    const rootEl = document.getElementById('root');
    if (rootEl) rootEl.style.backgroundColor = chromeBg;
    return () => {
      root.classList.remove('cangjuan-ink');
    };
  }, [inkMode, chromeBg]);

  // 墨屏纸色和灰阶由主题色板直接给出，不再叠加 brightness 滤镜（iOS 上 grayscale 滤镜并非所有版本都生效）
  const nativeInkStyle =
    inkMode && Platform.OS !== 'web' ? ({ filter: [{ grayscale: 1 }] } as any) : null;

  // Android 实体返回键：先关阅读器，再回书架
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (readerId) {
        closeReader();
        return true;
      }
      if (listenChaptersOpen) {
        setListenNovelId(null);
        return true;
      }
      if (tab !== 'shelf') {
        setTab('shelf');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [readerId, tab, listenChaptersOpen, closeReader, setTab, setListenNovelId]);

  const screen =
    tab === 'shelf' ? (
      <ShelfScreen />
    ) : tab === 'listen' ? (
      <ListenScreen />
    ) : tab === 'search' ? (
      <SearchScreen />
    ) : (
      <MeScreen />
    );

  return (
    <InkModeProvider value={inkMode}>
    <View style={[styles.stage, desktop && styles.stageDesktop, pageTone]}>
      <View style={[styles.app, desktop && styles.appDesktop, nativeInkStyle, pageTone]}>
        <StatusBar style={readerDark ? 'light' : 'dark'} />
        {!authReady ? (
          <View style={{ flex: 1, backgroundColor: inkMode ? INK_PAPER : colors.canvas }} />
        ) : !authUser ? (
          <>
            <AuthScreen />
            <ToastHost />
          </>
        ) : desktop ? (
          <View style={styles.desktopRow}>
            <DesktopSidebar />
            <View style={[styles.desktopMain, pageTone]}>
              <View style={[styles.screen, pageTone]}>{screen}</View>
              <ToastHost />
            </View>
          </View>
        ) : (
          <>
            <View style={[styles.screen, pageTone]}>
              {Platform.OS === 'web' ? (
                <PullToRefresh onRefresh={refreshWebApp}>{screen}</PullToRefresh>
              ) : (
                screen
              )}
            </View>
            {listenChaptersOpen ? null : <TabBar />}
            <ToastHost />
          </>
        )}
        {onlineActive && onlineSnap ? (
          <OnlineAudioMiniBar
            snap={onlineSnap}
            bottom={onlineBarBottom}
            desktop={desktop}
            onOpen={() => {
              // 听书 Tab 的在线小说会话没有本地 Book：点迷你条回到听书章节页
              const nid = parseSessionBookId(onlineSnap.bookId);
              if (nid != null) {
                setListenNovelId(nid);
                setTab('listen');
                return;
              }
              openReader(onlineSnap.bookId);
            }}
          />
        ) : null}
        {showListenBar && sessionSnap ? (
          <ListenMiniBar
            snap={sessionSnap}
            bottom={listenBarBottom}
            desktop={desktop}
            onOpen={() => openReader(sessionSnap.bookId)}
          />
        ) : null}
        {authUser && book ? <ReaderScreen key={book.id} book={book} onClose={closeReader} /> : null}
        {booting ? (
          <BootSplash
            onDone={() => {
              bootPlayed = true;
              setBooting(false);
            }}
          />
        ) : null}
        {inkMode ? <InkGrain /> : null}
      </View>
    </View>
    </InkModeProvider>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StoreProvider>
        <Shell />
      </StoreProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  stage: {
    flex: 1,
    backgroundColor: colors.backdrop,
    alignItems: 'center',
  },
  app: {
    flex: 1,
    width: '100%',
    maxWidth: MAX_WIDTH,
    backgroundColor: colors.canvas,
    overflow: 'hidden',
  },
  stageDesktop: { alignItems: 'stretch', backgroundColor: colors.canvas },
  appDesktop: { maxWidth: 'none' as unknown as number, backgroundColor: colors.canvas },
  desktopRow: { flex: 1, flexDirection: 'row' },
  desktopMain: { flex: 1, minWidth: 0, overflow: 'hidden', backgroundColor: colors.canvas },
  screen: { flex: 1 },
});
