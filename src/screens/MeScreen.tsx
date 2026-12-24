import React from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { ThemePicker } from '../components/ThemePicker';
import { TurnPicker, turnLabel } from '../components/TurnPicker';
import { fonts, readerThemes, nightReaderThemes, tabular } from '../theme';
import type { EditorialPalette } from '../editorialTheme';
import { useDisplayMode, useEditorial, usePalette } from '../display';
import { PopNumber, Rise } from '../motion';
import { useStore } from '../store';
import { hasBookContent } from '../books/storage';
import { OfflineScreen } from './OfflineScreen';
import { enterFullscreen, isIOSWeb, isStandalone } from '../webFullscreen';
import { clampLineSpacing, LINE_SPACING_STEP } from '../reader/prefs';
import { useIsDesktop, DESK_MAX_W, DESK_PAD_X } from '../layout';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { shelfVariantForDate, useShelfVariant } from '../shelfVariant';
import type { DisplayMode, ShelfStyle } from '../types';

const APP_VERSION = '0.9.33';

const SHELF_STYLE_OPTIONS: { key: ShelfStyle; label: string }[] = [
  { key: 'editorial', label: '纸质书' },
  { key: 'classic', label: '水滴胶囊' },
];

/** 显示模式三档小样：日间 / 深夜 / 墨水屏（小样固定用各自的纸墨色，不随当前模式变化） */
const DISPLAY_MODE_OPTIONS: {
  key: DisplayMode;
  label: string;
  sub: string;
  paper: string;
  border: string;
  aa: string;
  l1: string;
  l2: string;
  l3: string;
}[] = [
  { key: 'day', label: '日间', sub: '暖白纸面', paper: '#EFECE2', border: '#D4CEBD', aa: '#1B1A17', l1: '#1B1A17', l2: '#5F5A4F', l3: '#B23522' },
  { key: 'night', label: '深夜', sub: '夜读暖墨', paper: '#1E1A15', border: '#4A4133', aa: '#D6CCB9', l1: '#D6CCB9', l2: '#A99E8B', l3: '#D26A50' },
  { key: 'ink', label: '墨水屏', sub: '灰阶电纸', paper: '#E9E9E9', border: '#C9C9C9', aa: '#111111', l1: '#111111', l2: '#5B5B5B', l3: '#2B2B2B' },
];

/**
 * 主题化样式：随皮肤与显示模式切换重建。
 * - 纸质书皮肤：编辑式纸面色板（朱印章 / 细线直角 / 衬线刊头）
 * - 水滴胶囊皮肤：经典色板（画布 #F4F2ED / 玻璃面板 #FCFBF7 / 琥珀强调 / 圆角），
 *   让「我的」页与书架、听书保持同一套皮肤；深夜由经典暖夜色板接管。
 */
function useThemed() {
  const ed = useEditorial();
  const base = usePalette();
  const mode = useDisplayMode();
  const variant = useShelfVariant();
  const classic = variant === 'classic';
  const ED = React.useMemo<EditorialPalette>(() => {
    if (!classic) return ed;
    return {
      paper: base.canvas,
      paperHi: base.glass,
      paper2: base.well,
      paperSel: base.glassClear,
      ink: base.ink,
      ink2: base.ink2,
      ink3: base.ink3,
      hair: base.hairline,
      hairStrong: base.hairline,
      seal: base.tint,
      sealDeep: base.tint,
      sealMark: base.tint,
      sealSoft: base.amberWash,
      onSeal: base.cream,
      onInk: base.cream,
      rule: base.hairline,
      press: base.rim,
      shadow: mode === 'night' ? 'rgba(0,0,0,0.5)' : 'rgba(26,25,22,0.16)',
    };
  }, [classic, ed, base, mode]);
  const styles = React.useMemo(() => makeStyles(ED, classic), [ED, classic]);
  return { ED, styles, classic };
}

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

/**
 * 我的 · 编辑式纸面（与新版书架同一套纸墨语言）
 * 首屏只留最常用的两件事：阅读样式（字号/行距/主题/翻页，带纸面小样）与全局墨水屏；
 * 同步、离线、书源与关于收进下方扁平「更多设置」，点进去仍是完整功能。
 */
