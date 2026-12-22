import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StoreProvider, useStore } from './src/store';
import { listenSession } from './src/audio/listenSession';
import { ListenMiniBar } from './src/components/ListenMiniBar';
import { onlineAudioSession } from './src/audio/onlineSession';
import { OnlineAudioMiniBar } from './src/components/OnlineAudioMiniBar';
import { BootSplash } from './src/components/BootSplash';
import { TabBar } from './src/components/TabBar';
import { PullToRefresh } from './src/components/PullToRefresh';
import { refreshWebApp } from './src/webRefresh';
import { DesktopSidebar } from './src/components/DesktopSidebar';
import { useIsDesktop } from './src/layout';
import { ToastHost } from './src/components/ToastHost';
import { ShelfScreen } from './src/screens/ShelfScreen';
import { SearchScreen } from './src/screens/SearchScreen';
import { MeScreen } from './src/screens/MeScreen';
import { ReaderScreen } from './src/screens/ReaderScreen';
import { AuthScreen } from './src/screens/AuthScreen';
import { InkGrain } from './src/components/InkGrain';
import { colors, MAX_WIDTH } from './src/theme';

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
  const { tab, setTab, readerId, getBook, openReader, closeReader, prefs, authReady, authUser } = useStore();
  const book = readerId ? getBook(readerId) : null;
  const [booting, setBooting] = useState(() => !skipBoot());
  const desktop = useIsDesktop();
  const insets = useSafeAreaInsets();
  const inkMode = !!prefs.inkMode || prefs.theme === 'ink';
  const sessionSnap = useSyncExternalStore(listenSession.subscribe, listenSession.getSnapshot, listenSession.getSnapshot);
  const showListenBar =
    Platform.OS !== 'web' &&
    !!authUser &&
    !readerId &&
    !!sessionSnap &&
    (sessionSnap.phase === 'loading' || sessionSnap.phase === 'playing' || sessionSnap.phase === 'paused');
  const listenBarBottom = desktop ? 20 : Math.max(insets.bottom, 8) + 12 + 62 + 8;

  /* 在线听书：独立播放线程，离开阅读器也继续播，这里只放一条控制条 */
  const onlineSnap = useSyncExternalStore(
    onlineAudioSession.subscribe,
    onlineAudioSession.getSnapshot,
    onlineAudioSession.getSnapshot
  );
  const onlineActive =
    Platform.OS !== 'web' &&
    !!authUser &&
    !readerId &&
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

  /* 全局墨水屏模式：Web 端给根节点加灰阶滤镜；所有端再由 InkGrain 覆盖一层纸张颗粒 */
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const root = document.documentElement;
    root.classList.toggle('cangjuan-ink', inkMode);
    const meta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
    if (meta) meta.content = inkMode ? '#E9E8E4' : '#F4F2ED';
    const style = document.body.style;
    style.backgroundColor = inkMode ? '#E9E8E4' : '';
    return () => {
      root.classList.remove('cangjuan-ink');
    };
  }, [inkMode]);

  const nativeInkStyle =
    inkMode && Platform.OS !== 'web'
      ? ({ filter: [{ grayscale: 1 }, { contrast: 1.02 }, { brightness: 0.96 }] } as any)
      : null;

  // Android 实体返回键：先关阅读器，再回书架
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (readerId) {
        closeReader();
        return true;
      }
      if (tab !== 'shelf') {
        setTab('shelf');
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [readerId, tab, closeReader, setTab]);

  return (
    <View style={[styles.stage, desktop && styles.stageDesktop]}>
      <View style={[styles.app, desktop && styles.appDesktop, nativeInkStyle]}>
        <StatusBar style="dark" />
        {!authReady ? (
          <View style={{ flex: 1, backgroundColor: colors.canvas }} />
        ) : !authUser ? (
          <>
            <AuthScreen />
            <ToastHost />
          </>
        ) : desktop ? (
          <View style={styles.desktopRow}>
            <DesktopSidebar />
            <View style={styles.desktopMain}>
              <View style={styles.screen}>
                {tab === 'shelf' ? <ShelfScreen /> : tab === 'search' ? <SearchScreen /> : <MeScreen />}
              </View>
              <ToastHost />
            </View>
          </View>
        ) : (
          <>
            <View style={styles.screen}>
              {Platform.OS === 'web' ? (
                <PullToRefresh onRefresh={refreshWebApp}>
                  {tab === 'shelf' ? <ShelfScreen /> : tab === 'search' ? <SearchScreen /> : <MeScreen />}
                </PullToRefresh>
              ) : tab === 'shelf' ? (
                <ShelfScreen />
              ) : tab === 'search' ? (
                <SearchScreen />
              ) : (
                <MeScreen />
              )}
            </View>
            <TabBar />
            <ToastHost />
          </>
        )}
        {onlineActive && onlineSnap ? (
          <OnlineAudioMiniBar
            snap={onlineSnap}
            bottom={onlineBarBottom}
            desktop={desktop}
            onOpen={() => openReader(onlineSnap.bookId)}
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
