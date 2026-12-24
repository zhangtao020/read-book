import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Cover } from './Cover';
import { PrimaryButton, SecondaryButton } from './Glass';
import { Sheet } from './Sheet';
import type { DownloadDoneInfo } from './DownloadDoneSheet';
import { downloadPercent, downloadStageText } from '../books/downloadStatus';
import { fonts, tabular, type Palette } from '../theme';
import { usePalette } from '../display';
import { useStore } from '../store';
import type { Book } from '../types';

type Props = {
  book: Book | null;
  onClose: () => void;
  /** 下载完成后交给外层统一弹出「下载完成」面板：同一时间只允许存在一个底部弹层，绝不叠加 */
  onDownloadDone: (info: DownloadDoneInfo) => void;
};

/** 书籍详情弹层：封面 + 标题 + 四个事实字段 + 简介 + 次/主两个胶囊按钮 */
export function BookDetailSheet({ book, onClose, onDownloadDone }: Props) {
  const { colors, styles } = useThemed();
  const { addToShelf, downloadShelfBook, inShelf, showToast, downloadProgress } = useStore();
  const [downloading, setDownloading] = useState(false);
  const [saved, setSaved] = useState<{ path?: string; name?: string } | null>(null);

  useEffect(() => {
    setDownloading(false);
    setSaved(null);
  }, [book?.id]);

  if (!book) return <Sheet visible={false} onClose={onClose}>{null}</Sheet>;

  const onShelf = inShelf(book.id);
  const source = onShelf ? '本机书架' : book.id.startsWith('demo:') ? 'zlib 搜索结果（演示）' : 'zlib 搜索结果';

  const onAdd = () => {
    if (book.id.startsWith('demo:')) {
      showToast('内置样书已下线，请连接书源搜索真实书籍');
      return;
    }
    const added = addToShelf(book);
    showToast(added ? '已加入书架' : '已在书架里');
    if (added) onClose();
  };

  const onDownload = async () => {
    if (book.id.startsWith('demo:')) {
      showToast('内置样书已下线，请连接书源搜索真实书籍');
      return;
    }
    if (downloading) return;
    setDownloading(true);
    const res = await downloadShelfBook(book);
    setDownloading(false);
    if (!res.ok) {
      showToast(res.error || '下载失败');
      return;
    }
    const name = res.name || book.title;
    if (res.readable === false) {
      setSaved({ path: `${name} · 已加入书架（该格式暂不能解析正文）`, name });
      showToast('已下载并加入书架；该格式正文暂不支持解析');
      // 先收起详情弹层，再由外层弹出「下载完成」面板：两个弹层互斥，不叠加
      onClose();
      onDownloadDone({ name, bytes: res.bytes, readable: false, cloudPending: res.cloudPending });
      return;
    }
    setSaved({ path: `${name} · 已加入书架`, name });
    showToast(res.cloudPending ? '已下载，正在后台同步到云端' : '已下载，加入书架并同步到云端');
    onClose();
    onDownloadDone({ name, bytes: res.bytes, readable: true, cloudPending: res.cloudPending });
  };

  const progress = book ? downloadProgress[book.id] : undefined;

  return (
    <Sheet visible={!!book} onClose={onClose}>
      <View style={styles.head}>
        <View style={{ width: 84 }}>
          <Cover book={book} size="md" width={84} />
        </View>
        <View style={styles.headBody}>
          <Text style={styles.title}>{book.title}</Text>
          <Text style={styles.author}>{book.author}</Text>
          <Text style={styles.stats}>
            {book.ext} · {book.size} · {book.pages ? `${book.pages} 页` : '—'}
          </Text>
        </View>
      </View>

      <View style={styles.facts}>
        <Fact k="出版" v={book.pub || '—'} />
        <Fact k="年份" v={book.year} />
        <Fact k="语言" v={book.lang} />
        <Fact k="来源" v={source} />
      </View>

      <Text style={styles.blurb}>{book.blurb || '暂无简介。'}</Text>

      <View style={styles.actions}>
        <SecondaryButton label={onShelf ? '已在书架' : '加入书架'} onPress={onAdd} style={{ flex: 1 }} />
        <PrimaryButton
          label={downloading ? downloadStageText(progress) : onShelf ? '下载到本机' : '下载'}
          icon="download"
          onPress={onDownload}
          busy={downloading}
          style={{ flex: 1 }}
        />
      </View>
      {downloading ? (
        <View style={styles.dlWrap}>
          <View style={styles.dlTrack}>
            <View style={[styles.dlFill, { width: `${downloadPercent(progress)}%` }]} />
          </View>
          <Text style={styles.dlHint}>
            {progress?.stage === 'downloading' && progress.total && progress.loaded !== undefined
              ? `${Math.round((progress.loaded / progress.total) * 100)}% · 保存完成后会提示原始文件位置`
              : '保存完成后会提示原始文件位置'}
          </Text>
        </View>
      ) : null}
      {saved ? (
        <View style={styles.saved}>
          <Text style={styles.savedK}>已保存</Text>
          <Text style={styles.savedPath} numberOfLines={3} selectable>
            {saved.path || saved.name}
          </Text>
        </View>
      ) : null}
      {/* 底部留白：滚动到底时最后一行不贴住面板底缘 / 手势条（安全区由 Sheet 统一叠加） */}
      <View style={styles.tail} />
    </Sheet>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  const { colors, styles } = useThemed();
  return (
    <View style={styles.fact}>
      <Text style={styles.factK}>{k}</Text>
      <Text style={styles.factV} numberOfLines={2}>
        {v}
      </Text>
    </View>
  );
}

/** 主题化样式：色板随日间 / 深夜切换重建 */
function useThemed() {
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  head: { flexDirection: 'row', gap: 16, paddingHorizontal: 20, paddingTop: 16 },
  headBody: { flex: 1, minWidth: 0, paddingTop: 2 },
  title: {
    fontFamily: fonts.sans,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600',
    color: colors.ink,
  },
  author: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, color: colors.ink2, marginTop: 4 },
  stats: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, color: colors.ink2, marginTop: 6, ...tabular },
  facts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 20,
    marginTop: 20,
    rowGap: 14,
    columnGap: 16,
  },
  fact: { width: '46%', flexGrow: 1 },
  factK: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2 },
  factV: { fontFamily: fonts.sans, fontSize: 17, lineHeight: 23, fontWeight: '500', color: colors.ink, marginTop: 2 },
  blurb: {
    paddingHorizontal: 20,
    marginTop: 18,
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 24,
    color: colors.ink2,
  },
  actions: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, marginTop: 22 },
  saved: { paddingHorizontal: 20, marginTop: 16 },
  savedK: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2 },
  savedPath: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, color: colors.ink, marginTop: 2 },
  dlWrap: { paddingHorizontal: 20, marginTop: 12 },
  dlTrack: { height: 4, borderRadius: 2, backgroundColor: colors.well, overflow: 'hidden' },
  dlFill: { height: 4, borderRadius: 2, backgroundColor: colors.tint },
  dlHint: { fontFamily: fonts.sans, fontSize: 12, lineHeight: 17, color: colors.ink2, marginTop: 7, ...tabular },
  tail: { height: 16 },
});
