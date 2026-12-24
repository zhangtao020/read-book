import React, { useMemo, useRef, useState } from 'react';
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
import { Cover } from '../components/Cover';
import { Icon } from '../components/Icon';
import { Rise, usePressScale } from '../motion';
import { useShiftyNumber } from '../anim/useShiftyNumber';
import { fonts, shelfSpace, tabular } from '../theme';
import { DESK_MAX_W, DESK_PAD_X } from '../layout';
import type { EditorialPalette } from '../editorialTheme';
import { useEditorial } from '../display';
import { downloadStageText } from '../books/downloadStatus';
import type { DownloadProgress } from '../books/download';
import type { Book, Folder } from '../types';

type Props = {
  shelf: Book[];
  folders: Folder[];
  visibleBooks: Book[];
  current?: Book;
  pct: number;
  started: boolean;
  currentPending: boolean;
  done: number;
  bridgeOk: boolean;
  desktop: boolean;
  layoutWidth: number;
  insetsTop: number;
  insetsBottom: number;
  fullscreen: boolean;
  importing: boolean;
  localReady: Record<string, boolean>;
  exportingId: string | null;
  downloadProgress: Record<string, DownloadProgress>;
  onFullscreen: () => void;
  onImport: () => void;
  onSearch: () => void;
  onOpenBook: (id: string) => void;
  onOpenCurrent: () => void;
  onNewFolder: () => void;
  onOpenFolder: (folder: Folder) => void;
  onDownload: (book: Book) => void;
  onBookActions: (book: Book) => void;
};

const HAIR = 1;

/**
 * 书架首页 · 编辑式纸面（偶数日 A/B 新版）
 * 一册摊开的旧书 / 馆藏书目卡：纸面、衬线铅字、唯一朱砂印。
 * 只负责展示与点击回调；数据、文件夹弹层、下载与音频浮标仍由 ShelfScreen 管。
 */
/** 连续阅读卡书名最多 11 个字，超出以省略号收尾，保持单行节奏 */
function clipTitle(title: string): string {
  const chars = Array.from(title);
  return chars.length > 11 ? chars.slice(0, 11).join('') + '…' : title;
}

