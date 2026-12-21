import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Cover } from './Cover';
import { PrimaryButton, SecondaryButton } from './Glass';
import { Sheet } from './Sheet';
import { downloadBook } from '../api/bridge';
import { parseBookFile } from '../books/parse';
import { colors, fonts, tabular } from '../theme';
import { useStore } from '../store';
import type { Book, Chapter } from '../types';

type Props = { book: Book | null; onClose: () => void };

/** 书籍详情弹层：封面 + 标题 + 四个事实字段 + 简介 + 次/主两个胶囊按钮 */
export function BookDetailSheet({ book, onClose }: Props) {
  const { bridge, addToShelf, addDownloadedBook, inShelf, showToast } = useStore();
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
    if (!bridge.ok) {
      showToast('演示数据 · 启动 zlib-bridge.py 后可真实下载');
      return;
    }
    if (downloading) return;
    setDownloading(true);
    const base = bridge.base.trim().replace(/\/$/, '');
    const res = await downloadBook(base, book.id);
    if (!res.ok) {
      setDownloading(false);
      showToast(res.error || '下载失败');
      return;
    }

    const name = res.name || res.path?.split('/').pop() || book.title;
    const isWeb = Platform.OS === 'web';
    if (isWeb && res.file && typeof document !== 'undefined') {
      const a = document.createElement('a');
      a.href = `${base}${res.file}`;
      a.download = name;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }

    // 下载后自动解析正文 → 加入书架 → 上传云端同步，其他端打开即可直接阅读
    let finalBook: Book = { ...book, source: 'zlib', progress: book.progress ?? 0, at: book.at ?? '' };
    let chapters: Chapter[] = [];
    try {
      const fileUrl = res.file ? `${base}${res.file}` : null;
      if (fileUrl) {
        const resp = await fetch(fileUrl);
        if (resp.ok) {
          const bytes = new Uint8Array(await resp.arrayBuffer());
          const lower = name.toLowerCase();
          if (lower.endsWith('.epub') || lower.endsWith('.txt')) {
            const parsed = await parseBookFile(name, bytes);
            chapters = parsed.parsed.chapters;
            finalBook = {
              ...finalBook,
              title: parsed.parsed.title || finalBook.title || book.title,
              author: parsed.parsed.author || finalBook.author || book.author,
              year: parsed.parsed.year || finalBook.year,
              pub: parsed.parsed.pub || finalBook.pub,
              blurb: parsed.parsed.blurb || finalBook.blurb,
              lang: parsed.parsed.lang || finalBook.lang,
              pages: finalBook.pages || chapters.length,
              chars: parsed.parsed.chars,
            };
          }
        }
      }
    } catch {
      // 解析失败不阻断：仍把书加入书架，并在提示里说明
    }

    let synced = false;
    if (chapters.length) {
      const added = await addDownloadedBook(finalBook, chapters);
      synced = added.ok;
      setSaved({ path: `${name} · 已加入书架`, name });
      showToast(synced ? '已下载，加入书架并同步到云端' : '已下载并加入书架，但云端正文上传失败');
    } else if (!inShelf(book.id)) {
      addToShelf(finalBook);
      setSaved({ path: `${name} · 已加入书架（该格式暂不能解析正文）`, name });
      showToast('已下载并加入书架；该格式正文暂不支持解析');
    } else {
      setSaved({ path: name, name });
      showToast('已下载');
    }
    setDownloading(false);
    if (isWeb && res.file) {
      // 让用户能立刻在书架看到这本书
    }
  };

  return (
    <Sheet visible={!!book} onClose={onClose}>
      <View style={styles.head}>
        <View style={{ width: 84 }}>
          <Cover book={book} size="md" />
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
          label={downloading ? '下载中…' : onShelf ? '下载到本机' : '下载'}
          icon="download"
          onPress={onDownload}
          busy={downloading}
          style={{ flex: 1 }}
        />
      </View>
      {saved ? (
        <View style={styles.saved}>
          <Text style={styles.savedK}>已保存</Text>
          <Text style={styles.savedPath} numberOfLines={3} selectable>
            {saved.path || saved.name}
          </Text>
        </View>
      ) : null}
    </Sheet>
  );
}

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.fact}>
      <Text style={styles.factK}>{k}</Text>
      <Text style={styles.factV} numberOfLines={2}>
        {v}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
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
});