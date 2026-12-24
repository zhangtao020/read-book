import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  Animated,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Icon } from '../components/Icon';
import { AudioRateControl } from '../components/AudioRateControl';
import { Rise, usePressScale } from '../motion';
import { fonts, tabular } from '../theme';
import { DESK_MAX_W, DESK_PAD_X } from '../layout';
import type { EditorialPalette } from '../editorialTheme';
import { useEditorial } from '../display';
import type { NovelAudioChapter, NovelAudioNovel } from '../api/novelAudio';
import type { OnlineAudioSnapshot } from '../audio/onlineSession';
import {
  chapterCtaInfo,
  chapterItemId,
  fmtClock,
  listenPalette,
  minutesLabel,
  shanghaiMMDD,
  totalDurationText,
  type ListenProgress,
  type ListenProgressMap,
} from '../audio/listenLibrary';
import type { ListenUIProps } from './ListenScreen';

/**
 * 听书 Tab · 新版 UI（编辑式纸面）：
 * 暖纸 #EFECE2、衬线刊头、唯一朱砂印；听书馆书架（卷首「继续收听」+ 两列书墙 + 隐藏书名）
 * 与章节列表页（全屏视图 + 底部迷你播放条）都按编辑式纸面的语言绘制。
 */
export function ListenEditorial(props: ListenUIProps) {
  const { ED, styles } = useThemed();
  if (props.activeNovel) return <EditorialChapters {...props} novel={props.activeNovel} />;
  return <EditorialShelf {...props} />;
}

/* ══════════════════════════════════════════════════════════════ */
/* 听书馆 · 书架                                                    */
/* ══════════════════════════════════════════════════════════════ */

