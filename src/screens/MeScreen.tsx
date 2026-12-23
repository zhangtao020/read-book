import React from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Atmosphere } from '../components/Atmosphere';
import { GlassPanel } from '../components/Glass';
import { Icon, type IconName } from '../components/Icon';
import { ScreenHeader } from '../components/ScreenHeader';
import { Sheet } from '../components/Sheet';
import { ThemePicker } from '../components/ThemePicker';
import { TurnPicker, turnLabel } from '../components/TurnPicker';
import { colors, fonts, radius, readerThemes, tabular } from '../theme';
import { PopNumber, Rise } from '../motion';
import { useStore } from '../store';
import { hasBookContent, offlineDirHint } from '../books/storage';
import { webSavePlatform } from '../books/download';
import { OfflineScreen } from './OfflineScreen';
import { enterFullscreen, isIOSWeb, isStandalone } from '../webFullscreen';
import { clampLineSpacing, LINE_SPACING_STEP } from '../reader/prefs';
import { useIsDesktop } from '../layout';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { shelfVariantForDate } from '../shelfVariant';
import type { ShelfStyle } from '../types';

const HAIR = StyleSheet.hairlineWidth;

const SHELF_STYLE_OPTIONS: { key: ShelfStyle; label: string }[] = [
  { key: 'auto', label: '自动' },
  { key: 'classic', label: '经典版' },
  { key: 'editorial', label: '新版' },
];