export function MeScreen() {
  const { ED, styles } = useThemed();
  const displayMode = useDisplayMode();
  const {
    prefs,
    setPrefs,
    bridge,
    checkBridge,
    syncStatus,
    lastSyncedAt,
    syncNow,
    shelf,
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
  const [shelfStyleOpen, setShelfStyleOpen] = React.useState(false);
  const [aboutOpen, setAboutOpen] = React.useState(false);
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
  const inkOn = displayMode === 'ink' || !!prefs.inkMode || prefs.theme === 'ink';
  const nightOn = displayMode === 'night';
  const pickerTheme = prefs.theme === 'ink' || prefs.theme === 'night' ? 'paper' : prefs.theme;
  const previewTheme = nightOn
    ? nightReaderThemes[pickerTheme]
    : inkOn
      ? { ...readerThemes[pickerTheme], bodyFont: readerThemes.ink.bodyFont }
      : readerThemes[pickerTheme];
  const previewFont = Math.max(11.5, Math.min(15.5, prefs.fontSize - 3.5));
  const previewLine = Math.round(previewFont * prefs.lineSpacing);
  const shelfStyle: ShelfStyle = prefs.shelfStyle || 'auto';
  const todayShelfVariant = shelfVariantForDate();
  const variantSkin = (v: 'editorial' | 'classic') => (v === 'editorial' ? '纸质书' : '水滴胶囊');
  const todaySkin = variantSkin(todayShelfVariant);
  const activeSkin = shelfStyle === 'auto' ? todayShelfVariant : shelfStyle;
  const shelfStyleLabel = variantSkin(activeSkin);

  const changeShelfStyle = (next: ShelfStyle) => {
    if (next === shelfStyle) return;
    setPrefs({ shelfStyle: next });
    const skin = next === 'auto' ? todaySkin : variantSkin(next);
    showToast(next === 'auto' ? `皮肤：按日期轮换（今天${skin}）` : `已切换皮肤：${skin}`);
  };

  const stepFont = (d: number) => {
    setPrefs({ fontSize: Math.max(15, Math.min(24, prefs.fontSize + d)) });
  };

  const stepLineSpacing = (d: number) => {
    setPrefs({ lineSpacing: clampLineSpacing(prefs.lineSpacing + d * LINE_SPACING_STEP) });
  };

  const inWeb = Platform.OS === 'web';
  const standalone = isStandalone();
  const iosWeb = isIOSWeb();
  const showFullscreen = inWeb && !standalone;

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

  const syncValue =
    syncStatus === 'synced' && lastSyncedAt
      ? `${syncLabel} · ${formatSyncTime(lastSyncedAt)}`
      : syncLabel;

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

  const changeDisplayMode = (next: DisplayMode) => {
    if (next === displayMode) return;
    setPrefs({ displayMode: next, inkMode: next === 'ink' });
    showToast(
      next === 'day'
        ? '已切换：日间模式'
        : next === 'night'
          ? '已切换：深夜模式 · 暖夜纸面'
          : '已切换：全局墨水屏',
    );
  };

  /* ── 刊头：印章 + 衬线标题 + 账号 ── */
  const header = (
    <>
      <View style={styles.topRow}>
        <View style={styles.topBrand}>
          <View style={styles.seal}>
            <Text allowFontScaling={false} style={styles.sealTxt}>
              藏
            </Text>
          </View>
          <Text style={[styles.topTitle, desktop && { fontSize: 28, lineHeight: 34, fontWeight: '600' }]} accessibilityRole="header">
            我的
          </Text>
        </View>
        <View style={styles.accountChip}>
          <View style={styles.avatar}>
            <Text allowFontScaling={false} style={styles.avatarTxt}>
              {initial}
            </Text>
          </View>
          <Text style={styles.accountName} numberOfLines={1} testID="account-username">
            {authUser?.username || '未登录'}
          </Text>
        </View>
      </View>
      <View style={styles.topRule} />
    </>
  );

  /* ── 主卡：阅读样式（纸面小样 + 字号/行距 + 主题/翻页） ── */
  const readingCard = (
    <View style={styles.readCard}>
      <View style={styles.readHead}>
        <Text style={styles.readTitle}>阅读样式</Text>
        <Text style={styles.readNote}>点按即生效</Text>
      </View>
      <View style={styles.readBody}>
        <View
          style={[
            styles.preview,
            { backgroundColor: previewTheme.bg, borderColor: previewTheme.line },
          ]}
        >
          <Text style={[styles.previewKicker, { color: previewTheme.ink2 }]}>卷二 · 灯下</Text>
          <Text
            style={[
              styles.previewText,
              {
                color: previewTheme.ink,
                fontFamily: previewTheme.bodyFont || fonts.serif,
                fontSize: previewFont,
                lineHeight: previewLine,
              },
            ]}
            numberOfLines={4}
          >
            夜读至此，窗外风声渐歇。翻过这一页，故事仍在继续。
          </Text>
          <View style={styles.previewFoot}>
            <View style={[styles.previewRule, { backgroundColor: previewTheme.line }]} />
            <View style={styles.previewMeta}>
              <Text style={[styles.previewMetaTxt, { color: previewTheme.ink2 }]}>
                {nightOn || inkOn
                  ? `${inkOn ? '墨水屏' : '深夜'} · ${readerThemes[pickerTheme].label}`
                  : readerThemes[pickerTheme].label}
              </Text>
              <Text style={[styles.previewMetaTxt, { color: previewTheme.ink2 }]}>
                {prefs.fontSize} 号
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.controls}>
          <View style={styles.ctrlRow}>
            <Text style={styles.ctrlLabel}>字号</Text>
            <View style={styles.stepper}>
              <Pressable
                style={({ pressed }) => [styles.stepBtn, pressed && styles.pressedSoft]}
                onPress={() => stepFont(-1)}
                accessibilityRole="button"
                accessibilityLabel="减小字号"
              >
                <Icon name="minus" size={14} color={ED.ink} />
              </Pressable>
              <PopNumber value={prefs.fontSize} style={styles.stepVal} />
              <Pressable
                style={({ pressed }) => [styles.stepBtn, pressed && styles.pressedSoft]}
                onPress={() => stepFont(1)}
                accessibilityRole="button"
                accessibilityLabel="增大字号"
              >
                <Icon name="plus" size={14} color={ED.ink} />
              </Pressable>
            </View>
          </View>

          <View style={styles.ctrlRow}>
            <Text style={styles.ctrlLabel}>行间距</Text>
            <View style={styles.stepper}>
              <Pressable
                style={({ pressed }) => [styles.stepBtn, pressed && styles.pressedSoft]}
                onPress={() => stepLineSpacing(-1)}
                accessibilityRole="button"
                accessibilityLabel="减小行间距"
              >
                <Icon name="minus" size={14} color={ED.ink} />
              </Pressable>
              <PopNumber value={prefs.lineSpacing} style={styles.stepVal}>
                {prefs.lineSpacing.toFixed(1)}
              </PopNumber>
              <Pressable
                style={({ pressed }) => [styles.stepBtn, pressed && styles.pressedSoft]}
                onPress={() => stepLineSpacing(1)}
                accessibilityRole="button"
                accessibilityLabel="增大行间距"
              >
                <Icon name="plus" size={14} color={ED.ink} />
              </Pressable>
            </View>
          </View>

          <Pressable
            style={({ pressed }) => [styles.entryRow, pressed && styles.pressedSoft]}
            onPress={() => setThemeSheetOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="阅读主题"
          >
            <Icon name="moon" size={14} color={ED.ink2} />
            <Text style={styles.entryTitle} numberOfLines={1}>
              阅读主题
            </Text>
            <Text style={styles.entryValue} numberOfLines={1}>
              {inkOn ? '墨水屏（全局）' : nightOn ? '深夜（全局）' : readerThemes[pickerTheme].label}
            </Text>
            <Icon name="chevron" size={12} color={ED.ink3} strokeWidth={2} />
          </Pressable>

          <Pressable
            style={({ pressed }) => [styles.entryRow, styles.entryLast, pressed && styles.pressedSoft]}
            onPress={() => setTurnSheetOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="翻页方式"
          >
            <Icon name="turn" size={14} color={ED.ink2} />
            <Text style={styles.entryTitle} numberOfLines={1}>
              翻页方式
            </Text>
            <Text style={styles.entryValue} numberOfLines={1}>
              {turnLabel(prefs.turn)}
            </Text>
            <Icon name="chevron" size={12} color={ED.ink3} strokeWidth={2} />
          </Pressable>
        </View>
      </View>
    </View>
  );

  /* ── 第二重点：显示模式三档（日间 / 深夜 / 墨水屏）+ 皮肤入口 ── */
  const inkCard = (
    <View style={styles.inkCard}>
      <View style={styles.modeHead}>
        <Text style={styles.readTitle}>显示模式</Text>
        <Text style={styles.readNote}>全局生效</Text>
      </View>
      <View style={styles.modeTiles} testID="display-mode-tiles">
        {DISPLAY_MODE_OPTIONS.map((opt) => {
          const on = displayMode === opt.key;
          return (
            <Pressable
              key={opt.key}
              testID={`display-mode-${opt.key}`}
              onPress={() => changeDisplayMode(opt.key)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              accessibilityLabel={`${opt.label}模式，${opt.sub}`}
              style={({ pressed }) => [
                styles.modeTile,
                on && styles.modeTileOn,
                pressed && styles.pressedSoft,
              ]}
            >
              <View style={[styles.tp, { backgroundColor: opt.paper, borderColor: opt.border }]}>
                <Text style={[styles.tpAa, { color: opt.aa }]}>Aa</Text>
                <View style={styles.tpLines}>
                  <View style={[styles.tpLine, { width: '100%', backgroundColor: opt.l1, opacity: 0.78 }]} />
                  <View style={[styles.tpLine, { width: '64%', backgroundColor: opt.l2, opacity: 0.64 }]} />
                  <View style={[styles.tpLine, { width: '34%', backgroundColor: opt.l3 }]} />
                </View>
              </View>
              <View style={styles.tileNameRow}>
                <Text style={styles.tileName} numberOfLines={1}>
                  {opt.label}
                </Text>
                {on ? (
                  <View style={styles.tileOk}>
                    <Icon name="check" size={9} color={ED.onSeal} strokeWidth={2.6} />
                  </View>
                ) : null}
              </View>
              <Text style={styles.tileSub} numberOfLines={1}>
                {opt.sub}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Pressable
        style={({ pressed }) => [styles.inkExtra, pressed && styles.pressedSoft]}
        onPress={() => setShelfStyleOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`皮肤：${shelfStyleLabel}`}
      >
        <Icon name="shelf" size={15} color={ED.ink2} />
        <Text style={styles.inkExtraTitle}>皮肤</Text>
        <Text style={styles.inkExtraVal} numberOfLines={1} testID="shelf-style-current">
          {shelfStyleLabel}
        </Text>
        <Icon name="chevron" size={12} color={ED.ink3} strokeWidth={2} />
      </Pressable>
    </View>
  );

  /* ── 更多设置：扁平细线清单（同步、离线、全屏、书源、关于） ── */
  const moreSection = (
    <View>
      <View style={[styles.secHead, desktop && styles.secHeadDesk]}>
        <Text style={styles.secTitle}>更多设置</Text>
      </View>
      <View style={styles.flatList}>
        <FlatRow
          title="云端同步"
          value={syncValue}
          linkLabel={syncStatus === 'syncing' ? '同步中' : '立即同步'}
          onPressLink={doSync}
          linkDisabled={syncStatus === 'syncing'}
          linkTestID="sync-now-button"
        />
        <FlatRow
          title="离线阅读"
          value={offlineRunning ? '正在下载到本机…' : `${offlineReady} / ${shelf.length} 本已缓存`}
          valueTestID="offline-status"
          linkLabel={offlineRunning ? '查看进度' : allOffline ? '管理' : '去下载'}
          onPressLink={() => openOfflinePage(!allOffline)}
          linkDisabled={!shelf.length}
          linkTestID="offline-download-button"
        />
        {showFullscreen ? (
          <FlatRow
            title={iosWeb ? '添加到主屏幕全屏' : '浏览器全屏'}
            value={iosWeb ? 'Safari 分享' : '隐藏地址栏'}
            onPress={doFullscreen}
            testID="me-fullscreen-row"
          />
        ) : null}
        <FlatRow
          title="书源状态"
          value={bridge.checking ? '正在测试书源…' : sourceLabel}
          onPress={() => checkBridge(false)}
        />
        <FlatRow title="关于藏卷" value={`v${APP_VERSION}`} onPress={() => setAboutOpen(true)} last />
      </View>
    </View>
  );

  return (
    <View style={styles.root}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.content,
          desktop && styles.contentDesk,
          {
            paddingTop: desktop ? 28 : insets.top + 10,
            paddingBottom: (desktop ? 64 : 140) + Math.max(insets.bottom, 0),
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <Rise distance={6} duration={360}>{header}</Rise>

        {desktop ? (
          <View style={styles.cols}>
            <View style={styles.colLeft}>
              <Rise delay={40}>{readingCard}</Rise>
              <Rise delay={80}>{inkCard}</Rise>
            </View>
            <View style={styles.colRight}>
              <Rise delay={100}>{moreSection}</Rise>
            </View>
          </View>
        ) : (
          <>
            <Rise delay={40}>{readingCard}</Rise>
            <Rise delay={80}>{inkCard}</Rise>
            <Rise delay={110}>{moreSection}</Rise>
          </>
        )}

        <Rise delay={160}>
          <View style={styles.footRow}>
            <Text style={styles.footTag}>藏卷 · 纸上有书</Text>
            <Pressable
              testID="logout-button"
              onPress={() => void doLogout()}
              disabled={loggingOut}
              accessibilityRole="button"
              accessibilityLabel="退出登录"
              style={({ pressed }) => [styles.logoutBtn, (pressed || loggingOut) && { opacity: 0.65 }]}
            >
              <Text style={styles.logoutTxt}>{loggingOut ? '退出中…' : '退出登录'}</Text>
            </Pressable>
          </View>
        </Rise>
      </ScrollView>

      {/* 离线阅读独立页面：逐本下载进度 + 所在位置 */}
      <OfflineScreen
        visible={offlineOpen}
        books={shelf}
        autoStart={offlineAutoStart}
        onClose={() => setOfflineOpen(false)}
      />

      {/* 阅读主题 */}
      <Sheet visible={themeSheetOpen} onClose={() => setThemeSheetOpen(false)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>阅读主题</Text>
          <Text style={styles.sheetSub}>
            {inkOn
              ? '阅读主题只作用于阅读页；当前为全局墨水屏，阅读页统一使用墨水屏'
              : nightOn
                ? '阅读主题只作用于阅读页；当前为全局深夜，阅读页统一使用暖夜纸墨'
                : '选一个纸面，仅应用于阅读页'}
          </Text>
        </View>
        <View style={styles.sheetBody}>
          <ThemePicker
            value={pickerTheme}
            onChange={(k) => {
              setPrefs({ theme: k });
              setThemeSheetOpen(false);
              showToast(
                `阅读主题：${readerThemes[k].label}${nightOn ? ' · 夜间' : inkOn ? ' · 灰度' : ''}`,
              );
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

      {/* 皮肤：纸质书 / 水滴胶囊 */}
      <Sheet visible={shelfStyleOpen} onClose={() => setShelfStyleOpen(false)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>皮肤</Text>
          <Text style={styles.sheetSub}>选一套书架的外观，立即生效</Text>
        </View>
        <View style={styles.sheetBody}>
          <View style={styles.skinGrid} testID="shelf-style-segment">
            {SHELF_STYLE_OPTIONS.map((opt) => {
              const on = shelfStyle === opt.key;
              const isPaper = opt.key === 'editorial';
              return (
                <Pressable
                  key={opt.key}
                  testID={`shelf-style-${opt.key}`}
                  onPress={() => {
                    changeShelfStyle(opt.key);
                    setShelfStyleOpen(false);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`皮肤：${opt.label}`}
                  style={({ pressed }) => [
                    styles.skinTile,
                    on && styles.skinTileOn,
                    pressed && { opacity: 0.82 },
                  ]}
                >
                  <View style={styles.skinTileTop}>
                    {isPaper ? <PaperSwatch /> : <CapsuleSwatch />}
                    <View style={[styles.skinMark, on && styles.skinMarkOn]}>
                      {on ? <Icon name="check" size={11} color={ED.onInk} strokeWidth={2.4} /> : null}
                    </View>
                  </View>
                  <Text style={styles.skinName}>{opt.label}</Text>
                  <Text style={styles.skinDesc}>{isPaper ? '纸面铅字 · 朱砂印章' : '玻璃面板 · 圆角胶囊'}</Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable
            testID="shelf-style-auto"
            onPress={() => {
              changeShelfStyle('auto');
              setShelfStyleOpen(false);
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: shelfStyle === 'auto' }}
            accessibilityLabel={`自动轮换皮肤，今天${todaySkin}`}
            style={({ pressed }) => [styles.autoRow, pressed && styles.pressedSoft]}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.autoTitle}>自动轮换</Text>
              <Text style={styles.autoSub} numberOfLines={1}>
                按日期在两套皮肤间切换 · 今天{todaySkin}
              </Text>
            </View>
            <View style={[styles.skinMark, shelfStyle === 'auto' && styles.skinMarkOn]}>
              {shelfStyle === 'auto' ? (
                <Icon name="check" size={11} color={ED.onInk} strokeWidth={2.4} />
              ) : null}
            </View>
          </Pressable>
        </View>
      </Sheet>

      {/* 关于藏卷 */}
      <Sheet visible={aboutOpen} onClose={() => setAboutOpen(false)}>
        <View style={styles.sheetHead}>
          <Text style={styles.sheetTitle}>关于藏卷</Text>
          <Text style={styles.sheetSub}>纸上有书 · 阅读样式、书架与进度随账号同步</Text>
        </View>
        <View style={styles.sheetBody}>
          <View style={styles.aboutBox}>
            <AboutRow label="版本" value={`v${APP_VERSION}`} />
            <AboutRow label="同步" value={bridge.ok ? '云端自动同步' : '连接后自动同步'} />
            <AboutRow label="书源" value="zlib 内置" last />
          </View>
          <Text style={styles.aboutNote}>
            同一账号在任意设备打开同一网址，书架、进度与正文会自动同步。
          </Text>
        </View>
      </Sheet>
    </View>
  );
}

function FlatRow({
  title,
  value,
  valueTestID,
  linkLabel,
  onPressLink,
  linkDisabled,
  linkTestID,
  onPress,
  last,
  testID,
}: {
  title: string;
  value?: string;
  valueTestID?: string;
  linkLabel?: string;
  onPressLink?: () => void;
  linkDisabled?: boolean;
  linkTestID?: string;
  onPress?: () => void;
  last?: boolean;
  testID?: string;
}) {
  const { ED, styles } = useThemed();
  const inner = (
    <>
      <Text style={styles.flatTitle} numberOfLines={1}>
        {title}
      </Text>
      {value !== undefined ? (
        <Text
          style={styles.flatValue}
          numberOfLines={1}
          testID={valueTestID}
        >
          {value}
        </Text>
      ) : null}
      {linkLabel && onPressLink ? (
        <Pressable
          testID={linkTestID}
          onPress={onPressLink}
          disabled={linkDisabled}
          accessibilityRole="button"
          accessibilityLabel={linkLabel}
          hitSlop={6}
          style={({ pressed }) => [
            styles.flatLink,
            (pressed || linkDisabled) && { opacity: 0.5 },
          ]}
        >
          <Text style={styles.flatLinkTxt} numberOfLines={1}>
            {linkLabel}
          </Text>
        </Pressable>
      ) : onPress ? (
        <Icon name="chevron" size={13} color={ED.ink3} strokeWidth={2} />
      ) : null}
    </>
  );

  if (onPress) {
    return (
      <Pressable
        testID={testID}
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={title}
        style={({ pressed }) => [
          styles.flatRow,
          last && styles.flatRowLast,
          pressed && styles.pressedRow,
        ]}
      >
        {inner}
      </Pressable>
    );
  }
  return (
    <View style={[styles.flatRow, last && styles.flatRowLast]}>{inner}</View>
  );
}

/** 皮肤小样：纸质书（纸面 + 朱砂书脊 + 衬线字） */
function PaperSwatch() {
  const { styles } = useThemed();
  return (
    <View style={styles.swatchPaper}>
      <View style={styles.swatchPaperSpine} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={styles.swatchPaperLine} />
        <View style={[styles.swatchPaperLine, { width: '72%' }]} />
        <View style={[styles.swatchPaperLine, { width: '48%' }]} />
      </View>
    </View>
  );
}

/** 皮肤小样：水滴胶囊（圆角玻璃条 + 选中胶囊） */
function CapsuleSwatch() {
  const { styles } = useThemed();
  return (
    <View style={styles.swatchCapsuleWrap}>
      <View style={styles.swatchCapsule}>
        <View style={styles.swatchCapsulePill} />
        <View style={styles.swatchCapsuleDot} />
        <View style={styles.swatchCapsuleDot} />
      </View>
    </View>
  );
}

function AboutRow({ label, value, last }: { label: string; value: string; last?: boolean }) {
  const { styles } = useThemed();
  return (
    <View style={[styles.aboutRow, last && styles.aboutRowLast]}>
      <Text style={styles.aboutLabel}>{label}</Text>
      <Text style={styles.aboutValue}>{value}</Text>
    </View>
  );
}

const makeStyles = (ED: EditorialPalette, classic: boolean) => {
  /* 皮肤圆角：水滴胶囊用圆角面板，纸质书保持利落的直角 */
  const cardR = classic ? 16 : 1;
  const tileR = classic ? 12 : 2;
  const sealR = classic ? 13 : 1;
  const tpR = classic ? 8 : 1;
  const cardShadow: object =
    Platform.OS === 'web'
      ? ({ boxShadow: `0 8px 16px -14px ${ED.shadow}` } as object)
      : {
          shadowColor: '#000000',
          shadowOpacity: 0.18,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 4 },
          elevation: 1,
        };
  return StyleSheet.create({
  root: { flex: 1, backgroundColor: ED.paper },
  content: { paddingHorizontal: 20 },
  contentDesk: {
    width: '100%',
    maxWidth: DESK_MAX_W,
    alignSelf: 'center',
    paddingHorizontal: DESK_PAD_X,
  },

  /* 刊头 */
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 40,
  },
  topBrand: { flexDirection: 'row', alignItems: 'center', gap: 9, flexShrink: 0 },
  seal: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ED.seal,
    borderRadius: sealR,
  },
  sealTxt: {
    fontFamily: fonts.serif,
    fontSize: 15,
    lineHeight: 26,
    fontWeight: '700',
    color: ED.onSeal,
    includeFontPadding: false,
  },
  topTitle: {
    fontFamily: classic ? fonts.sans : fonts.serif,
    fontSize: 23,
    lineHeight: 29,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: ED.ink,
  },
  accountChip: { flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1, minWidth: 0 },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: ED.ink,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarTxt: {
    fontFamily: fonts.serif,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    color: ED.onInk,
  },
  accountName: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
    color: ED.ink,
    flexShrink: 1,
  },
  topRule: { height: 1, backgroundColor: ED.ink, opacity: 0.72, marginTop: 12 },

  /* 双栏（桌面） */
  cols: { flexDirection: 'row', alignItems: 'flex-start', gap: 40, marginTop: 16 },
  colLeft: { flex: 1, minWidth: 0 },
  colRight: { flex: 1, minWidth: 0 },

  /* 阅读样式主卡 */
  readCard: {
    marginTop: 16,
    backgroundColor: ED.paperHi,
    borderWidth: 1,
    borderColor: ED.hair,
    borderTopWidth: 2,
    borderTopColor: ED.ink,
    borderRadius: cardR,
    padding: 12,
    ...(cardShadow as object),
  },
  readHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  readTitle: {
    fontFamily: fonts.serif,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: 0.3,
    color: ED.ink,
  },
  readNote: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 16, color: ED.ink3 },
  readBody: { flexDirection: 'row', alignItems: 'stretch', gap: 12 },
  preview: {
    width: 102,
    alignSelf: 'stretch',
    overflow: 'hidden',
    borderRadius: tpR,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingTop: 8,
    paddingBottom: 7,
    justifyContent: 'space-between',
  },
  previewKicker: {
    fontFamily: fonts.sans,
    fontSize: 9.5,
    lineHeight: 13,
    letterSpacing: 0.2,
    marginBottom: 4,
  },
  previewText: {
    flex: 1,
    fontWeight: '400',
  },
  previewFoot: { marginTop: 6 },
  previewRule: { height: 1, marginBottom: 5 },
  previewMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  previewMetaTxt: { fontFamily: fonts.sans, fontSize: 9.5, lineHeight: 13 },
  controls: { flex: 1, minWidth: 0 },
  ctrlRow: {
    height: 39,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  ctrlLabel: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '500',
    color: ED.ink2,
  },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  stepBtn: {
    width: 27,
    height: 27,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: ED.hair,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepVal: {
    minWidth: 30,
    textAlign: 'center',
    fontFamily: fonts.serif,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    color: ED.ink,
    ...tabular,
  },
  entryRow: {
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderTopWidth: 1,
    borderTopColor: ED.hair,
  },
  entryLast: { height: 36 },
  entryTitle: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '500',
    color: ED.ink,
  },
  entryValue: {
    flex: 1,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: ED.ink2,
    marginLeft: 2,
  },

  /* 显示模式卡：三档小样 + 皮肤行 */
  inkCard: {
    marginTop: 12,
    backgroundColor: ED.paperHi,
    borderWidth: 1,
    borderColor: ED.hair,
    borderTopWidth: 2,
    borderTopColor: ED.ink,
    borderRadius: cardR,
    overflow: 'hidden',
    paddingTop: 10,
  },
  modeHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  modeTiles: { flexDirection: 'row', gap: 8, paddingHorizontal: 12 },
  modeTile: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderColor: ED.hair,
    backgroundColor: ED.paper,
    borderRadius: tileR,
    paddingHorizontal: 5,
    paddingTop: 5,
    paddingBottom: 6,
  },
  modeTileOn: {
    borderWidth: 1.5,
    borderColor: ED.ink,
    backgroundColor: ED.paperHi,
    paddingHorizontal: 4.5,
    paddingTop: 4.5,
    paddingBottom: 5.5,
  },
  tp: {
    height: 45,
    borderRadius: tileR,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 5,
    justifyContent: 'space-between',
    overflow: 'hidden',
  },
  tpAa: {
    fontFamily: fonts.serif,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
  },
  tpLines: { gap: 3 },
  tpLine: { height: 2, borderRadius: 2 },
  tileNameRow: {
    marginTop: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tileName: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: '600',
    color: ED.ink,
  },
  tileOk: {
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: ED.sealMark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileSub: {
    fontFamily: fonts.sans,
    fontSize: 9.5,
    lineHeight: 14,
    color: ED.ink3,
    marginTop: 2,
    letterSpacing: 0.1,
  },
  inkExtra: {
    marginTop: 10,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    borderTopWidth: 1,
    borderTopColor: ED.hair,
  },
  inkExtraTitle: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
    color: ED.ink,
  },
  inkExtraVal: {
    flex: 1,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: ED.ink2,
  },
  /* 更多设置：扁平细线清单 */
  secHead: {
    marginTop: 18,
    marginBottom: 4,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
  },
  secHeadDesk: { marginTop: 0 },
  secTitle: {
    fontFamily: fonts.serif,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
    letterSpacing: 0.3,
    color: ED.ink,
  },
  flatList: { borderTopWidth: 1, borderTopColor: ED.rule },
  flatRow: {
    minHeight: 48,
    paddingHorizontal: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: ED.hair,
  },
  flatRowLast: { borderBottomWidth: 1 },
  flatTitle: {
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
    color: ED.ink,
    flexShrink: 0,
  },
  flatValue: {
    flex: 1,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: ED.ink2,
    ...tabular,
  },
  flatLink: {
    marginLeft: 2,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: ED.hairStrong,
  },
  flatLinkTxt: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '600',
    color: ED.ink,
  },
  pressedRow: { backgroundColor: ED.press },
  pressedSoft: { opacity: 0.68 },

  /* 落款 */
  footRow: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footTag: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 15,
    letterSpacing: 1.2,
    color: ED.ink3,
  },
  logoutBtn: { paddingVertical: 6, paddingLeft: 14 },
  logoutTxt: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: ED.ink2,
    borderBottomWidth: 1,
    borderBottomColor: ED.hairStrong,
    paddingBottom: 1,
  },

  /* 弹层 */
  sheetHead: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 },
  sheetTitle: {
    fontFamily: fonts.serif,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '700',
    letterSpacing: 0.3,
    color: ED.ink,
  },
  sheetSub: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: ED.ink2,
    marginTop: 4,
  },
  sheetBody: { paddingHorizontal: 20, paddingBottom: 8 },

  /* 皮肤弹层：两张带小样的选项卡 + 自动轮换 */
  skinGrid: { flexDirection: 'row', gap: 10 },
  skinTile: {
    flex: 1,
    minWidth: 0,
    padding: 12,
    backgroundColor: ED.paperHi,
    borderWidth: 1,
    borderColor: ED.hair,
    borderRadius: cardR,
  },
  skinTileOn: {
    borderColor: ED.ink,
    borderWidth: 1.5,
    padding: 11.5,
    backgroundColor: ED.paperSel,
  },
  skinTileTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  skinMark: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.25,
    borderColor: ED.hairStrong,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  skinMarkOn: { backgroundColor: ED.ink, borderColor: ED.ink },
  skinName: {
    fontFamily: fonts.serif,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    color: ED.ink,
  },
  skinDesc: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 16,
    color: ED.ink2,
    marginTop: 2,
  },
  swatchPaper: {
    width: 54,
    height: 44,
    flexDirection: 'row',
    backgroundColor: ED.paper,
    borderWidth: 1,
    borderColor: ED.hair,
    paddingRight: 7,
    overflow: 'hidden',
  },
  swatchPaperSpine: { width: 4, backgroundColor: ED.sealMark, marginRight: 7 },
  swatchPaperLine: {
    height: 2,
    backgroundColor: ED.ink2,
    opacity: 0.6,
    marginTop: 3,
    width: '100%',
  },
  swatchCapsuleWrap: {
    width: 54,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  swatchCapsule: {
    width: 50,
    height: 24,
    borderRadius: 12,
    backgroundColor: ED.paper2,
    borderWidth: 1,
    borderColor: ED.hair,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
    gap: 5,
  },
  swatchCapsulePill: {
    width: 18,
    height: 16,
    borderRadius: 8,
    backgroundColor: ED.paperHi,
    borderWidth: 1,
    borderColor: ED.hair,
  },
  swatchCapsuleDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: ED.ink3,
  },
  autoRow: {
    marginTop: 12,
    paddingTop: 10,
    paddingBottom: 2,
    borderTopWidth: 1,
    borderTopColor: ED.hair,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 46,
  },
  autoTitle: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: '600',
    color: ED.ink,
  },
  autoSub: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    color: ED.ink3,
    marginTop: 1,
  },
  aboutBox: { borderTopWidth: 1, borderTopColor: ED.hair },
  aboutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: ED.hair,
  },
  aboutRowLast: { borderBottomWidth: 1 },
  aboutLabel: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: ED.ink2 },
  aboutValue: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: ED.ink, fontWeight: '500' },
  aboutNote: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 18,
    color: ED.ink3,
    marginTop: 12,
  },
});
};