function EditorialShelf({
  desktop,
  layoutWidth,
  insetsTop,
  insetsBottom,
  novels,
  totalEpisodes,
  listLoading,
  listError,
  onReloadList,
  hideTitles,
  onToggleHide,
  progress,
  cont,
  onOpenNovel,
  onContinue,
}: ListenUIProps) {
  const { ED, styles } = useThemed();
  const pagePad = desktop ? DESK_PAD_X : 20;
  const cols = desktop ? (layoutWidth >= 1120 ? 7 : 6) : 2;
  const gap = desktop ? 16 : 14;
  const colW = Math.max(110, Math.floor((layoutWidth - pagePad * 2 - gap * (cols - 1)) / cols));

  const showGrid = novels.length > 0;
  const showLoading = listLoading && !showGrid;
  const showError = !listLoading && !!listError && !showGrid;
  const showEmpty = !listLoading && !listError && !showGrid;

  return (
    <View style={styles.root}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.content,
          desktop && styles.contentDesk,
          {
            paddingTop: desktop ? 28 : insetsTop + 10,
            paddingBottom: (desktop ? 72 : 104) + Math.max(insetsBottom, 0),
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* 卷首：听书馆刊头 */}
        <Rise delay={40} distance={8} duration={380}>
          <View style={styles.mastRow}>
            <View style={styles.brand}>
              <View style={styles.seal}>
                <Text allowFontScaling={false} style={styles.sealTxt}>藏</Text>
              </View>
              <Text style={styles.brandName}>藏卷</Text>
            </View>
            <View style={styles.syncDot}>
              <View style={styles.syncDotMark} />
              <Text style={styles.syncTxt}>在线书库</Text>
            </View>
          </View>

          <View style={styles.mastTitle}>
            <Text style={styles.mastH1} accessibilityRole="header">
              听书馆
            </Text>
            <View style={styles.mastStats}>
              <Text style={styles.mastStat}>
                <Text style={styles.mastStatNum}>{novels.length}</Text> 本有声书
              </Text>
              <Text style={styles.mastStat}>
                <Text style={styles.mastStatNum}>{totalEpisodes}</Text> 集
              </Text>
            </View>
          </View>
          <View style={styles.ruleDouble}>
            <View style={[styles.ruleLine, { top: 0, opacity: 0.72 }]} />
            <View style={[styles.ruleLine, { top: 3, opacity: 0.24 }]} />
          </View>
        </Rise>

        {/* 工具行：栏目引题 · 一键隐藏全部书名 */}
        <Rise delay={80} distance={8} duration={400}>
          <View style={styles.tools}>
            <View style={styles.kicker}>
              <View style={styles.sealDot} />
              <Text style={styles.kickerTxt}>在线听书 · 有声书架</Text>
            </View>
            <Pressable
              testID="listen-hide-toggle"
              style={({ pressed }) => [
                styles.hideBtn,
                hideTitles && styles.hideBtnOn,
                pressed && { opacity: 0.82, transform: [{ scale: 0.97 }] },
              ]}
              onPress={onToggleHide}
              accessibilityRole="button"
              accessibilityState={{ selected: hideTitles }}
              accessibilityLabel={hideTitles ? '显示全部书名' : '隐藏全部书名'}
            >
              <Icon name={hideTitles ? 'eye' : 'eyeOff'} size={15} color={hideTitles ? ED.onInk : ED.ink} strokeWidth={1.7} />
              <Text style={[styles.hideTxt, hideTitles && styles.hideTxtOn]}>
                {hideTitles ? '显示书名' : '隐藏书名'}
              </Text>
            </Pressable>
          </View>
        </Rise>

        {/* 卷首单篇：继续收听 */}
        {cont ? (
          <>
            <Rise delay={110} distance={8} duration={420} style={[styles.lead, desktop && styles.leadDesk]}>
              <Pressable
                style={({ pressed }) => [styles.leadCover, pressed && { opacity: 0.9, transform: [{ translateY: 1 }] }]}
                onPress={() => onContinue(cont.novel)}
                accessibilityRole="button"
                accessibilityLabel={`继续收听 ${cont.pg.chapterTitle || cont.novel.title}`}
              >
                {hideTitles ? (
                  <EdCoverHidden count={cont.novel.chapter_count} mini />
                ) : (
                  <EdCover novel={cont.novel} mini />
                )}
              </Pressable>
              <View style={styles.leadBody}>
                <View style={styles.kicker}>
                  <View style={styles.sealDot} />
                  <Text style={styles.kickerTxt}>继续收听</Text>
                </View>
                <Text style={styles.leadTitle} numberOfLines={2}>
                  {cont.pg.chapterTitle || '继续收听'}
                </Text>
                <Text style={styles.leadSub} numberOfLines={1}>
                  《{hideTitles ? '书名已隐藏' : cont.novel.title}》· {cont.novel.author || '佚名'}
                </Text>
                <View style={styles.leadProg}>
                  <Text style={styles.progLabel}>
                    已听至 {fmtClock(cont.pos)} / {fmtClock(cont.pg.durationSec || 0)}
                  </Text>
                  <Text style={styles.progPct}>{Math.round(cont.ratio * 100)}%</Text>
                </View>
                <View style={styles.ptrack}>
                  <View style={[styles.pfill, { width: `${Math.max(3, cont.ratio * 100)}%` }]} />
                  <View style={[styles.ptick, { left: `${cont.ratio * 100}%` }]} />
                </View>
                <Pressable
                  style={({ pressed }) => [styles.cta, pressed && styles.ctaPressed]}
                  onPress={() => onContinue(cont.novel)}
                  accessibilityRole="button"
                  accessibilityLabel="继续收听"
                >
                  <Icon name="play" size={11} color={ED.onInk} />
                  <Text style={styles.ctaTxt}>继续收听</Text>
                  <Icon name="chevron" size={13} color={ED.onInk} strokeWidth={2} />
                </Pressable>
              </View>
            </Rise>
            <View style={styles.cut} />
          </>
        ) : null}

        {/* 有声书架 */}
        <Rise delay={180} distance={8} duration={420}>
          <View style={styles.secHead}>
            <Text style={styles.secTitle}>
              有声书架 <Text style={styles.secCount}>{novels.length}</Text>
            </Text>
            <Text style={styles.secNote}>最近更新 ↓</Text>
          </View>

          {showLoading ? (
            <EditorialState title="正在获取听书列表…" sub="正在从在线听书服务读取有声书架。" loading />
          ) : showError ? (
            <EditorialState title="听书书架加载失败" sub={listError || ''} onRetry={onReloadList} retryLabel="重试" />
          ) : showEmpty ? (
            <EditorialState title="书库暂时是空的" sub="在线听书服务还没有收录有声书，稍后再来看看。" onRetry={onReloadList} retryLabel="刷新看看" />
          ) : (
            <View style={[styles.grid, { columnGap: gap, rowGap: desktop ? 24 : 20 }]}>
              {novels.map((n, i) => (
                <EdBook
                  key={n.id}
                  novel={n}
                  width={colW}
                  index={i}
                  hideTitles={hideTitles}
                  progress={progress}
                  onOpen={() => onOpenNovel(n)}
                />
              ))}
            </View>
          )}
        </Rise>

        <Text style={[styles.colophon, desktop && styles.colophonDesk]}>藏卷 · 纸上有书</Text>
        <Text style={styles.tailNote}>书目、章节与音频由在线听书服务提供 · 点封面进入章节列表</Text>
      </ScrollView>
    </View>
  );
}

