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
import { fonts, tabular, type Palette } from '../theme';
import { DESK_MAX_W, DESK_PAD_X } from '../layout';
import { usePalette } from '../display';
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
 * 听书 Tab · 老版 UI（经典纸面）：
 * 画布 #F4F2ED、纸面白卡、琥珀强调、无衬线字；听书馆书架（白卡「继续收听」+ 两列白卡书墙 + 隐藏书名）
 * 与章节列表页（白卡列表 + 悬浮迷你播放条）沿用经典版的圆角与投影语言。
 */
export function ListenClassic(props: ListenUIProps) {
  const { colors, styles } = useThemed();
  if (props.activeNovel) return <ClassicChapters {...props} novel={props.activeNovel} />;
  return <ClassicShelf {...props} />;
}

/* ══════════════════════════════════════════════════════════════ */
/* 听书馆 · 书架                                                    */
/* ══════════════════════════════════════════════════════════════ */

function ClassicShelf({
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
  const { colors, styles } = useThemed();
  const pagePad = desktop ? DESK_PAD_X : 20;
  const panelPad = 14;
  const cols = desktop ? (layoutWidth >= 1120 ? 7 : 6) : 2;
  const gap = desktop ? 16 : 12;
  // 面板有 0.75pt 描边（左右共占 ~2），扣掉描边宽度，两张书格才不会在边界处换行
  const colW = Math.max(
    110,
    Math.floor((layoutWidth - pagePad * 2 - panelPad * 2 - gap * (cols - 1) - 2) / cols)
  );

  const showGrid = novels.length > 0;
  const showLoading = listLoading && !showGrid;
  const showError = !listLoading && !!listError && !showGrid;
  const showEmpty = !listLoading && !listError && !showGrid;

  const pct = cont ? Math.round(cont.ratio * 100) : 0;

  return (
    <View style={styles.root}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.content,
          desktop && styles.contentDesk,
          {
            paddingTop: desktop ? 28 : insetsTop + 8,
            paddingBottom: (desktop ? 72 : 128) + Math.max(insetsBottom, 0),
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <Rise delay={40} distance={8} duration={380}>
          <View style={styles.top}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.h1} accessibilityRole="header">
                听书馆
              </Text>
              <Text style={styles.sub} numberOfLines={1}>
                共 {novels.length} 本有声书 · {totalEpisodes} 集
              </Text>
            </View>
            <Pressable
              testID="listen-hide-toggle"
              style={({ pressed }) => [
                styles.hideBtn,
                hideTitles && styles.hideBtnOn,
                pressed && { opacity: 0.85, transform: [{ scale: 0.97 }] },
              ]}
              onPress={onToggleHide}
              accessibilityRole="button"
              accessibilityState={{ selected: hideTitles }}
              accessibilityLabel={hideTitles ? '显示全部书名' : '隐藏全部书名'}
            >
              <Icon name={hideTitles ? 'eye' : 'eyeOff'} size={16} color={hideTitles ? colors.cream : colors.ink} strokeWidth={1.7} />
              <Text style={[styles.hideTxt, hideTitles && styles.hideTxtOn]}>
                {hideTitles ? '显示书名' : '隐藏书名'}
              </Text>
            </Pressable>
          </View>
        </Rise>

        {/* 卷首白卡：继续收听 */}
        {cont ? (
          <Rise delay={110} distance={8} duration={420}>
            <View style={styles.hero}>
              <Pressable
                style={({ pressed }) => [styles.heroCover, pressed && { opacity: 0.9, transform: [{ scale: 0.985 }] }]}
                onPress={() => onContinue(cont.novel)}
                accessibilityRole="button"
                accessibilityLabel={`继续收听 ${cont.pg.chapterTitle || cont.novel.title}`}
              >
                {hideTitles ? (
                  <ClCoverHidden count={cont.novel.chapter_count} mini />
                ) : (
                  <ClCover novel={cont.novel} mini />
                )}
              </Pressable>
              <View style={styles.heroMain}>
                <Text style={styles.heroLabel}>继续收听</Text>
                <Text style={styles.heroTitle} numberOfLines={2}>
                  {cont.pg.chapterTitle || '继续收听'}
                </Text>
                <Text style={styles.heroSub} numberOfLines={1}>
                  《{hideTitles ? '书名已隐藏' : cont.novel.title}》· {cont.novel.author || '佚名'}
                </Text>
                <View style={styles.heroProg}>
                  <View style={styles.ptrack}>
                    <View style={[styles.pfill, { width: `${Math.max(3, pct)}%` }]} />
                    <View style={[styles.pknob, { left: `${pct}%` }]} />
                  </View>
                  <Text style={styles.ppct}>{pct}%</Text>
                </View>
                <View style={styles.heroFoot}>
                  <Text style={styles.heroNote} numberOfLines={1}>
                    第 {cont.pg.chapterNo} / {cont.novel.chapter_count || 0} 集 · 已听至 {fmtClock(cont.pos)}
                  </Text>
                  <Pressable
                    style={({ pressed }) => [styles.heroGo, pressed && { opacity: 0.6 }]}
                    onPress={() => onContinue(cont.novel)}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="继续收听"
                  >
                    <Text style={styles.heroGoTxt}>继续</Text>
                    <Icon name="chevron" size={13} color={colors.tint} strokeWidth={2} />
                  </Pressable>
                </View>
              </View>
            </View>
          </Rise>
        ) : null}

        <Rise delay={180} distance={8} duration={420}>
          <View style={styles.sec}>
            <Text style={styles.secTitle}>有声书架 · {novels.length}</Text>
            <Text style={styles.secNote}>最近更新 ↓</Text>
          </View>

          {showLoading ? (
            <ClState title="正在获取听书列表…" sub="正在从在线听书服务读取有声书架。" loading />
          ) : showError ? (
            <ClState title="听书书架加载失败" sub={listError || ''} onRetry={onReloadList} retryLabel="重试" />
          ) : showEmpty ? (
            <ClState title="书库暂时是空的" sub="在线听书服务还没有收录有声书，稍后再来看看。" onRetry={onReloadList} retryLabel="刷新看看" />
          ) : (
            <View style={[styles.panel, { columnGap: gap, rowGap: 16 }]}>
              {novels.map((n, i) => (
                <ClBook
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

        <Text style={styles.footnote}>音频由在线听书服务提供 · 书目、章节与音频实时读取接口</Text>
      </ScrollView>
    </View>
  );
}

/** 加载 / 失败 / 空态：白卡说明面板 */
function ClState({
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
  const { colors, styles } = useThemed();
  return (
    <View style={styles.statePanel}>
      {loading ? <ActivityIndicator color={colors.tint} style={{ alignSelf: 'flex-start', marginBottom: 10 }} /> : null}
      <Text style={styles.stateTitle}>{title}</Text>
      {sub ? <Text style={styles.stateSub}>{sub}</Text> : null}
      {onRetry ? (
        <Pressable
          style={({ pressed }) => [styles.stateBtn, pressed && { opacity: 0.85 }]}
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

/** 白卡书格：封面 + 两行书名 + 作者·更新时间 + 迷你进度 */
function ClBook({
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
  const { colors, styles } = useThemed();
  const { scale, onPressIn, onPressOut } = usePressScale(0.985);
  const pg: ListenProgress | undefined = progress[String(novel.id)];
  const pct = pg ? Math.round(Math.max(0, Math.min(1, pg.ratio || 0)) * 100) : 0;
  const date = shanghaiMMDD(novel.updated_at);
  const meta = [novel.author || '佚名', date ? `${date} 更新` : ''].filter(Boolean).join(' · ');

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
          {hideTitles ? <ClCoverHidden count={novel.chapter_count} /> : <ClCover novel={novel} />}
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
              <View style={[styles.miniRuleFill, { width: `${pct}%` }]} />
            </View>
            <Text style={styles.bookState} numberOfLines={1}>
              {pct > 0 ? `已听 ${pct}%` : '未听'}
            </Text>
          </View>
        </Pressable>
      </Animated.View>
    </Rise>
  );
}

/** 经典书封：书皮色渐变 + 左上耳机圆标 + 书名 / 作者 / 集数 */
function ClCover({ novel, mini = false }: { novel: NovelAudioNovel; mini?: boolean }) {
  const { colors, styles } = useThemed();
  const p = listenPalette(novel.id);
  return (
    <LinearGradient
      colors={[p.bg, p.deep]}
      start={{ x: 0.04, y: 0 }}
      end={{ x: 0.96, y: 1 }}
      style={[styles.cover, mini && styles.coverMini]}
    >
      {mini ? null : (
        <View style={styles.coverTop}>
          <View style={styles.coverIc}>
            <Icon name="headphones" size={13} color={p.fg} strokeWidth={1.6} />
          </View>
          <Text style={[styles.coverKind, { color: p.fg }]}>有声书</Text>
        </View>
      )}
      <Text style={[styles.coverTitle, mini && styles.coverTitleMini, { color: p.fg }]} numberOfLines={4}>
        {novel.title}
      </Text>
      <View style={[styles.coverFoot, mini && styles.coverFootMini]}>
        {mini ? null : (
          <Text style={[styles.coverAuthor, { color: p.fg }]} numberOfLines={1}>
            {novel.author || '佚名'}
          </Text>
        )}
        <Text style={[styles.coverEps, mini && styles.coverEpsMini, { color: p.fg }]}>
          {novel.chapter_count || 0} 集
        </Text>
      </View>
    </LinearGradient>
  );
}

/** 隐藏书名态的封面：灰底圆角 + 耳机圆标 + 「书名已隐藏」 */
function ClCoverHidden({ mini = false }: { count?: number; mini?: boolean }) {
  const { colors, styles } = useThemed();
  return (
    <View style={[styles.coverHidden, mini && styles.coverHiddenMini]}>
      <View style={[styles.hmBox, mini && styles.hmBoxMini]}>
        <Icon name="headphones" size={mini ? 16 : 20} color={colors.ink3} strokeWidth={1.5} />
      </View>
      {mini ? null : <Text style={styles.hmTxt}>书名已隐藏</Text>}
    </View>
  );
}

/* ══════════════════════════════════════════════════════════════ */
/* 听书馆 · 章节列表页（全屏视图）                                   */
/* ══════════════════════════════════════════════════════════════ */

function ClassicChapters({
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
  onMiniStop,
  onlineRate,
  onOnlineRateChange,
}: ListenUIProps & { novel: NovelAudioNovel }) {
  const { colors, styles } = useThemed();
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
      {/* 顶栏：圆形返回 · 听书馆（桌面端与 880 宽正文列对齐居中） */}
      <View style={[styles.topbar, desktop && styles.topbarDesk, { paddingTop: insetsTop + 6 }]}>
        <Pressable
          testID="listen-chapters-back"
          style={({ pressed }) => [styles.circle, pressed && { opacity: 0.7, transform: [{ scale: 0.97 }] }]}
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="返回听书馆"
        >
          <Icon name="back" size={18} color={colors.ink} strokeWidth={1.7} />
        </Pressable>
        <Pressable
          style={({ pressed }) => [styles.crumb, pressed && { opacity: 0.6 }]}
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel="返回听书馆"
        >
          <Text style={styles.crumbTxt}>听书馆</Text>
        </Pressable>
      </View>

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.chContent,
          desktop && styles.chContentDesk,
          { paddingBottom: (desktop ? 96 : 104) + Math.max(insetsBottom, 0) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* 卷首：封面 + 题名 + 作者 / 集数 / 约时长 / 更新时间 + 简介 */}
        <View style={styles.chero}>
          <View style={styles.cheroCover}>
            <ClCover novel={novel} mini />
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

        {/* 主按钮：琥珀实底，暂停播放 / 继续收听 / 从第 1 集开始听 */}
        <Pressable
          style={({ pressed }) => [styles.cta, !items.length && { opacity: 0.5 }, pressed && styles.ctaPressed]}
          onPress={() => onCta(novel)}
          disabled={!items.length}
          accessibilityRole="button"
          accessibilityLabel={cta.label}
        >
          <Icon name={playing ? 'pause' : 'play'} size={13} color={colors.cream} strokeWidth={2} />
          <Text style={styles.ctaTxt}>{cta.label}</Text>
        </Pressable>

        <View style={styles.sec2}>
          <Text style={styles.sec2Title}>章节目录 · {total} 集</Text>
          <Text style={styles.sec2Count}>
            可听 {availableCount}/{total} 集
          </Text>
        </View>

        {/* 工具条：排序 · 全部下载 / 停止下载 */}
        <View style={styles.tools2}>
          <Pressable
            style={({ pressed }) => [styles.chip, pressed && styles.chipPressed]}
            onPress={onToggleSort}
            accessibilityRole="button"
            accessibilityLabel="切换排序"
          >
            <Icon name="sort" size={14} color={colors.ink2} strokeWidth={1.6} />
            <Text style={styles.chipTxt}>{asc ? '从旧到新' : '从新到旧'}</Text>
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable
            style={({ pressed }) => [styles.chip, !items.length && { opacity: 0.4 }, pressed && styles.chipPressed]}
            onPress={onToggleDownloadAll}
            disabled={!items.length}
            accessibilityRole="button"
            accessibilityLabel={batchRunning ? '停止下载' : '全部下载'}
          >
            <Icon name={batchRunning ? 'close' : 'download'} size={14} color={colors.ink2} strokeWidth={1.6} />
            <Text style={styles.chipTxt}>{batchRunning ? '停止下载' : '全部下载'}</Text>
          </Pressable>
        </View>

        {/* 整体播放倍速：所有在线集共用一档，跨集 / 锁屏 / 回阅读器保持一致 */}
        <View style={{ marginTop: 12, marginBottom: 4, paddingHorizontal: 2 }}>
          <AudioRateControl
            rate={onlineRate}
            onChange={onOnlineRateChange}
            palette={colors}
            testIDPrefix="listen-rate-online"
          />
        </View>

        {loading && !items.length ? (
          <View style={{ marginTop: 8, paddingHorizontal: 4 }}>
            <ClState title="正在获取章节…" sub="正在从在线听书服务读取章节列表。" loading />
          </View>
        ) : error && !items.length ? (
          <View style={{ marginTop: 8, paddingHorizontal: 4 }}>
            <ClState
              title="章节加载失败"
              sub="请检查网络后返回重试。"
              onRetry={() => onRetryChapters(novel)}
              retryLabel="重试"
            />
          </View>
        ) : (
          <View style={styles.listPanel}>
            {ordered.map((ch, i) => (
              <ClRow
                key={ch.id}
                chapter={ch}
                last={i === ordered.length - 1}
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

        <Text style={styles.chFoot}>音频由在线听书服务提供 · 置灰章节暂无音频 · 下载后可在无网络时离线收听</Text>
      </ScrollView>

      {cur ? (
        <ClassicMini
          novel={novel}
          snap={cur}
          insetsBottom={insetsBottom}
          onToggle={onMiniToggle}
          onStop={onMiniStop}
        />
      ) : null}
    </View>
  );
}

function ClRow({
  chapter,
  last,
  current,
  phase,
  downloaded,
  dlState,
  onToggle,
  onDownload,
  onDeleteDownload,
}: {
  chapter: NovelAudioChapter;
  last: boolean;
  current: boolean;
  phase: string | null;
  downloaded: boolean;
  dlState?: { state: 'downloading' | 'done' | 'error'; percent: number; error?: string };
  onToggle: () => void;
  onDownload: () => void;
  onDeleteDownload: () => void;
}) {
  const { colors, styles } = useThemed();
  const isPlaying = current && phase === 'playing';
  const isLoading = current && phase === 'loading';
  const meta = [minutesLabel(chapter.duration_sec), shanghaiMMDD(chapter.created_at)].filter(Boolean).join(' · ');
  return (
    <View style={[styles.row, last && styles.rowLast, current && styles.rowCur]}>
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
          <Icon name="check" size={16} color={colors.tint} strokeWidth={1.8} />
        ) : (
          <Icon name="download" size={16} color={colors.ink2} strokeWidth={1.6} />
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
          <ActivityIndicator size="small" color={current ? colors.cream : colors.ink2} />
        ) : (
          <Icon name={isPlaying ? 'pause' : 'play'} size={13} color={current ? colors.cream : colors.ink2} strokeWidth={2} />
        )}
      </Pressable>
    </View>
  );
}

/** 底部悬浮迷你播放条（经典）：白卡圆角、琥珀耳机圆标、播放 / 暂停 + 停止 */
function ClassicMini({
  novel,
  snap,
  insetsBottom,
  onToggle,
  onStop,
}: {
  novel: NovelAudioNovel;
  snap: OnlineAudioSnapshot;
  insetsBottom: number;
  onToggle: () => void;
  onStop: () => void;
}) {
  const { colors, styles } = useThemed();
  const playing = snap.phase === 'playing';
  const loading = snap.phase === 'loading';
  const dur = snap.durationSec > 0 ? snap.durationSec : 0;
  const pct = dur > 0 ? Math.max(0, Math.min(100, (snap.positionSec / dur) * 100)) : 0;
  const status = loading ? '正在加载' : playing ? '正在播放' : '已暂停';
  return (
    <View testID="listen-mini-classic" style={[styles.mini, { bottom: 16 + Math.max(insetsBottom, 0) }]}>
      <View style={styles.miniIc}>
        <Icon name="headphones" size={17} color={colors.tint} strokeWidth={1.6} />
      </View>
      <View style={styles.miniMain}>
        <Text style={styles.miniTitle} numberOfLines={1}>
          {snap.chapterTitle || snap.title}
        </Text>
        <Text style={styles.miniSub} numberOfLines={1}>
          {status} · {fmtClock(snap.positionSec)}/{fmtClock(dur)} · {novel.title}
        </Text>
      </View>
      <Pressable
        style={({ pressed }) => [styles.miniBtn, pressed && { opacity: 0.6 }]}
        onPress={onToggle}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel={playing ? '暂停' : '继续播放'}
      >
        {loading ? (
          <ActivityIndicator size="small" color={colors.ink} />
        ) : (
          <Icon name={playing ? 'pause' : 'play'} size={18} color={colors.ink} strokeWidth={2} />
        )}
      </Pressable>
      <Pressable
        style={({ pressed }) => [styles.miniBtnDim, pressed && { opacity: 0.6 }]}
        onPress={onStop}
        hitSlop={4}
        accessibilityRole="button"
        accessibilityLabel="停止播放"
      >
        <Icon name="close" size={17} color={colors.ink2} strokeWidth={1.7} />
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

const cardShadow: object =
  Platform.OS === 'web'
    ? ({ boxShadow: '0 1px 2px rgba(26,25,22,0.04), 0 8px 20px -6px rgba(26,25,22,0.08)' } as object)
    : {
        shadowColor: '#1A1916',
        shadowOpacity: 0.08,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
        elevation: 2,
      };

const coverShadow: object =
  Platform.OS === 'web'
    ? ({ boxShadow: '0 1px 2px rgba(18,20,24,0.06), 0 10px 18px -10px rgba(18,20,24,0.35)' } as object)
    : {
        shadowColor: '#121418',
        shadowOpacity: 0.25,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 5 },
        elevation: 3,
      };

const miniShadow: object =
  Platform.OS === 'web'
    ? ({ boxShadow: '0 5px 16px rgba(26,25,22,0.12)' } as object)
    : {
        shadowColor: '#1A1916',
        shadowOpacity: 0.14,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 5 },
        elevation: 10,
      };

/** 主题化样式：色板随日间 / 深夜切换重建 */
function useThemed() {
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  content: { paddingHorizontal: 20 },
  contentDesk: {
    width: '100%',
    maxWidth: DESK_MAX_W,
    alignSelf: 'center',
    paddingHorizontal: DESK_PAD_X,
  },

  /* 顶部：标题 + 隐藏书名按钮 */
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  h1: {
    fontFamily: fonts.sans,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '700',
    letterSpacing: -0.4,
    color: colors.ink,
  },
  sub: { marginTop: 2, fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 17, color: colors.ink2 },
  hideBtn: {
    flexShrink: 0,
    height: 40,
    paddingLeft: 11,
    paddingRight: 13,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.hairline,
  },
  hideBtnOn: { backgroundColor: colors.tint, borderColor: colors.tint },
  hideTxt: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.ink,
  },
  hideTxtOn: { color: colors.cream },

  /* 卷首白卡：继续收听 */
  hero: {
    marginTop: 10,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 14,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.rim,
    borderRadius: 16,
    ...cardShadow,
  },
  heroCover: { width: 76, flexShrink: 0, borderRadius: 8 },
  heroMain: { flex: 1, minWidth: 0 },
  heroLabel: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    color: colors.ink2,
    letterSpacing: 0.2,
  },
  heroTitle: {
    marginTop: 3,
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '700',
    color: colors.ink,
  },
  heroSub: {
    marginTop: 4,
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    color: colors.ink2,
  },
  heroProg: { marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 9 },
  ptrack: { position: 'relative', flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.well },
  pfill: { height: 4, borderRadius: 2, backgroundColor: colors.tint },
  pknob: {
    position: 'absolute',
    top: -3.5,
    width: 11,
    height: 11,
    marginLeft: -5.5,
    borderRadius: 5.5,
    backgroundColor: colors.glass,
    borderWidth: 2,
    borderColor: colors.tint,
  },
  ppct: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    color: colors.ink,
    ...tabular,
  },
  heroFoot: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heroNote: {
    flex: 1,
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    color: colors.ink2,
    ...tabular,
  },
  heroGo: { flexShrink: 0, minHeight: 30, flexDirection: 'row', alignItems: 'center', gap: 2 },
  heroGoTxt: { fontFamily: fonts.sans, fontSize: 13.5, lineHeight: 18, fontWeight: '700', color: colors.tint },

  /* 分区标题 */
  sec: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 10,
  },
  secTitle: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
    color: colors.ink2,
  },
  secNote: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, color: colors.ink3 },

  /* 状态面板 */
  statePanel: {
    marginTop: 10,
    paddingVertical: 18,
    paddingHorizontal: 16,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.rim,
    borderRadius: 16,
    ...cardShadow,
  },
  stateTitle: {
    fontFamily: fonts.sans,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
    color: colors.ink,
  },
  stateSub: {
    marginTop: 6,
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.ink2,
  },
  stateBtn: {
    marginTop: 12,
    alignSelf: 'flex-start',
    height: 34,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    backgroundColor: colors.tint,
  },
  stateBtnTxt: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.cream,
  },

  /* 白卡书墙 */
  panel: {
    marginTop: 10,
    padding: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.rim,
    borderRadius: 16,
    ...cardShadow,
  },

  /* 经典书封 */
  cover: {
    width: '100%',
    aspectRatio: 3 / 4.1,
    paddingTop: 11,
    paddingRight: 11,
    paddingBottom: 10,
    paddingLeft: 11,
    borderRadius: 10,
    justifyContent: 'space-between',
    overflow: 'hidden',
    ...coverShadow,
  },
  coverMini: {
    borderRadius: 8,
    paddingTop: 8,
    paddingRight: 7,
    paddingBottom: 7,
    paddingLeft: 7,
  },
  coverTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  coverIc: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.15)',
  },
  coverKind: {
    fontFamily: fonts.sans,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 1,
    opacity: 0.78,
  },
  coverTitle: {
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 24,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  coverTitleMini: { fontSize: 11.5, lineHeight: 16 },
  coverFoot: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 6 },
  coverFootMini: { justifyContent: 'flex-end' },
  coverAuthor: { flexShrink: 1, fontFamily: fonts.sans, fontSize: 11, lineHeight: 15, opacity: 0.8 },
  coverEps: { fontFamily: fonts.sans, fontSize: 10, lineHeight: 14, opacity: 0.88, ...tabular },
  coverEpsMini: { fontSize: 10, lineHeight: 13 },

  /* 隐藏书名封面 */
  coverHidden: {
    width: '100%',
    aspectRatio: 3 / 4.1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.well,
    borderWidth: 1,
    borderColor: colors.hairline,
    borderRadius: 10,
  },
  coverHiddenMini: { gap: 4, borderRadius: 8 },
  hmBox: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.well,
  },
  hmBoxMini: { width: 30, height: 30, borderRadius: 15 },
  hmTxt: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 15,
    letterSpacing: 1.2,
    color: colors.ink3,
  },

  /* 书格文字 */
  bookTitle: {
    marginTop: 8,
    minHeight: 40,
    fontFamily: fonts.sans,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    color: colors.ink,
  },
  titleMasked: { marginTop: 8, height: 40, justifyContent: 'center' },
  titleMaskBar: { width: '70%', height: 14, borderRadius: 7, backgroundColor: colors.hairline },
  bookMeta: {
    marginTop: 3,
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    color: colors.ink2,
  },
  bookFoot: { marginTop: 7, flexDirection: 'row', alignItems: 'center', gap: 7, height: 15 },
  miniRule: { flex: 1, height: 2, borderRadius: 1, backgroundColor: colors.well, overflow: 'hidden' },
  miniRuleFill: { height: 2, borderRadius: 1, backgroundColor: colors.tint },
  bookState: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 14,
    color: colors.ink3,
    ...tabular,
  },

  footnote: {
    marginTop: 18,
    paddingHorizontal: 8,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 17,
    color: colors.ink2,
  },

  /* 章节页 */
  topbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingBottom: 8,
    paddingRight: 16,
    backgroundColor: colors.canvas,
  },
  topbarDesk: { width: '100%', maxWidth: 880, alignSelf: 'center' },
  circle: {
    width: 40,
    height: 40,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.hairline,
  },
  crumb: { minHeight: 36, paddingHorizontal: 6, justifyContent: 'center' },
  crumbTxt: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '500',
    color: colors.ink2,
  },
  chContent: { paddingHorizontal: 20, paddingTop: 12 },
  chContentDesk: {
    width: '100%',
    maxWidth: 880,
    alignSelf: 'center',
    paddingHorizontal: DESK_PAD_X,
  },
  chero: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  cheroCover: { width: 72, flexShrink: 0, borderRadius: 8 },
  cheroMain: { flex: 1, minWidth: 0 },
  cheroTitle: {
    fontFamily: fonts.sans,
    fontSize: 19,
    lineHeight: 26,
    fontWeight: '700',
    color: colors.ink,
  },
  cheroMeta: { marginTop: 4, fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, color: colors.ink2 },
  cheroDesc: { marginTop: 6, fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 19, color: colors.ink2 },
  cta: {
    marginTop: 12,
    alignSelf: 'flex-start',
    height: 42,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: 12,
    backgroundColor: colors.tint,
  },
  ctaPressed: { opacity: 0.88, transform: [{ scale: 0.985 }] },
  ctaTxt: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.cream,
  },
  sec2: {
    marginTop: 18,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 10,
  },
  sec2Title: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '600',
    color: colors.ink2,
  },
  sec2Count: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    color: colors.ink3,
    ...tabular,
  },
  tools2: { marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: {
    height: 30,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 10,
    backgroundColor: colors.well,
  },
  chipPressed: { opacity: 0.65, transform: [{ scale: 0.98 }] },
  chipTxt: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 16, color: colors.ink2 },
  listPanel: {
    marginTop: 8,
    paddingTop: 4,
    paddingBottom: 4,
    paddingHorizontal: 10,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.rim,
    borderRadius: 16,
    ...cardShadow,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 58,
    paddingVertical: 8,
    paddingHorizontal: 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.hairline,
    borderRadius: 10,
  },
  rowLast: { borderBottomColor: 'transparent' },
  rowCur: {
    backgroundColor: colors.amberWash,
    borderBottomColor: 'transparent',
    paddingLeft: 6,
    paddingRight: 4,
  },
  idx: {
    width: 24,
    flexShrink: 0,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    color: colors.ink2,
    ...tabular,
  },
  idxCur: { color: colors.tint, fontWeight: '600' },
  rowMain: {
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 3,
    paddingHorizontal: 2,
  },
  chTitle: {
    fontFamily: fonts.sans,
    fontSize: 14.5,
    lineHeight: 20,
    color: colors.ink,
  },
  chTitleCur: { color: colors.tint, fontWeight: '600' },
  chMeta: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 15,
    color: colors.ink2,
    ...tabular,
  },
  dlBtn: {
    width: 32,
    height: 32,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
  },
  dlPct: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 12,
    color: colors.tint,
    ...tabular,
  },
  playBtn: {
    width: 32,
    height: 32,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    backgroundColor: colors.well,
  },
  playBtnCur: { backgroundColor: colors.tint },
  chFoot: {
    paddingTop: 12,
    paddingHorizontal: 8,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 16,
    color: colors.ink2,
  },

  /* 悬浮迷你播放条 */
  mini: {
    position: 'absolute',
    left: 16,
    right: 16,
    zIndex: 35,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 58,
    paddingTop: 8,
    paddingRight: 6,
    paddingBottom: 10,
    paddingLeft: 10,
    overflow: 'hidden',
    borderRadius: 16,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.rim,
    ...miniShadow,
  },
  miniIc: {
    width: 36,
    height: 36,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
    backgroundColor: colors.well,
  },
  miniMain: { flex: 1, minWidth: 0, paddingVertical: 4 },
  miniTitle: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.ink,
  },
  miniSub: {
    marginTop: 1,
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 15,
    color: colors.ink2,
    ...tabular,
  },
  miniBtn: {
    width: 36,
    height: 36,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
  },
  miniBtnDim: {
    width: 32,
    height: 36,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 18,
  },
  miniTrack: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, backgroundColor: colors.well },
  miniFill: { height: 2, backgroundColor: colors.tint },
});