export function ShelfEditorial({
  shelf,
  folders,
  visibleBooks,
  current,
  pct,
  started,
  currentPending,
  done,
  bridgeOk,
  desktop,
  layoutWidth,
  insetsTop,
  insetsBottom,
  fullscreen,
  importing,
  localReady,
  exportingId,
  downloadProgress,
  onFullscreen,
  onImport,
  onSearch,
  onOpenBook,
  onOpenCurrent,
  onNewFolder,
  onOpenFolder,
  onDownload,
  onBookActions,
}: Props) {
  const { ED, styles } = useThemed();
  const [sortByTitle, setSortByTitle] = useState(false);

  const books = useMemo(() => {
    const list = visibleBooks.slice();
    if (sortByTitle) list.sort((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'));
    return list;
  }, [visibleBooks, sortByTitle]);

  const cols = desktop ? (layoutWidth >= 1120 ? 7 : 6) : 3;
  const pagePad = desktop ? DESK_PAD_X : 20;
  const gap = desktop ? 16 : 14;
  const colW = Math.max(
    72,
    Math.floor((layoutWidth - pagePad * 2 - gap * (cols - 1)) / cols)
  );

  const shownPct = useShiftyNumber(pct, {
    duration: 720,
    from: 0,
  });

  const heroLabel = currentPending ? '下载' : started ? '接着读' : '开始读';

  const isEmptyShelf = shelf.length === 0;

  return (
    <View style={styles.root}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={[
          styles.content,
          desktop && styles.contentDesk,
          {
            paddingTop: desktop ? 28 : insetsTop + 10,
            paddingBottom: (desktop ? 64 : 110) + Math.max(insetsBottom, 0),
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* 卷首：一行紧凑工具条（品牌 + 标题统计 + 操作），去掉叠两行的刊头 */}
        <Rise delay={40} distance={8} duration={380}>
          <View style={styles.topRow}>
            <View style={styles.topBrand}>
              <View style={styles.seal}>
                <Text allowFontScaling={false} style={styles.sealTxt}>藏</Text>
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.topTitle, desktop && { fontSize: 26, lineHeight: 34, letterSpacing: 0.5 }]} accessibilityRole="header">
                  我的书架
                </Text>
                <Text style={styles.topSub} numberOfLines={1}>
                  {shelf.length} 本藏书 · {done} 本读完
                </Text>
              </View>
            </View>
            <View style={styles.mastActions}>
              {Platform.OS === 'web' && !fullscreen && !desktop ? (
                <Pressable
                  style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                  onPress={onFullscreen}
                  accessibilityRole="button"
                  accessibilityLabel="全屏阅读"
                >
                  <Icon name="fullscreen" size={18} color={ED.ink} />
                </Pressable>
              ) : null}
              <Pressable
                style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
                onPress={onSearch}
                accessibilityRole="button"
                accessibilityLabel="找书"
              >
                <Icon name="search" size={21} color={ED.ink} />
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.importBtn, pressed && styles.pressed]}
                onPress={onImport}
                disabled={importing}
                accessibilityRole="button"
                accessibilityLabel="导入本地书籍"
              >
                {importing ? (
                  <ActivityIndicator size="small" color={ED.ink} />
                ) : (
                  <Icon name="upload" size={16} color={ED.ink} />
                )}
                <Text style={styles.importTxt}>{importing ? '导入中' : '导入'}</Text>
              </Pressable>
            </View>
          </View>
          <View style={styles.topRule} />
        </Rise>

        {isEmptyShelf ? (
          <EditorialEmpty
            hasShelf={false}
            importing={importing}
            onImport={onImport}
            onSearch={onSearch}
          />
        ) : (
          <>
            {/* 继续阅读：一张紧凑的焦点卡，标题缩小、进度和入口并成一行 */}
            {current ? (
              <Rise delay={100} distance={8} duration={420} style={[styles.lead, desktop && styles.leadDesk]}>
                <Pressable
                  style={({ pressed }) => [styles.leadCard, pressed && styles.leadCardPressed]}
                  onPress={onOpenCurrent}
                  accessibilityRole="button"
                  accessibilityLabel={`继续阅读 ${current.title}`}
                >
                  <View style={styles.leadCover}>
                    <Cover book={current} size="sm" width={76} radius={2} />
                  </View>
                  <View style={styles.leadBody}>
                    <View style={styles.leadTopRow}>
                      <View style={styles.kicker}>
                        <View style={styles.sealDot} />
                        <Text style={styles.kickerTxt}>{started ? '继续阅读' : '从这本开始'}</Text>
                      </View>
                    </View>
                    <Text style={styles.leadTitle} numberOfLines={1}>
                      {clipTitle(current.title)}
                    </Text>
                    <Text style={styles.leadSub} numberOfLines={1}>
                      {current.author}
                      {current.at ? ` · ${current.at}` : current.ext ? ` · ${current.ext.toUpperCase()}` : ''}
                    </Text>
                    <View style={styles.leadBottomRow}>
                      <View style={styles.pctPill}>
                        <Text style={styles.pctLabel}>{started ? '已读' : '进度'}</Text>
                        <Text testID="hero-pct" style={styles.heroPct}>
                          {started ? `${Math.round(shownPct)}%` : '未读'}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }} />
                      <View style={styles.readBtn}>
                        <Text style={styles.readBtnTxt}>{heroLabel}</Text>
                        <Icon name="chevron" size={13} color={ED.onInk} strokeWidth={2} />
                      </View>
                    </View>
                  </View>
                </Pressable>
              </Rise>
            ) : null}

            {/* 文件夹：横向索引卡；新建入口就是末尾那张虚线卡，不再重复放标题链接 */}
            <Rise delay={160} distance={8} duration={420}>
              <View style={[styles.secHead, desktop && styles.secHeadDesk]}>
                <Text style={styles.secTitle}>
                  文件夹 <Text style={styles.secCount}>{folders.length}</Text>
                </Text>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={[styles.folderRail, desktop && styles.folderRailDesk]}
                contentContainerStyle={[styles.folderRailContent, desktop && { paddingHorizontal: 0 }]}
              >
                {folders.map((f) => {
                  const locked = !!f.lock;
                  const meta = locked
                    ? `${f.bookIds.length} 本 · 已加锁`
                    : `${f.bookIds.length} 本`;
                  return (
                    <Pressable
                      key={f.id}
                      testID={`folder-card-${f.id}`}
                      onPress={() => onOpenFolder(f)}
                      style={({ pressed }) => [styles.folderCard, pressed && styles.folderCardPressed]}
                      accessibilityRole="button"
                      accessibilityLabel={
                        locked ? `文件夹 ${f.name}，已加锁` : `文件夹 ${f.name}，${f.bookIds.length} 本`
                      }
                    >
                      <View style={styles.folderTop}>
                        <Icon name="folder" size={19} color={ED.ink2} />
                        {locked ? (
                          <View style={styles.lockMark}>
                            <Icon name="lock" size={13} color={ED.ink3} />
                          </View>
                        ) : null}
                      </View>
                      <View>
                        <Text style={styles.folderName} numberOfLines={1}>
                          {f.name}
                        </Text>
                        <Text style={styles.folderMeta} numberOfLines={1}>
                          {meta}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
                <Pressable
                  onPress={onNewFolder}
                  style={({ pressed }) => [styles.folderAddCard, pressed && styles.pressed]}
                  accessibilityRole="button"
                  accessibilityLabel="新建文件夹"
                >
                  <Icon name="plus" size={17} color={ED.ink2} />
                  <Text style={styles.folderAddTxt}>{'新建\n文件夹'}</Text>
                </Pressable>
              </ScrollView>
              {folders.length === 0 ? (
                <Text style={styles.folderHint}>
                  还没有文件夹，点「新建文件夹」把书按系列或主题整理起来。
                </Text>
              ) : null}
            </Rise>

            {/* 未归档藏书：只展示不在任何文件夹里的书 */}
            <Rise delay={210} distance={8} duration={420}>
              <View style={[styles.secHead, desktop && styles.secHeadDesk]}>
                <Text style={styles.secTitle}>
                  未归档 <Text style={styles.secCount}>{books.length}</Text>
                </Text>
                {books.length > 1 ? (
                  <Pressable
                    style={({ pressed }) => [styles.textLink, pressed && styles.pressed]}
                    onPress={() => setSortByTitle((v) => !v)}
                    accessibilityRole="button"
                    accessibilityLabel="切换排序方式"
                  >
                    <Text style={styles.textLinkTxt}>{sortByTitle ? '书名排序 ↑' : '最近阅读 ↓'}</Text>
                  </Pressable>
                ) : null}
              </View>

              {books.length === 0 ? (
                <EditorialEmpty
                  hasShelf
                  importing={importing}
                  onImport={onImport}
                  onSearch={onSearch}
                />
              ) : (
                <View style={[styles.grid, { columnGap: gap, rowGap: desktop ? 24 : 18 }]}>
                  {books.map((b, i) => {
                    const busy = exportingId === b.id || !!downloadProgress[b.id];
                    const busyLabel = busy
                      ? downloadStageText(downloadProgress[b.id])
                      : undefined;
                    return (
                      <EditorialBook
                        key={b.id}
                        book={b}
                        width={colW}
                        index={i}
                        desktop={desktop}
                        pendingDownload={localReady[b.id] === false}
                        busy={busy}
                        busyLabel={busyLabel}
                        onOpen={() => onOpenBook(b.id)}
                        onDownload={() => onDownload(b)}
                        onActions={() => onBookActions(b)}
                      />
                    );
                  })}
                </View>
              )}
            </Rise>

            <Text style={[styles.colophon, desktop && styles.colophonDesk]}>藏卷 · 纸上有书</Text>
            <Text style={styles.tailNote}>
              {bridgeOk
                ? '书架、文件夹与阅读进度会自动同步到云端；导入或下载的书，换设备登录同一地址就能接着读。'
                : '点右上角导入本机书籍 · EPUB / TXT / PDF / MOBI / AZW3 / FB2 / DJVU / RTF · 连接书源后自动同步'}
            </Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

/** 空书架 / 全部收进文件夹：同纸面语言的占位 */ 
function EditorialEmpty({
  hasShelf,
  importing,
  onImport,
  onSearch,
}: {
  hasShelf: boolean;
  importing: boolean;
  onImport: () => void;
  onSearch: () => void;
}) {
  const { ED, styles } = useThemed();
  return (
    <Rise delay={140} distance={8} duration={420}>
      <View style={styles.emptyPanel}>
        <View style={styles.emptySeal}>
          <Text allowFontScaling={false} style={styles.emptySealTxt}>藏</Text>
        </View>
        <Text style={styles.emptyTitle}>{hasShelf ? '都收进文件夹了' : '书架还是空的'}</Text>
        <Text style={styles.emptySub}>
          {hasShelf
            ? '点开上方文件夹可以继续添加、移出或删除；加锁文件夹里的内容仍需要先输入密码。'
            : '点右上角「导入」把本机书籍放进来（EPUB / TXT / PDF / MOBI / AZW3 / FB2 / DJVU / RTF），或者去「找书」挑一本。'}
        </Text>
        {!hasShelf ? (
          <View style={styles.emptyBtns}>
            <Pressable
              style={({ pressed }) => [styles.emptyPrimary, pressed && styles.pressed]}
              onPress={onImport}
              disabled={importing}
              accessibilityRole="button"
              accessibilityLabel="导入本地书籍"
            >
              <Text style={styles.emptyPrimaryTxt}>{importing ? '正在导入…' : '导入本地书籍'}</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.emptyOutline, pressed && styles.pressed]}
              onPress={onSearch}
              accessibilityRole="button"
              accessibilityLabel="去换书"
            >
              <Text style={styles.emptyOutlineTxt}>去「找书」</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Rise>
  );
}

/** 书格：封面 + 两行书名 + 作者 + 迷你进度；只有未下载/下载中的书才出现右下角下载圆钮 */
function EditorialBook({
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
  desktop: boolean;
  pendingDownload: boolean;
  busy: boolean;
  busyLabel?: string;
  onOpen: () => void;
  onDownload: () => void;
  onActions: () => void;
}) {
  const { ED, styles } = useThemed();
  const { scale, onPressIn, onPressOut } = usePressScale(0.985);
  const p = Math.max(0, Math.min(100, book.progress ?? 0));
  const unread = p <= 0;
  const finished = p >= 100;
  const fillPct = unread ? 0 : Math.max(6, p);
  const showDownload = pendingDownload || busy;

  return (
    <Rise delay={Math.min(index, 6) * 36} distance={8} style={{ width }}>
      <Animated.View style={{ width, transform: [{ scale }] }}>
        <View style={styles.coverBox}>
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
          >
            <View style={styles.coverWrap}>
              <Cover book={book} size={desktop ? 'md' : 'sm'} width={width} radius={2} />
            </View>
          </Pressable>
          {showDownload ? (
            <Pressable
              testID={`shelf-download-${book.id}`}
              onPress={onDownload}
              disabled={busy}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={
                busy ? busyLabel || `正在下载 ${book.title}` : `下载 ${book.title} 到本机`
              }
              style={({ pressed }) => [
                styles.coverDlBtn,
                busy && styles.coverDlBtnBusy,
                pressed && !busy && { opacity: 0.85, transform: [{ scale: 0.94 }] },
              ]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={ED.ink} />
              ) : (
                <Icon name="download" size={14} color={ED.ink} strokeWidth={1.8} />
              )}
            </Pressable>
          ) : null}
        </View>

        <Pressable
          onPress={onOpen}
          onPressIn={onPressIn}
          onPressOut={onPressOut}
          accessibilityRole="button"
          accessibilityLabel={`查看 ${book.title} 详情`}
        >
          <Text style={styles.bookAuthor} numberOfLines={1}>
            {book.author}
          </Text>
          <View style={styles.bookFoot}>
            {pendingDownload ? (
              <View style={styles.pending}>
                <Icon name="download" size={12} color={ED.sealMark} strokeWidth={1.8} />
                <Text style={styles.pendingTxt}>未下载</Text>
              </View>
            ) : (
              <>
                <View style={styles.miniRule}>
                  <View style={[styles.miniRuleFill, { width: `${fillPct}%` }]} />
                </View>
                <Text style={styles.bookPct} numberOfLines={1}>
                  {finished ? '已读完' : unread ? '未读' : `${Math.round(p)}%`}
                </Text>
              </>
            )}
          </View>
        </Pressable>
      </Animated.View>
    </Rise>
  );
}

const cardShadow: object =
  Platform.OS === 'web'
    ? ({ boxShadow: '0 1px 0 rgba(0,0,0,0.05), 0 8px 14px -12px rgba(0,0,0,0.28)' } as object)
    : {
        shadowColor: '#000000',
        shadowOpacity: 0.12,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 4 },
        elevation: 2,
      };

const dlShadow: object =
  Platform.OS === 'web'
    ? ({ boxShadow: '0 2px 6px rgba(0,0,0,0.16)' } as object)
    : {
        shadowColor: '#000000',
        shadowOpacity: 0.16,
        shadowRadius: 4,
        shadowOffset: { width: 0, height: 2 },
        elevation: 3,
      };

/** 主题化样式：纸质书色板随日间 / 深夜切换重建 */
function useThemed() {
  const ED = useEditorial();
  const styles = React.useMemo(() => makeStyles(ED), [ED]);
  return { ED, styles };
}

const makeStyles = (ED: EditorialPalette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: ED.paper },
  /* 顶部不再叠渐变洗色：状态栏与整页必须同为 ED.paper，否则 iPhone 独立模式顶部会留一道色差断层 */
  content: { paddingHorizontal: 20 },
  contentDesk: {
    width: '100%',
    maxWidth: DESK_MAX_W,
    alignSelf: 'center',
    paddingHorizontal: DESK_PAD_X,
  },
  pressed: { opacity: 0.72 },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 40,
  },
  topBrand: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9 },
  seal: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ED.seal,
    borderRadius: 1,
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
    fontFamily: fonts.serif,
    fontSize: 21,
    lineHeight: 26,
    fontWeight: '700',
    letterSpacing: 0.2,
    color: ED.ink,
  },
  topSub: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 15,
    color: ED.ink2,
    marginTop: 1,
    ...tabular,
  },
  mastActions: { flexDirection: 'row', alignItems: 'center', gap: 2, flexShrink: 0 },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importBtn: {
    height: 36,
    paddingLeft: 6,
    paddingRight: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderBottomWidth: HAIR,
    borderBottomColor: ED.ink,
    borderRadius: 0,
  },
  importTxt: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: ED.ink,
  },
  topRule: { height: 1, backgroundColor: ED.ink, opacity: 0.72, marginTop: 12 },

  lead: { marginTop: 14 },
  leadDesk: { marginTop: 18 },
  leadCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 12,
    backgroundColor: ED.paperHi,
    borderWidth: 1,
    borderColor: ED.hair,
    borderTopWidth: 2,
    borderTopColor: ED.sealMark,
    borderRadius: 1,
  },
  leadCardPressed: { opacity: 0.86, transform: [{ translateY: 1 }] },
  leadCover: { width: 76 },
  leadBody: { flex: 1, minWidth: 0 },
  leadTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sealDot: { width: 5, height: 5, backgroundColor: ED.sealMark },
  kickerTxt: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '600',
    letterSpacing: 0.4,
    color: ED.ink2,
  },
  /* 百分比重做：小号「已读」标签 + 衬线数字，装进印泥淡底的小签里，替代不可操作的进度条 */
  pctPill: {
    height: 24,
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 4,
    backgroundColor: ED.sealSoft,
    borderRadius: 2,
  },
  pctLabel: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 24,
    fontWeight: '500',
    letterSpacing: 0.3,
    color: ED.ink2,
  },
  heroPct: {
    fontFamily: fonts.serif,
    fontSize: 13.5,
    lineHeight: 24,
    fontWeight: '700',
    color: ED.sealMark,
    ...tabular,
  },
  leadTitle: {
    fontFamily: fonts.serif,
    fontSize: 15.5,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: 0.1,
    color: ED.ink,
    marginTop: 4,
  },
  leadSub: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    letterSpacing: 0.1,
    color: ED.ink2,
    marginTop: 3,
  },
  leadBottomRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 },
  readBtn: {
    height: 32,
    paddingLeft: 12,
    paddingRight: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: ED.ink,
    borderRadius: 2,
  },
  readBtnTxt: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '600',
    letterSpacing: 0.3,
    color: ED.onInk,
  },

  secHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 20,
  },
  secHeadDesk: { marginTop: 24 },
  secTitle: {
    fontFamily: fonts.serif,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: 0.3,
    color: ED.ink,
  },
  secCount: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: ED.ink3,
    letterSpacing: 0.2,
  },
  textLink: {
    minHeight: 30,
    paddingTop: 6,
    paddingBottom: 6,
    paddingLeft: 8,
  },
  textLinkTxt: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    color: ED.ink2,
  },

  folderRail: { marginTop: 8, marginHorizontal: -20 },
  folderRailDesk: { marginHorizontal: 0 },
  folderRailContent: { paddingHorizontal: 20, gap: 10, paddingBottom: 2 },
  folderCard: {
    width: 148,
    minHeight: 86,
    paddingTop: 11,
    paddingBottom: 10,
    paddingHorizontal: 13,
    backgroundColor: ED.paperHi,
    borderWidth: 1,
    borderColor: ED.hair,
    borderTopWidth: 2,
    borderTopColor: ED.ink,
    borderRadius: 1,
    justifyContent: 'space-between',
    ...(cardShadow as object),
  },
  folderCardPressed: { opacity: 0.82, transform: [{ translateY: 1 }] },
  folderTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lockMark: { opacity: 0.9 },
  folderName: {
    fontFamily: fonts.serif,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: '700',
    color: ED.ink,
  },
  folderMeta: {
    fontFamily: fonts.sans,
    fontSize: 11,
    lineHeight: 16,
    color: ED.ink3,
    marginTop: 2,
    letterSpacing: 0.2,
  },
  folderAddCard: {
    width: 104,
    minHeight: 86,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 10,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: ED.hairStrong,
    borderStyle: 'dashed',
    borderRadius: 1,
  },
  folderAddTxt: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    textAlign: 'center',
    color: ED.ink2,
  },
  folderHint: {
    marginTop: 8,
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 18,
    color: ED.ink2,
  },

  grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: shelfSpace.head },
  coverBox: { position: 'relative' },
  coverWrap: { position: 'relative' },
  folderTag: {
    position: 'absolute',
    left: 8,
    top: 8,
    zIndex: 2,
    height: 18,
    paddingHorizontal: 5,
    justifyContent: 'center',
    backgroundColor: 'rgba(248,245,236,0.92)',
    borderRadius: 1,
  },
  folderTagTxt: {
    fontFamily: fonts.sans,
    fontSize: 10,
    lineHeight: 14,
    letterSpacing: 0.5,
    color: ED.ink,
  },
  coverDlBtn: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    zIndex: 4,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(248,245,236,0.92)',
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.18)',
    ...(dlShadow as object),
  },
  coverDlBtnBusy: { opacity: 0.95, backgroundColor: ED.paperHi },
  bookAuthor: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 16,
    color: ED.ink2,
    marginTop: 8,
  },
  bookFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    height: 17,
    marginTop: 7,
  },
  miniRule: {
    flex: 1,
    height: 1,
    backgroundColor: ED.hair,
    overflow: 'hidden',
  },
  miniRuleFill: { height: 1, backgroundColor: ED.sealMark },
  bookPct: {
    minWidth: 34,
    textAlign: 'right',
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 15,
    color: ED.ink3,
    letterSpacing: 0.2,
    ...tabular,
  },
  pending: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  pendingTxt: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    lineHeight: 15,
    color: ED.sealMark,
  },

  emptyPanel: {
    marginTop: 20,
    paddingVertical: 30,
    paddingHorizontal: 24,
    alignItems: 'center',
    backgroundColor: ED.paperHi,
    borderWidth: 1,
    borderColor: ED.hair,
    borderTopWidth: 2,
    borderTopColor: ED.ink,
    borderRadius: 1,
  },
  emptySeal: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ED.seal,
    borderRadius: 1,
  },
  emptySealTxt: {
    fontFamily: fonts.serif,
    fontSize: 20,
    lineHeight: 36,
    fontWeight: '700',
    color: ED.onSeal,
    includeFontPadding: false,
  },
  emptyTitle: {
    marginTop: 12,
    fontFamily: fonts.serif,
    fontSize: 20,
    lineHeight: 28,
    fontWeight: '700',
    color: ED.ink,
  },
  emptySub: {
    marginTop: 6,
    maxWidth: 340,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 19,
    color: ED.ink2,
  },
  emptyBtns: { flexDirection: 'row', gap: 10, marginTop: 18 },
  emptyPrimary: {
    height: 42,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ED.ink,
    borderRadius: 2,
  },
  emptyPrimaryTxt: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: ED.onInk,
  },
  emptyOutline: {
    height: 42,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: ED.ink,
    borderRadius: 2,
  },
  emptyOutlineTxt: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: ED.ink,
  },
  colophon: {
    marginTop: shelfSpace.footer,
    marginBottom: 6,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 10,
    lineHeight: 14,
    letterSpacing: 2,
    color: ED.ink3,
    textTransform: 'uppercase',
  },
  colophonDesk: { marginTop: shelfSpace.footerDesk },
  tailNote: {
    marginTop: 4,
    paddingHorizontal: 12,
    textAlign: 'center',
    fontFamily: fonts.sans,
    fontSize: 11.5,
    lineHeight: 18,
    color: ED.ink3,
  },
});