/** 加载 / 失败 / 空态：同纸面语言的说明面板 */
function EditorialState({
  title,
  sub,
  loading,
  onRetry,
  retryLabel = '重试',
}: {
  title: string;
  sub?: string;
  loading?: boolean;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  const { ED, styles } = useThemed();
  return (
    <View style={styles.statePanel}>
      {loading ? <ActivityIndicator color={ED.sealMark} style={{ alignSelf: 'flex-start', marginBottom: 10 }} /> : null}
      <Text style={styles.stateTitle}>{title}</Text>
      {sub ? <Text style={styles.stateSub}>{sub}</Text> : null}
      {onRetry ? (
        <Pressable
          style={({ pressed }) => [styles.stateBtn, pressed && { opacity: 0.82 }]}
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={retryLabel}
        >
          <Text style={styles.stateBtnTxt}>{retryLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** 书格：排版字体书封 + 两行书名 + 作者·集数·日期 + 迷你进度 */
function EdBook({
  novel,
  width,
  index,
  hideTitles,
  progress,
  onOpen,
}: {
  novel: NovelAudioNovel;
  width: number;
  index: number;
  hideTitles: boolean;
  progress: ListenProgressMap;
  onOpen: () => void;
}) {
  const { ED, styles } = useThemed();
  const { scale, onPressIn, onPressOut } = usePressScale(0.985);
  const pg: ListenProgress | undefined = progress[String(novel.id)];
  const pct = pg ? Math.round(Math.max(0, Math.min(1, pg.ratio || 0)) * 100) : 0;
  const meta = [novel.author || '佚名', `${novel.chapter_count || 0} 集`, shanghaiMMDD(novel.updated_at)]
    .filter(Boolean)
    .join(' · ');

  return (
    <Rise delay={Math.min(index, 6) * 36} distance={8} style={{ width }}>
      <Animated.View style={{ width, transform: [{ scale }] }}>
        <Pressable
          testID={`listen-book-${novel.id}`}
          onPress={onOpen}
          onPressIn={onPressIn}
          onPressOut={onPressOut}
          accessibilityRole="button"
          accessibilityLabel={hideTitles ? '打开已隐藏书名的有声书' : `${novel.title}，${novel.author || '佚名'}`}
        >
          {hideTitles ? <EdCoverHidden count={novel.chapter_count} /> : <EdCover novel={novel} />}
        </Pressable>

        <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={hideTitles ? '打开已隐藏书名的有声书' : `查看 ${novel.title}`}>
          {hideTitles ? (
            <View style={styles.titleMasked} accessibilityLabel="书名已隐藏">
              <View style={styles.titleMaskBar} />
            </View>
          ) : (
            <Text style={styles.bookTitle} numberOfLines={2}>
              {novel.title}
            </Text>
          )}
          <Text style={styles.bookMeta} numberOfLines={1}>
            {meta}
          </Text>
          <View style={styles.bookFoot}>
            <View style={styles.miniRule}>
              <View style={[styles.miniRuleFill, { width: `${pg ? Math.max(4, pct) : 0}%` }]} />
            </View>
            <Text style={styles.bookState} numberOfLines={1}>
              {pg ? `第${pg.chapterNo}集 · ${pct}%` : '未听'}
            </Text>
          </View>
        </Pressable>
      </Animated.View>
    </Rise>
  );
}

/** 排版字体书封：书皮色渐变 + 左侧书脊线 + 右上「听」小印 + 书名 / 作者 / 集数 */
function EdCover({ novel, mini = false }: { novel: NovelAudioNovel; mini?: boolean }) {
  const { ED, styles } = useThemed();
  const p = listenPalette(novel.id);
  const eps = `${novel.chapter_count || 0} 集`;
  return (
    <LinearGradient
      colors={[p.bg, p.deep]}
      start={{ x: 0.08, y: 0 }}
      end={{ x: 0.92, y: 1 }}
      style={[styles.cover, mini && styles.coverMini]}
    >
      <View pointerEvents="none" style={[styles.coverSpine, mini && styles.coverSpineMini]} />
      <View style={styles.coverTop}>
        <View style={[styles.coverSeal, mini && styles.coverSealMini]}>
          <Text style={[styles.coverSealTxt, mini && styles.coverSealTxtMini, { color: p.fg }]}>听</Text>
        </View>
        {mini ? null : <Text style={[styles.coverKind, { color: p.fg }]}>有声书</Text>}
      </View>
      <Text style={[styles.coverTitle, mini && styles.coverTitleMini, { color: p.fg }]} numberOfLines={4}>
        {novel.title}
      </Text>
      <View style={[styles.coverFoot, mini && styles.coverFootMini]}>
        {mini ? null : (
          <Text style={[styles.coverAuthor, { color: p.fg }]} numberOfLines={1}>
            {novel.author || '佚名'}
          </Text>
        )}
        <Text style={[styles.coverEps, mini && styles.coverEpsMini, { color: p.fg }]}>{eps}</Text>
      </View>
    </LinearGradient>
  );
}

/** 隐藏书名态的封面：纸灰底 + 耳机 + 「书名已隐藏」，集数 / 有声书 角标保留 */
function EdCoverHidden({ count, mini = false }: { count?: number; mini?: boolean }) {
  const { ED, styles } = useThemed();
  return (
    <View style={[styles.coverHidden, mini && styles.coverHiddenMini]}>
      {mini ? null : <Text style={styles.hmKind}>有声书</Text>}
      <View style={[styles.hmBox, mini && styles.hmBoxMini]}>
        <Icon name="headphones" size={mini ? 16 : 22} color={ED.ink3} />
      </View>
      <Text style={[styles.hmTxt, mini && styles.hmTxtMini]}>书名已隐藏</Text>
      {mini ? null : <Text style={styles.hmEps}>{count || 0} 集</Text>}
    </View>
  );
}

/* ══════════════════════════════════════════════════════════════ */
/* 听书馆 · 章节列表页（全屏视图）                                   */
/* ══════════════════════════════════════════════════════════════ */

function EditorialChapters({
  novel,
  desktop,
  insetsTop,
  insetsBottom,
  activeState,
  asc,
  progress,
  snap,
  dl,
  offline,
  batchRunning,
  onBack,
  onToggleSort,
  onRetryChapters,
  onCta,
  onPlayFirst,
  onToggleChapter,
  onDownload,
  onDeleteDownload,
  onToggleDownloadAll,
  onMiniToggle,
  onMiniNext,
  onlineRate,
  onOnlineRateChange,
}: ListenUIProps & { novel: NovelAudioNovel }) {
  const { ED, styles } = useThemed();
  const items = activeState?.items || [];
  const loading = activeState ? activeState.loading : true;
  const error = activeState?.error || null;
  const ordered = useMemo(() => (asc ? items : items.slice().reverse()), [items, asc]);

  const total = items.length || novel.chapter_count || 0;
  const availableCount = items.length;
  const pg = progress[String(novel.id)];
  const cta = chapterCtaInfo(novel.id, items, snap, pg);
  const cur = cta.cur;
  const playing = cta.playing;

  const updated = shanghaiMMDD(novel.updated_at);
  const durTxt = totalDurationText(items);
  const meta = [
    novel.author || '佚名',
    `${total} 集`,
    durTxt,
    updated ? `${updated} 更新` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <View style={styles.root}>
      {/* 顶栏：返回 · 听书馆 · 有声书 */}
      <View style={[styles.topbar, { paddingTop: insetsTop + 6 }]}>
        <Pressable
          testID="listen-chapters-back"
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.6 }]}
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="返回听书馆"
        >
          <Icon name="back" size={18} color={ED.ink} strokeWidth={1.8} />
        </Pressable>
        <Text style={styles.topbarTitle}>听书馆</Text>
        <Text style={styles.topbarMeta}>有声书</Text>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.chContent,
          desktop && styles.chContentDesk,
          { paddingBottom: (desktop ? 96 : 112) + Math.max(insetsBottom, 0) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* 卷首：封面 + 题名 + 作者 / 集数 / 约时长 / 更新时间 + 简介 */}
        <View style={styles.chero}>
          <View style={styles.cheroCover}>
            <EdCover novel={novel} mini />
          </View>
          <View style={styles.cheroMain}>
            <Text style={styles.cheroTitle} numberOfLines={2}>
              {novel.title}
            </Text>
            <Text style={styles.cheroMeta}>{meta}</Text>
            <Text style={styles.cheroDesc} numberOfLines={2}>
              {novel.description || '暂无简介'}
            </Text>
          </View>
        </View>

        {/* 主按钮：暂停播放 · 第 7 集 / 继续收听 · 第 7 集 / 从第 1 集开始听；次按钮：从头开始 */}
        <View style={styles.chActions}>
          <Pressable
            style={({ pressed }) => [styles.cta, !items.length && { opacity: 0.5 }, pressed && styles.ctaPressed]}
            onPress={() => onCta(novel)}
            disabled={!items.length}
            accessibilityRole="button"
            accessibilityLabel={cta.label}
          >
            <Icon name={playing ? 'pause' : 'play'} size={11} color={ED.onInk} strokeWidth={2} />
            <Text style={styles.ctaTxt}>{cta.label}</Text>
          </Pressable>
          <Pressable
            style={({ pressed }) => [styles.textLink, pressed && { opacity: 0.6 }]}
            onPress={() => onPlayFirst(novel)}
            disabled={!items.length}
            accessibilityRole="button"
            accessibilityLabel="从头开始"
          >
            <Text style={styles.textLinkTxt}>从头开始</Text>
          </Pressable>
        </View>

        <View style={[styles.cut, { marginTop: 15 }]} />

        <View style={styles.sec2}>
          <Text style={styles.sec2Title}>
            章节目录 <Text style={styles.sec2Small}>{total}</Text>
          </Text>
          <Text style={styles.sec2Count}>
            可听 {availableCount}/{total} 集
          </Text>
        </View>

        {/* 工具条：排序 · 可听集数 · 全部下载 / 停止下载 */}
        <View style={styles.tools2}>
          <Pressable
            style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}
            onPress={onToggleSort}
            accessibilityRole="button"
            accessibilityLabel="切换排序"
          >
            <Icon name="sort" size={14} color={ED.ink2} strokeWidth={1.6} />
            <Text style={styles.chipTxt}>{asc ? '从旧到新' : '从新到旧'}</Text>
          </Pressable>
          <Text style={styles.toolCount}>
            可听 {availableCount}/{total} 集
          </Text>
          <View style={{ flex: 1 }} />
          <Pressable
            style={({ pressed }) => [styles.chip, !items.length && { opacity: 0.4 }, pressed && styles.chipPressed]}
            onPress={onToggleDownloadAll}
            disabled={!items.length}
            accessibilityRole="button"
            accessibilityLabel={batchRunning ? '停止下载' : '全部下载'}
          >
            <Icon name={batchRunning ? 'close' : 'download'} size={14} color={ED.ink2} strokeWidth={1.6} />
            <Text style={styles.chipTxt}>{batchRunning ? '停止下载' : '全部下载'}</Text>
          </Pressable>
        </View>

        {/* 整体播放倍速：所有在线集共用一档，跨集 / 锁屏 / 回阅读器保持一致 */}
        <View style={{ marginTop: 12, marginBottom: 4, paddingHorizontal: 2 }}>
          <AudioRateControl
            rate={onlineRate}
            onChange={onOnlineRateChange}
            palette={{ ink: ED.ink, ink2: ED.ink2, well: ED.paper2, tint: ED.sealMark, glass: ED.paperHi }}
            testIDPrefix="listen-rate-online"
          />
        </View>

        {loading && !items.length ? (
          <View style={{ marginTop: 10, paddingHorizontal: 6 }}>
            <EditorialState title="正在获取章节…" sub="正在从在线听书服务读取章节列表。" loading />
          </View>
        ) : error && !items.length ? (
          <View style={{ marginTop: 10, paddingHorizontal: 6 }}>
            <EditorialState
              title="章节加载失败"
              sub="请检查网络后返回重试。"
              onRetry={() => onRetryChapters(novel)}
              retryLabel="重试"
            />
          </View>
        ) : (
          <View style={styles.list}>
            {ordered.map((ch) => (
              <EdRow
                key={ch.id}
                chapter={ch}
                current={!!cur && cur.itemId === chapterItemId(ch.id)}
                phase={cur && cur.itemId === chapterItemId(ch.id) ? cur.phase : null}
                downloaded={!!offline[ch.id]}
                dlState={dl[ch.id]}
                onToggle={() => onToggleChapter(novel, ch)}
                onDownload={() => onDownload(novel, ch)}
                onDeleteDownload={() => onDeleteDownload(novel, ch)}
              />
            ))}
          </View>
        )}

        <Text style={styles.chFoot}>音频由在线听书服务提供 · 下载后可在无网络时离线收听</Text>
      </ScrollView>

      {cur ? (
        <EditorialMini
          novel={novel}
          snap={cur}
          chapterNo={cta.ctaCh?.chapter_no || cur.index + 1}
          insetsBottom={insetsBottom}
          onToggle={onMiniToggle}
          onNext={onMiniNext}
        />
      ) : null}
    </View>
  );
}

function EdRow({
  chapter,
  current,
  phase,
  downloaded,
  dlState,
  onToggle,
  onDownload,
  onDeleteDownload,
}: {
  chapter: NovelAudioChapter;
  current: boolean;
  phase: string | null;
  downloaded: boolean;
  dlState?: { state: 'downloading' | 'done' | 'error'; percent: number; error?: string };
  onToggle: () => void;
  onDownload: () => void;
  onDeleteDownload: () => void;
}) {
  const { ED, styles } = useThemed();
  const isPlaying = current && phase === 'playing';
  const isLoading = current && phase === 'loading';
  const meta = [minutesLabel(chapter.duration_sec), shanghaiMMDD(chapter.created_at)].filter(Boolean).join(' · ');
  return (
    <View style={[styles.row, current && styles.rowCur]}>
      {current ? <View pointerEvents="none" style={styles.rowCurBar} /> : null}
      <Text style={[styles.idx, current && styles.idxCur]}>{chapter.chapter_no}</Text>
      <Pressable
        style={styles.rowMain}
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={`${isPlaying ? '暂停' : '播放'} ${chapter.title}`}
      >
        <Text style={[styles.chTitle, current && styles.chTitleCur]} numberOfLines={2}>
          {chapter.title}
        </Text>
        {meta ? <Text style={styles.chMeta}>{meta}</Text> : null}
      </Pressable>
      <Pressable
        style={({ pressed }) => [styles.dlBtn, pressed && { opacity: 0.55 }]}
        onPress={downloaded ? onDeleteDownload : onDownload}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={downloaded ? '删除本机音频' : '下载到本机'}
      >
        {dlState?.state === 'downloading' ? (
          <Text style={styles.dlPct}>{dlState.percent}%</Text>
        ) : downloaded ? (
          <Icon name="check" size={16} color={ED.sealMark} strokeWidth={1.8} />
        ) : (
          <Icon name="download" size={16} color={ED.ink3} strokeWidth={1.6} />
        )}
      </Pressable>
      <Pressable
        style={({ pressed }) => [
          styles.playBtn,
          current && styles.playBtnCur,
          pressed && { opacity: 0.8, transform: [{ scale: 0.94 }] },
        ]}
        onPress={onToggle}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={isPlaying ? '暂停' : '播放'}
      >
        {isLoading ? (
          <ActivityIndicator size="small" color={current ? ED.onSeal : ED.ink2} />
        ) : (
          <Icon name={isPlaying ? 'pause' : 'play'} size={13} color={current ? ED.onSeal : ED.ink2} strokeWidth={2} />
        )}
      </Pressable>
    </View>
  );
}

/** 底部迷你播放条（编辑式）：方形、纸白底、朱砂进度，播放 / 暂停 + 下一集 */
function EditorialMini({
  novel,
  snap,
  chapterNo,
  insetsBottom,
  onToggle,
  onNext,
}: {
  novel: NovelAudioNovel;
  snap: OnlineAudioSnapshot;
  chapterNo: number;
  insetsBottom: number;
  onToggle: () => void;
  onNext: () => void;
}) {
  const { ED, styles } = useThemed();
  const playing = snap.phase === 'playing';
  const loading = snap.phase === 'loading';
  const dur = snap.durationSec > 0 ? snap.durationSec : 0;
  const pct = dur > 0 ? Math.max(0, Math.min(100, (snap.positionSec / dur) * 100)) : 0;
  const pal = listenPalette(novel.id);
  const status = loading ? '正在加载' : playing ? '正在播放' : '已暂停';
  return (
    <View testID="listen-mini-editorial" style={[styles.mini, { paddingBottom: 12 + Math.max(insetsBottom, 0) }]}>
      <View style={[styles.miniCover, { backgroundColor: pal.bg }]}>
        <Text style={styles.miniCoverTxt}>听</Text>
      </View>
      <View style={styles.miniMain}>
        <Text style={styles.miniTitle} numberOfLines={1}>
          {snap.chapterTitle || snap.title}
        </Text>
        <Text style={styles.miniSub} numberOfLines={1}>
          {status} · 第 {chapterNo} 集 · {fmtClock(snap.positionSec)} / {fmtClock(dur)}
        </Text>
      </View>
      <Pressable
        style={({ pressed }) => [styles.miniPlay, pressed && { opacity: 0.85 }]}
        onPress={onToggle}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel={playing ? '暂停' : '继续播放'}
      >
        {loading ? (
          <ActivityIndicator size="small" color={ED.onInk} />
        ) : (
          <Icon name={playing ? 'pause' : 'play'} size={14} color={ED.onInk} strokeWidth={2} />
        )}
      </Pressable>
      <Pressable
        style={({ pressed }) => [styles.miniNext, pressed && { opacity: 0.6 }]}
        onPress={onNext}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel="下一集"
      >
        <Icon name="next" size={16} color={ED.ink2} strokeWidth={1.6} />
      </Pressable>
      <View pointerEvents="none" style={styles.miniTrack}>
        <View style={[styles.miniFill, { width: `${pct}%` }]} />
      </View>
    </View>
  );
}

/* ══════════════════════════════════════════════════════════════ */
/* 样式                                                             */
/* ══════════════════════════════════════════════════════════════ */

const coverShadow: object =
  Platform.OS === 'web'
    ? ({ boxShadow: '0 1px 0 rgba(0,0,0,0.05), 0 8px 14px -12px rgba(0,0,0,0.30)' } as object)
    : {
        shadowColor: '#000000',
        shadowOpacity: 0.18,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 4 },
        elevation: 2,
      };

const miniShadow: object =
  Platform.OS === 'web'
    ? ({ boxShadow: '0 -10px 24px -18px rgba(0,0,0,0.45)' } as object)
    : {
        shadowColor: '#000000',
        shadowOpacity: 0.2,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: -4 },
        elevation: 12,
      };