function formatSyncTime(ts: number | null): string {
  if (!ts) return '尚未同步';
  try {
    const d = new Date(ts);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return sameDay ? `今天 ${hh}:${mm}` : `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
  } catch {
    return '已同步';
  }
}

async function countOfflineReady(books: { id: string }[]): Promise<number> {
  let n = 0;
  for (const b of books) {
    if (b.id.startsWith('demo:') || (await hasBookContent(b.id))) n += 1;
  }
  return n;
}

/** 我的：云端同步、阅读偏好、书源状态与关于；不展示桥接地址、热更新等技术调试项 */
export function MeScreen() {
  const {
    prefs,
    setPrefs,
    bridge,
    checkBridge,
    syncStatus,
    lastSyncedAt,
    syncNow,
    shelf,
    folders,
    showToast,
    authUser,
    logout,
    offlineRunning,
  } = useStore();
  const desktop = useIsDesktop();
  const insets = useSafeAreaInsets();
  const [loggingOut, setLoggingOut] = React.useState(false);
  const [offlineReady, setOfflineReady] = React.useState(0);
  /** 离线阅读独立页面：展示每本书的下载进度与存放位置 */
  const [offlineOpen, setOfflineOpen] = React.useState(false);
  const [offlineAutoStart, setOfflineAutoStart] = React.useState(false);
  const [themeSheetOpen, setThemeSheetOpen] = React.useState(false);
  const [turnSheetOpen, setTurnSheetOpen] = React.useState(false);
  const initial = (authUser?.username || '藏').trim().slice(0, 1).toUpperCase();
  const allOffline = shelf.length > 0 && offlineReady >= shelf.length;

  React.useEffect(() => {
    let cancelled = false;
    void countOfflineReady(shelf).then((n) => {
      if (!cancelled) setOfflineReady(n);
    });
    return () => {
      cancelled = true;
    };
  }, [shelf, offlineRunning]);

  const doLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  };
  const inkOn = !!prefs.inkMode || prefs.theme === 'ink';
  const pickerTheme = prefs.theme === 'ink' ? 'paper' : prefs.theme;
  const shelfStyle: ShelfStyle = prefs.shelfStyle || 'auto';
  const todayShelfVariant = shelfVariantForDate();
  const shelfStyleDesc =
    shelfStyle === 'auto'
      ? `按本地日期奇偶轮换，今天自动显示${todayShelfVariant === 'editorial' ? '新版' : '经典版'}；也可手动固定，立即生效。`
      : shelfStyle === 'editorial'
        ? '已手动固定为编辑式新版，切回「自动」恢复按日期轮换。'
        : '已手动固定为经典版，切回「自动」恢复按日期轮换。';

  const changeShelfStyle = (next: ShelfStyle) => {
    if (next === shelfStyle) return;
    setPrefs({ shelfStyle: next });
    const label = SHELF_STYLE_OPTIONS.find((o) => o.key === next)?.label || next;
    showToast(next === 'auto' ? '书架首页：按日期自动切换' : `书架首页已切换为${label}`);
  };

  const stepFont = (d: number) => {
    setPrefs({ fontSize: Math.max(15, Math.min(24, prefs.fontSize + d)) });
  };

  const stepLineSpacing = (d: number) => {
    setPrefs({ lineSpacing: clampLineSpacing(prefs.lineSpacing + d * LINE_SPACING_STEP) });
  };

  const inDesktopApp = typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent || '');
  const inWeb = Platform.OS === 'web';
  const standalone = isStandalone();
  const iosWeb = isIOSWeb();
  // React Native 原生端有 window（= globalThis）但没有 location，必须先判 typeof location
  const secureContext =
    typeof window === 'undefined' || typeof location === 'undefined'
      ? true
      : !!window.isSecureContext ||
        location.protocol === 'https:' ||
        location.hostname === 'localhost' ||
        location.hostname === '127.0.0.1';

  const syncLabel =
    syncStatus === 'syncing'
      ? '正在同步…'
      : syncStatus === 'synced'
        ? '已同步'
        : syncStatus === 'offline'
          ? '离线，稍后自动重试'
          : syncStatus === 'error'
            ? '同步失败'
            : bridge.checking
              ? '正在连接…'
              : bridge.ok
                ? '已连接，等待同步'
                : '未连接书源';

  const sourceLabel = bridge.checking
    ? '连接中…'
    : bridge.ok
      ? bridge.loggedIn === false
        ? '已连接 · 需登录 zlib'
        : `已连接 · zlib ${bridge.version || ''}`
      : bridge.msg || '未连接';

  const doSync = async () => {
    if (syncStatus === 'syncing') return;
    if (!bridge.ok) await checkBridge(true);
    await syncNow(false);
    if (bridge.ok) showToast('同步完成');
  };

  const openOfflinePage = (autoStart: boolean) => {
    if (!shelf.length) {
      showToast('书架还是空的，先导入或找一本书');
      return;
    }
    setOfflineAutoStart(autoStart);
    setOfflineOpen(true);
  };

  const doFullscreen = async () => {
    const r = await enterFullscreen();
    if (!r.ok && r.message) showToast(r.message);
    else if (r.ok) showToast('已进入全屏');
  };

  const accountSection = (
    <>
      <SectionLabel desk={desktop} label="账号" right="已登录" />
      <GlassPanel r={radius.panel} style={[styles.panel, desktop && styles.panelDesk]}>
        <View style={styles.accountRow}>
          <View style={styles.accountAvatar}>
            <Text style={styles.accountAvatarTxt}>{initial}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.accountName} numberOfLines={1} testID="account-username">
              {authUser?.username || '未登录'}
            </Text>
            <Text style={styles.accountSub} numberOfLines={1}>
              书架、进度与正文按账号同步
            </Text>
          </View>
          <Pressable
            testID="logout-button"
            onPress={() => void doLogout()}
            disabled={loggingOut}
            accessibilityRole="button"
            accessibilityLabel="退出登录"
            style={({ pressed }) => [styles.logoutBtn, (pressed || loggingOut) && { opacity: 0.7 }]}
          >
            <Text style={styles.logoutTxt}>{loggingOut ? '退出中' : '退出登录'}</Text>
          </Pressable>
        </View>
      </GlassPanel>
    </>
  );

  const syncSection = (
    <>
      <SectionLabel desk={desktop} label="云端同步" right={syncStatus === 'synced' ? '已开启' : ''} />
      <GlassPanel r={radius.panel} style={[styles.panel, desktop && styles.panelDesk]}>
        <View style={styles.syncHero}>
          <View style={styles.syncHeroIcon}>
            <Icon name="sync" size={20} color={colors.tint} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.syncHeroTitle}>{syncLabel}</Text>
            <Text style={styles.syncHeroSub} numberOfLines={1}>
              {lastSyncedAt ? `上次同步：${formatSyncTime(lastSyncedAt)}` : '书架、文件夹与进度会自动同步'}
            </Text>
          </View>
          <Pressable
            onPress={doSync}
            disabled={syncStatus === 'syncing'}
            style={({ pressed }) => [styles.syncBtn, (pressed || syncStatus === 'syncing') && { opacity: 0.75 }]}
            accessibilityRole="button"
            accessibilityLabel="立即同步"
          >
            <Text style={styles.syncBtnTxt}>{syncStatus === 'syncing' ? '同步中' : '立即同步'}</Text>
          </Pressable>
        </View>
        <View style={styles.syncStatsRow}>
          <View style={styles.syncStat}>
            <Text style={styles.syncStatNum}>{shelf.length}</Text>
            <Text style={styles.syncStatLab}>书架书籍</Text>
          </View>
          <View style={styles.syncStatDivider} />
          <View style={styles.syncStat}>
            <Text style={styles.syncStatNum}>{folders.length}</Text>
            <Text style={styles.syncStatLab}>文件夹</Text>
          </View>
          <View style={styles.syncStatDivider} />
          <View style={styles.syncStat}>
            <Text style={styles.syncStatNum}>
              {shelf.filter((b) => (b.progress ?? 0) > 0).length}
            </Text>
            <Text style={styles.syncStatLab}>在读/读完</Text>
          </View>
        </View>
        <Row
          icon="plug"
          title={bridge.checking ? '正在测试书源…' : '书源状态'}
          value={sourceLabel}
          onPress={() => checkBridge(false)}
          last
        />
      </GlassPanel>
    </>
  );

  const offlineSection = (
    <>
      <SectionLabel
        desk={desktop}
        label="离线阅读"
        right={offlineRunning ? '下载中' : shelf.length > 0 && offlineReady >= shelf.length ? '已全部缓存' : ''}
      />
      <GlassPanel r={radius.panel} style={[styles.panel, desktop && styles.panelDesk]}>
        <View style={styles.syncHero}>
          <View style={styles.syncHeroIcon}>
            <Icon name="download" size={20} color={colors.tint} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.syncHeroTitle} testID="offline-status">
              {offlineRunning ? '正在下载到本机…' : `${offlineReady} / ${shelf.length} 本已在本机`}
            </Text>
            <Text style={styles.syncHeroSub} numberOfLines={2}>
              {inWeb ? '缓存在当前浏览器，断网也能读' : '保存在本机，断网也能读'}
            </Text>
          </View>
          <Pressable
            testID="offline-download-button"
            onPress={() => openOfflinePage(!allOffline)}
            disabled={!shelf.length}
            accessibilityRole="button"
            accessibilityLabel={
              offlineRunning
                ? '查看离线下载进度'
                : allOffline
                  ? '查看本机离线文件'
                  : '打开离线下载页面'
            }
            style={({ pressed }) => [
              styles.syncBtn,
              (pressed || !shelf.length) && { opacity: 0.72 },
            ]}
          >
            <Text style={styles.syncBtnTxt} numberOfLines={1}>
              {offlineRunning ? '查看进度' : allOffline ? '查看文件' : '下载到本机'}
            </Text>
          </Pressable>
        </View>
        {inWeb && secureContext ? (
          <View style={styles.offlineLoc} testID="offline-cache-location">
            <View style={styles.offlineLocHead}>
              <Icon name="folder" size={14} color={colors.ink2} />
              <Text style={styles.offlineLocLabel}>缓存位置</Text>
            </View>
            <Text style={styles.offlineLocPath} selectable testID="offline-cache-path">
              {offlineDirHint()}
            </Text>
            <Text style={styles.offlineLocHint}>
              {webSavePlatform() === 'desktop'
                ? '保存在当前浏览器的本地数据库（IndexedDB），不会写入电脑「下载」文件夹。要保存成电脑上的文件，请点书架上每本书封面右上角的下载按钮。'
                : '保存在当前浏览器（IndexedDB），不会写入手机文件夹。要保存成手机里的文件，请点书架上每本书封面右上角的下载按钮。'}
            </Text>
          </View>
        ) : null}
        {inWeb && !secureContext ? (
          <Text style={styles.inkHint}>
            当前是 HTTP 访问，浏览器不允许缓存离线页面；请改用 HTTPS 地址打开（iPhone Safari 需 HTTPS 才能离线启动）。
          </Text>
        ) : (
          <Text style={styles.inkHint}>
            {inWeb
              ? iosWeb
                ? '离线语音在阅读器「听书」面板下载；iPhone 建议「分享 → 添加到主屏幕」，离线更稳定。'
                : '离线语音在阅读器「听书」面板单独下载。'
              : '导入的书已自动存在本机；从云端同步来的书可在这里把正文缓存到本机。'}
          </Text>
        )}
      </GlassPanel>
    </>
  );

  const showFullscreen = inWeb && !standalone;
  const displaySection = (
    <>
      <SectionLabel desk={desktop} label="显示模式" right={inkOn ? '已开启' : ''} />
      <GlassPanel r={radius.panel} style={[styles.panel, desktop && styles.panelDesk]}>
        <Row icon="pages" title="全局墨水屏" last={!showFullscreen}>
          <Pressable
            onPress={() => {
              const next = !inkOn;
              setPrefs({ inkMode: next, theme: pickerTheme });
              showToast(next ? '已开启全局墨水屏' : '已关闭全局墨水屏');
            }}
            accessibilityRole="switch"
            accessibilityState={{ checked: inkOn }}
            accessibilityLabel="全局墨水屏"
            style={[styles.switchTrack, inkOn && styles.switchTrackOn]}
          >
            <View style={[styles.switchThumb, inkOn && styles.switchThumbOn]} />
          </Pressable>
        </Row>
        {showFullscreen ? (
          <Row
            icon="fullscreen"
            title={iosWeb ? '添加到主屏幕全屏' : '浏览器全屏'}
            value={iosWeb ? 'iPhone 见下方说明' : '隐藏地址栏'}
            onPress={doFullscreen}
            last
          />
        ) : null}
        <Text style={styles.inkHint}>
          {showFullscreen
            ? '颗粒纸面 + 灰阶墨色；浏览器全屏可隐藏地址栏'
            : '颗粒纸面 + 灰阶墨色，整本应用（含弹窗）切到电纸书质感'}
        </Text>
      </GlassPanel>
      {showFullscreen && iosWeb ? (
        <View style={[styles.hint, desktop && styles.hintDesk]}>
          <Text style={styles.hintText}>
            在 Safari 点底部「分享 → 添加到主屏幕」，之后从桌面图标打开，就能全屏阅读并隐藏浏览器地址栏与输入栏。
          </Text>
        </View>
      ) : null}
    </>
  );

  const prefsSection = (
    <>
      <SectionLabel desk={desktop} label="阅读偏好" />
      <GlassPanel r={radius.panel} style={[styles.panel, desktop && styles.panelDesk]}>
        <Row icon="type" title="字号">
          <View style={styles.stepper}>
            <Pressable style={styles.stepBtn} onPress={() => stepFont(-1)} accessibilityRole="button" accessibilityLabel="减小字号">
              <Icon name="minus" size={16} color={colors.ink} />
            </Pressable>
            <PopNumber value={prefs.fontSize} style={styles.stepVal} />
            <Pressable style={styles.stepBtn} onPress={() => stepFont(1)} accessibilityRole="button" accessibilityLabel="增大字号">
              <Icon name="plus" size={16} color={colors.ink} />
            </Pressable>
          </View>
        </Row>
        <Row icon="toc" title="行间距">
          <View style={styles.stepper}>
            <Pressable style={styles.stepBtn} onPress={() => stepLineSpacing(-1)} accessibilityRole="button" accessibilityLabel="减小行间距">
              <Icon name="minus" size={16} color={colors.ink} />
            </Pressable>
            <PopNumber value={prefs.lineSpacing} style={styles.stepVal}>
              {prefs.lineSpacing.toFixed(1)}
            </PopNumber>
            <Pressable style={styles.stepBtn} onPress={() => stepLineSpacing(1)} accessibilityRole="button" accessibilityLabel="增大行间距">
              <Icon name="plus" size={16} color={colors.ink} />
            </Pressable>
          </View>
        </Row>
        <Row
          icon="moon"
          title="阅读主题"
          value={inkOn ? '墨水屏（全局）' : readerThemes[pickerTheme].label}
          onPress={() => setThemeSheetOpen(true)}
        />
        <Row
          icon="turn"
          title="翻页方式"
          value={turnLabel(prefs.turn)}
          onPress={() => setTurnSheetOpen(true)}
          last
        />
      </GlassPanel>
    </>
  );

  const shelfSection = (
    <>
      <SectionLabel desk={desktop} label="书架首页" right={shelfStyle === 'auto' ? '按日期自动' : '已手动固定'} />
      <GlassPanel r={radius.panel} style={[styles.panel, desktop && styles.panelDesk]}>
        <View style={styles.shelfStyleHead}>
          <View style={styles.iconCol}>
            <Icon name="shelf" size={18} color={colors.ink2} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.rowTitle}>首页样式</Text>
            <Text style={styles.shelfStyleSub}>{shelfStyleDesc}</Text>
          </View>
        </View>
        <View style={styles.shelfSeg} testID="shelf-style-segment">
          {SHELF_STYLE_OPTIONS.map((opt) => {
            const on = shelfStyle === opt.key;
            return (
              <Pressable
                key={opt.key}
                testID={`shelf-style-${opt.key}`}
                onPress={() => changeShelfStyle(opt.key)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={`书架首页样式：${opt.label}`}
                style={({ pressed }) => [
                  styles.shelfSegBtn,
                  on && styles.shelfSegBtnOn,
                  pressed && !on && { opacity: 0.65 },
                ]}
              >
                <Text style={[styles.shelfSegTxt, on && styles.shelfSegTxtOn]}>{opt.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </GlassPanel>
    </>
  );

  const aboutSection = (
    <>
      <SectionLabel desk={desktop} label="关于" />
      <GlassPanel r={radius.panel} style={[styles.panel, desktop && styles.panelDesk]}>
        <Row icon="pages" title="版本" value="0.9.31" />
        <Row icon="sync" title="同步" value={bridge.ok ? '云端自动同步' : '连接后自动同步'} />
        <Row icon="plug" title="书源" value="zlib 内置" last />
      </GlassPanel>
      <Text style={[styles.tailHint, desktop && styles.tailHintDesk]}>
        同一账号在任意设备打开同一网址，书架、进度与正文会自动同步。
      </Text>
    </>
  );

  return (
    <View style={{ flex: 1 }}>
      <Atmosphere mode="quiet" />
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
          <Rise style={styles.deskHead} distance={6} duration={360}>
            <View>
              <Text style={styles.deskTitle} accessibilityRole="header">
                我的
              </Text>
              <Text style={styles.deskSub}>阅读偏好 · 离线 · 同步</Text>
            </View>
          </Rise>
        ) : (
          <Rise distance={6} duration={360}>
            <ScreenHeader title="我的" sub="阅读偏好 · 离线 · 同步" />
          </Rise>
        )}

        {desktop ? (
          <View style={styles.cols}>
            <View style={styles.col}>
              <Rise delay={40}>{accountSection}</Rise>
              <Rise delay={60}>{prefsSection}</Rise>
              <Rise delay={70}>{shelfSection}</Rise>
              <Rise delay={90}>{displaySection}</Rise>
              <Rise delay={140}>{aboutSection}</Rise>
            </View>
            <View style={styles.col}>
              <Rise delay={100}>{offlineSection}</Rise>
              <Rise delay={120}>{syncSection}</Rise>
            </View>
          </View>
        ) : (
          <>
            <Rise delay={40}>{accountSection}</Rise>
            <Rise delay={60}>{prefsSection}</Rise>
            <Rise delay={70}>{shelfSection}</Rise>
            <Rise delay={90}>{offlineSection}</Rise>
            <Rise delay={110}>{displaySection}</Rise>
            <Rise delay={130}>{syncSection}</Rise>
            <Rise delay={170}>{aboutSection}</Rise>
          </>
        )}
      </ScrollView>

      {/* 离线阅读独立页面：逐本下载进度 + 所在位置 */}
      <OfflineScreen
        visible={offlineOpen}
        books={shelf}
        autoStart={offlineAutoStart}
        onClose={() => setOfflineOpen(false)}
      />

      {/* 阅读主题：常用设置收进底部弹层，我的页保持紧凑 */}
      <Sheet visible={themeSheetOpen} onClose={() => setThemeSheetOpen(false)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>阅读主题</Text>
          <Text style={styles.sheetSub}>
            {inkOn ? '当前已开启全局墨水屏，选择纸面主题会退出墨水屏' : '选一个纸面，立即应用到整本书'}
          </Text>
        </View>
        <View style={styles.sheetBody}>
          <ThemePicker
            value={inkOn ? undefined : pickerTheme}
            onChange={(k) => {
              setPrefs({ theme: k, inkMode: false });
              setThemeSheetOpen(false);
              showToast(`阅读主题：${readerThemes[k].label}`);
            }}
          />
        </View>
      </Sheet>

      {/* 翻页方式 */}
      <Sheet visible={turnSheetOpen} onClose={() => setTurnSheetOpen(false)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>翻页方式</Text>
          <Text style={styles.sheetSub}>左右翻页支持仿真、滑动、覆盖等效果，也可像网页一样上下连续滚动</Text>
        </View>
        <View style={styles.sheetBody}>
          <TurnPicker
            value={prefs.turn}
            onChange={(k) => {
              setPrefs({ turn: k });
              setTurnSheetOpen(false);
              showToast(`翻页方式：${turnLabel(k)}`);
            }}
          />
        </View>
      </Sheet>
    </View>
  );
}

function SectionLabel({ label, right, desk }: { label: string; right?: string; desk?: boolean }) {
  return (
    <View style={[styles.secLabel, desk && styles.secLabelDesk]}>
      <Text style={styles.secText}>{label}</Text>
      {right ? <Text style={styles.secRight}>{right}</Text> : null}
    </View>
  );
}

function Row({
  icon,
  title,
  value,
  onPress,
  last,
  children,
}: {
  icon?: IconName;
  title: string;
  value?: string;
  onPress?: () => void;
  last?: boolean;
  children?: React.ReactNode;
}) {
  const inner = (
    <>
      {icon ? (
        <View style={styles.iconCol}>
          <Icon name={icon} size={18} color={colors.ink2} />
        </View>
      ) : null}
      <Text style={styles.rowTitle} numberOfLines={1}>
        {title}
      </Text>
      {children ? (
        <View style={styles.rowRight}>{children}</View>
      ) : value !== undefined ? (
        <Text style={styles.rowValue} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {onPress ? <Icon name="chevron" size={14} color={colors.ink3} strokeWidth={2} /> : null}
      {!last ? <View style={styles.sep} /> : null}
    </>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={title}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: 'rgba(17,17,19,0.04)' }]}
      >
        {inner}
      </Pressable>
    );
  }
  return <View style={styles.row}>{inner}</View>;
}

const styles = StyleSheet.create({
  content: { paddingBottom: 140 },
  contentDesk: {
    width: '100%',
    maxWidth: 1120,
    alignSelf: 'center',
    paddingHorizontal: 40,
    paddingTop: 28,
    paddingBottom: 64,
  },
  deskHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  deskTitle: {
    fontFamily: fonts.sans,
    fontSize: 32,
    lineHeight: 39,
    fontWeight: '600',
    letterSpacing: -0.4,
    color: colors.ink,
  },
  deskSub: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 20, color: colors.ink2, marginTop: 4 },
  deskTools: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cols: { flexDirection: 'row', alignItems: 'flex-start', gap: 28, marginTop: 4 },
  col: { flex: 1, minWidth: 0 },
  secLabelDesk: { paddingHorizontal: 4, marginTop: 26 },
  panelDesk: { marginHorizontal: 0 },
  hintDesk: { paddingHorizontal: 8 },
  secLabel: {
    paddingHorizontal: 20,
    marginTop: 24,
    marginBottom: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  secText: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, fontWeight: '600', color: colors.ink2 },
  secRight: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.tint, fontWeight: '600' },
  panel: { marginHorizontal: 16 },
  shelfStyleHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
  },
  shelfStyleSub: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.ink2,
    marginTop: 2,
  },
  shelfSeg: {
    flexDirection: 'row',
    gap: 4,
    marginHorizontal: 16,
    marginTop: 2,
    marginBottom: 14,
    padding: 4,
    borderRadius: radius.control,
    backgroundColor: colors.well,
    borderWidth: 0.75,
    borderColor: colors.hairline,
  },
  shelfSegBtn: {
    flex: 1,
    height: 36,
    borderRadius: radius.ribbon,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shelfSegBtnOn: { backgroundColor: colors.ink },
  shelfSegTxt: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '500',
    color: colors.ink2,
  },
  shelfSegTxtOn: { color: colors.cream, fontWeight: '600' },
  offlineLoc: {
    marginHorizontal: 16,
    marginTop: 2,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radius.tile,
    borderWidth: 0.75,
    borderColor: colors.hairline,
    backgroundColor: colors.canvas,
    gap: 4,
  },
  offlineLocHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  offlineLocLabel: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.ink2 },
  offlineLocPath: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 19, fontWeight: '500', color: colors.ink },
  offlineLocHint: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 18, color: colors.ink2 },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  accountAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  accountAvatarTxt: {
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '700',
    color: colors.cream,
  },
  accountName: {
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    color: colors.ink,
  },
  accountSub: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 17,
    color: colors.ink2,
    marginTop: 2,
  },
  logoutBtn: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: radius.control,
    borderWidth: 0.75,
    borderColor: colors.hairline,
    backgroundColor: colors.glass,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  logoutTxt: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.ink2,
  },
  syncHero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 12,
  },
  syncHeroIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncHeroTitle: { fontFamily: fonts.sans, fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.ink },
  syncHeroSub: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 17, color: colors.ink2, marginTop: 2 },
  syncBtn: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radius.control,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  syncBtnTxt: { fontFamily: fonts.sans, fontSize: 13, fontWeight: '600', color: colors.cream, ...tabular },
  syncStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 2,
    marginBottom: 2,
    paddingVertical: 11,
    borderTopWidth: HAIR,
    borderBottomWidth: HAIR,
    borderColor: colors.hairline,
  },
  syncStat: { flex: 1, alignItems: 'center', gap: 1 },
  syncStatNum: { fontFamily: fonts.sans, fontSize: 18, lineHeight: 23, fontWeight: '700', color: colors.ink, ...tabular },
  syncStatLab: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 16, color: colors.ink2 },
  syncStatDivider: { width: HAIR, height: 24, backgroundColor: colors.hairline },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 54,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  iconCol: { width: 26, alignItems: 'flex-start' },
  rowTitle: { fontFamily: fonts.sans, fontSize: 16.5, lineHeight: 23, fontWeight: '500', color: colors.ink },
  rowValue: {
    flex: 1,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 21,
    color: colors.ink2,
    ...tabular,
  },
  rowRight: { flex: 1, alignItems: 'flex-end' },
  sep: {
    position: 'absolute',
    left: 54,
    right: 0,
    bottom: 0,
    height: HAIR,
    backgroundColor: colors.hairline,
  },
  switchTrack: {
    width: 48,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.well,
    borderWidth: 0.75,
    borderColor: colors.hairline,
    padding: 2,
    justifyContent: 'center',
  },
  switchTrackOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  switchThumb: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.glass,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
  },
  switchThumbOn: { alignSelf: 'flex-end', backgroundColor: colors.cream },
  inkHint: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.ink2,
    paddingHorizontal: 16,
    paddingBottom: 12,
    marginTop: -2,
  },
  sheetHead: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 },
  sheetTitle: { fontFamily: fonts.sans, fontSize: 21, lineHeight: 27, fontWeight: '700', color: colors.ink },
  sheetSub: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2, marginTop: 4 },
  sheetBody: { paddingHorizontal: 20, paddingBottom: 8 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.well,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepVal: { width: 40, textAlign: 'center', fontFamily: fonts.sans, fontSize: 17, lineHeight: 23, color: colors.ink, ...tabular },
  hint: { paddingHorizontal: 24, marginTop: 10, gap: 8 },
  hintText: { fontFamily: fonts.sans, fontSize: 13.5, lineHeight: 20, color: colors.ink2 },
  tailHint: {
    paddingHorizontal: 24,
    marginTop: 16,
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.ink2,
  },
  tailHintDesk: { paddingHorizontal: 8 },
});