/** 主题化样式：纸质书色板随日间 / 深夜切换重建 */
function useThemed() {
  const ED = useEditorial();
  const styles = React.useMemo(() => makeStyles(ED), [ED]);
  return { ED, styles };
}

const makeStyles = (ED: EditorialPalette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: ED.paper },
  content: { paddingHorizontal: 20 },
  contentDesk: {
    width: '100%',
    maxWidth: DESK_MAX_W,
    alignSelf: 'center',
    paddingHorizontal: DESK_PAD_X,
  },

  /* 刊头 */
  mastRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 32,
    gap: 10,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  seal: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ED.seal,
    borderRadius: 1,
  },
  sealTxt: {
    fontFamily: fonts.serif,
    fontSize: 13,
    lineHeight: 22,
    fontWeight: '700',
    color: ED.onSeal,
    includeFontPadding: false,
  },
  brandName: {
    fontFamily: fonts.serif,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
    letterSpacing: 1.8,
    color: ED.ink,
  },
  syncDot: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  syncDotMark: { width: 4, height: 4, borderRadius: 2, backgroundColor: ED.ink3, opacity: 0.7 },
  syncTxt: { fontFamily: fonts.sans, fontSize: 11, lineHeight: 15, letterSpacing: 0.4, color: ED.ink3 },
  mastTitle: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: 16,
    marginTop: 7,
  },
  mastH1: {
    fontFamily: fonts.serif,
    fontSize: 34,
    lineHeight: 39,
    fontWeight: '700',
    letterSpacing: 0.2,
    color: ED.ink,
  },
  mastStats: { flexDirection: 'row', gap: 14, paddingBottom: 5, flexShrink: 0 },
  mastStat: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 16, color: ED.ink2 },
  mastStatNum: { fontFamily: fonts.serif, fontSize: 15, lineHeight: 18, fontWeight: '700', color: ED.ink, ...tabular },
  ruleDouble: { height: 5, marginTop: 12, position: 'relative' },
  ruleLine: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: ED.ink },

  /* 工具行 */
  tools: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 16,
  },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sealDot: { width: 5, height: 5, backgroundColor: ED.sealMark },
  kickerTxt: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
    letterSpacing: 1.5,
    color: ED.ink2,
  },
  hideBtn: {
    height: 34,
    paddingLeft: 9,
    paddingRight: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: ED.hairStrong,
    backgroundColor: ED.paperHi,
    borderRadius: 2,
  },
  hideBtnOn: { backgroundColor: ED.ink, borderColor: ED.ink },
  hideTxt: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    letterSpacing: 0.3,
    color: ED.ink,
  },
  hideTxtOn: { color: ED.onInk },

  /* 卷首：继续收听 */
  lead: { flexDirection: 'row', alignItems: 'flex-start', gap: 18, marginTop: 16 },
  leadDesk: {},
  leadCover: { width: 84, marginTop: 4, borderRadius: 2 },
  leadBody: { flex: 1, minWidth: 0 },
  leadTitle: {
    marginTop: 6,
    fontFamily: fonts.serif,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '700',
    letterSpacing: 0.1,
    color: ED.ink,
  },
  leadSub: {
    marginTop: 5,
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: ED.ink2,
  },
  leadProg: {
    marginTop: 9,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  progLabel: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 16, color: ED.ink2, ...tabular },
  progPct: {
    fontFamily: fonts.serif,
    fontSize: 20,
    lineHeight: 24,
    fontWeight: '700',
    color: ED.sealMark,
    ...tabular,
  },
  ptrack: { position: 'relative', height: 2, backgroundColor: ED.hair, marginTop: 7 },
  pfill: { height: 2, backgroundColor: ED.sealMark },
  ptick: {
    position: 'absolute',
    top: -3,
    width: 1,
    height: 8,
    marginLeft: -0.5,
    backgroundColor: ED.sealMark,
  },
  cta: {
    marginTop: 10,
    alignSelf: 'flex-start',
    height: 36,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: ED.ink,
    borderRadius: 2,
  },
  ctaPressed: { opacity: 0.85, transform: [{ scale: 0.985 }] },
  ctaTxt: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
    letterSpacing: 0.7,
    color: ED.onInk,
  },
  cut: { height: 1, backgroundColor: ED.hairStrong, opacity: 0.75, marginTop: 16 },

  /* 有声书架 */
  secHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 16,
  },
  secTitle: {
    fontFamily: fonts.serif,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: 0.3,
    color: ED.ink,
  },
  secCount: { fontFamily: fonts.serif, fontSize: 12, fontWeight: '600', color: ED.ink3, letterSpacing: 0.2 },
  secNote: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    color: ED.ink2,
    letterSpacing: 0.2,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 },

  /* 状态面板 */
  statePanel: {
    marginTop: 16,
    paddingVertical: 22,
    paddingHorizontal: 18,
    backgroundColor: ED.paperHi,
    borderWidth: 1,
    borderColor: ED.hair,
    borderTopWidth: 2,
    borderTopColor: ED.ink,
    borderRadius: 1,
  },
  stateTitle: {
    fontFamily: fonts.serif,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    color: ED.ink,
  },
  stateSub: {
    marginTop: 6,
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 19,
    color: ED.ink2,
  },
  stateBtn: {
    marginTop: 12,
    alignSelf: 'flex-start',
    height: 34,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ED.ink,
    borderRadius: 2,
  },
  stateBtnTxt: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
    letterSpacing: 0.6,
    color: ED.onInk,
  },

  /* 书封 */
  cover: {
    width: '100%',
    aspectRatio: 3 / 4.1,
    paddingTop: 12,
    paddingRight: 12,
    paddingBottom: 11,
    paddingLeft: 16,
    borderRadius: 2,
    justifyContent: 'space-between',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(248,245,236,0.14)',
    ...coverShadow,
  },
  coverMini: {
    paddingTop: 8,
    paddingRight: 7,
    paddingBottom: 7,
    paddingLeft: 12,
  },
  coverSpine: {
    position: 'absolute',
    left: 9,
    top: 10,
    bottom: 10,
    width: 1,
    backgroundColor: 'rgba(248,245,236,0.26)',
  },
  coverSpineMini: { left: 6, top: 7, bottom: 7 },
  coverTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  coverSeal: {
    width: 19,
    height: 19,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(248,245,236,0.55)',
    borderRadius: 1,
  },
  coverSealMini: { width: 15, height: 15 },
  coverSealTxt: {
    fontFamily: fonts.serif,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '700',
    includeFontPadding: false,
  },
  coverSealTxtMini: { fontSize: 10, lineHeight: 12 },
  coverKind: {
    fontFamily: fonts.sans,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 1.6,
    opacity: 0.72,
  },
  coverTitle: {
    fontFamily: fonts.serif,
    fontSize: 19,
    lineHeight: 27,
    fontWeight: '700',
    letterSpacing: 0.3,
    paddingRight: 2,
  },
  coverTitleMini: { fontSize: 11, lineHeight: 15, letterSpacing: 0 },
  coverFoot: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 8 },
  coverFootMini: { justifyContent: 'flex-end' },
  coverAuthor: { flexShrink: 1, fontFamily: fonts.sans, fontSize: 11, lineHeight: 15, opacity: 0.8 },
  coverEps: { fontFamily: fonts.sans, fontSize: 10.5, lineHeight: 14, opacity: 0.86, ...tabular },
  coverEpsMini: { fontSize: 10, lineHeight: 13 },

  /* 隐藏书名封面 */
  coverHidden: {
    width: '100%',
    aspectRatio: 3 / 4.1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    backgroundColor: ED.paper2,
    borderWidth: 1,
    borderColor: ED.hair,
    borderRadius: 2,
  },
  coverHiddenMini: { gap: 5 },
  hmKind: {
    position: 'absolute',
    left: 12,
    top: 11,
    fontFamily: fonts.sans,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 1.4,
    color: ED.ink3,
  },
  hmBox: {
    width: 46,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: ED.hairStrong,
    borderRadius: 1,
  },
  hmBoxMini: { width: 30, height: 30 },
  hmTxt: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 14,
    letterSpacing: 2.2,
    color: ED.ink3,
  },
  hmTxtMini: { fontSize: 10, letterSpacing: 1.2 },
  hmEps: {
    position: 'absolute',
    right: 12,
    bottom: 10,
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 14,
    opacity: 0.86,
    color: ED.ink3,
    ...tabular,
  },

  /* 书格文字 */
  bookTitle: {
    marginTop: 9,
    minHeight: 40,
    fontFamily: fonts.serif,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    color: ED.ink,
  },
  titleMasked: { marginTop: 9, height: 40, justifyContent: 'center' },
  titleMaskBar: { height: 13, width: '72%', backgroundColor: ED.hairStrong, borderRadius: 1 },
  bookMeta: {
    marginTop: 3,
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 15,
    color: ED.ink3,
    letterSpacing: 0.2,
  },
  bookFoot: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 16, marginTop: 6 },
  miniRule: { flex: 1, height: 1, backgroundColor: ED.hair, overflow: 'hidden' },
  miniRuleFill: { height: 1, backgroundColor: ED.sealMark },
  bookState: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 14,
    color: ED.ink3,
    letterSpacing: 0.2,
    ...tabular,
  },

  colophon: {
    marginTop: 22,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 10,
    lineHeight: 14,
    letterSpacing: 2,
    color: ED.ink3,
  },
  colophonDesk: { marginTop: 28 },
  tailNote: {
    marginTop: 4,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 18,
    color: ED.ink3,
  },

  /* 章节页 */
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingBottom: 8,
    backgroundColor: ED.paper,
    borderBottomWidth: 1,
    borderBottomColor: ED.hair,
  },
  backBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 2,
  },
  topbarTitle: {
    fontFamily: fonts.serif,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    letterSpacing: 1.4,
    color: ED.ink,
  },
  topbarMeta: {
    paddingRight: 20,
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 14,
    letterSpacing: 1,
    color: ED.ink3,
  },
  chContent: { paddingHorizontal: 20, paddingTop: 14 },
  chContentDesk: {
    width: '100%',
    maxWidth: 880,
    alignSelf: 'center',
    paddingHorizontal: DESK_PAD_X,
  },
  chero: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  cheroCover: { width: 76, flexShrink: 0, borderRadius: 2 },
  cheroMain: { flex: 1, minWidth: 0, paddingTop: 1 },
  cheroTitle: {
    fontFamily: fonts.serif,
    fontSize: 20,
    lineHeight: 27,
    fontWeight: '700',
    letterSpacing: 0.1,
    color: ED.ink,
  },
  cheroMeta: {
    marginTop: 5,
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    color: ED.ink2,
    letterSpacing: 0.1,
  },
  cheroDesc: {
    marginTop: 7,
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 19,
    color: ED.ink2,
  },
  chActions: { marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  textLink: {
    height: 32,
    paddingHorizontal: 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 1,
    borderBottomColor: ED.hairStrong,
  },
  textLinkTxt: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    letterSpacing: 0.3,
    color: ED.ink2,
  },
  sec2: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 15,
  },
  sec2Title: {
    fontFamily: fonts.serif,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: 0.3,
    color: ED.ink,
  },
  sec2Small: {
    fontFamily: fonts.serif,
    fontSize: 11.5,
    fontWeight: '600',
    color: ED.ink3,
  },
  sec2Count: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    color: ED.ink2,
    ...tabular,
  },
  tools2: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 9 },
  chip: {
    height: 30,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderColor: ED.hairStrong,
    backgroundColor: ED.paperHi,
    borderRadius: 2,
  },
  chipPressed: { opacity: 0.65, transform: [{ scale: 0.98 }] },
  chipTxt: { fontFamily: fonts.sans, fontSize: 11.5, lineHeight: 16, color: ED.ink2 },
  toolCount: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 15,
    color: ED.ink3,
    ...tabular,
  },
  list: { marginTop: 6, marginHorizontal: -20 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 58,
    paddingTop: 8,
    paddingBottom: 8,
    paddingLeft: 14,
    paddingRight: 20,
    borderBottomWidth: 1,
    borderBottomColor: ED.hair,
    position: 'relative',
  },
  rowCur: { backgroundColor: ED.sealSoft },
  rowCurBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 2, backgroundColor: ED.sealMark },
  idx: {
    width: 24,
    flexShrink: 0,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    color: ED.ink3,
    ...tabular,
  },
  idxCur: { color: ED.sealMark, fontWeight: '700' },
  rowMain: {
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 3,
    paddingHorizontal: 4,
    borderRadius: 2,
  },
  chTitle: {
    fontFamily: fonts.serif,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: '600',
    color: ED.ink,
  },
  chTitleCur: { color: ED.sealDeep, fontWeight: '700' },
  chMeta: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 15,
    color: ED.ink3,
    ...tabular,
  },
  dlBtn: {
    width: 32,
    height: 32,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 2,
  },
  dlPct: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 12,
    color: ED.sealMark,
    ...tabular,
  },
  playBtn: {
    width: 32,
    height: 32,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 2,
    borderWidth: 1,
    borderColor: ED.hairStrong,
    backgroundColor: ED.paperHi,
  },
  playBtnCur: { backgroundColor: ED.seal, borderColor: ED.seal },
  chFoot: {
    paddingTop: 16,
    paddingHorizontal: 8,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 16,
    color: ED.ink3,
  },

  /* 底部迷你播放条 */
  mini: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 35,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingTop: 9,
    paddingLeft: 20,
    paddingRight: 14,
    backgroundColor: ED.paperHi,
    borderTopWidth: 1,
    borderTopColor: ED.hairStrong,
    ...miniShadow,
  },
  miniCover: {
    width: 34,
    height: 44,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 1,
    borderWidth: 1,
    borderColor: 'rgba(248,245,236,0.18)',
  },
  miniCoverTxt: {
    fontFamily: fonts.serif,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '700',
    color: '#F8F5EC',
  },
  miniMain: { flex: 1, minWidth: 0 },
  miniTitle: {
    fontFamily: fonts.serif,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '700',
    color: ED.ink,
  },
  miniSub: {
    marginTop: 2,
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 14,
    color: ED.ink3,
    ...tabular,
  },
  miniPlay: {
    width: 34,
    height: 34,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 2,
    backgroundColor: ED.ink,
  },
  miniNext: {
    width: 30,
    height: 34,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 2,
  },
  miniTrack: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, backgroundColor: ED.hair },
  miniFill: { height: 2, backgroundColor: ED.sealMark },
});