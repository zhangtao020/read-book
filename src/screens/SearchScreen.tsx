import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Atmosphere } from '../components/Atmosphere';
import { BookDetailSheet } from '../components/BookDetailSheet';
import { DownloadDoneSheet, type DownloadDoneInfo } from '../components/DownloadDoneSheet';
import { Cover } from '../components/Cover';
import { EmptyMark } from '../components/EmptyMark';
import { GlassCircle, GlassPanel } from '../components/Glass';
import { Icon } from '../components/Icon';
import { ScreenHeader } from '../components/ScreenHeader';
import { DEMO_RESULTS } from '../data/demo';
import { searchBooks } from '../api/bridge';
import { fonts, radius, tabular, type Palette } from '../theme';
import { usePalette } from '../display';
import { Pulse, Rise, ScalePressable } from '../motion';
import { useStore } from '../store';
import { useIsDesktop, DESK_MAX_W, DESK_PAD_X } from '../layout';
import type { Book } from '../types';

type Chip = 'all' | 'epub' | 'pdf' | 'zh' | 'en';

const CHIPS: { key: Chip; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'epub', label: 'EPUB' },
  { key: 'pdf', label: 'PDF' },
  { key: 'zh', label: '中文' },
  { key: 'en', label: '英文' },
];

const HAIR = StyleSheet.hairlineWidth;

/**
 * 推荐书源种子词：主打中文文学、长篇小说、科技与成人内容，全部为中文关键词；
 * 每次进入 / 换一批洗牌抽取，抽过的词进入最近记录避免短期重复；
 * 同时会把当前推荐结果里的中文作者 / 书名收集成动态候选词，持续发现新书。
 */
const RECO_KEYWORDS = [
  // 中文文学
  '活着', '平凡的世界', '白鹿原', '围城', '红楼梦', '西游记', '水浒传', '三国演义',
  '儒林外史', '聊斋志异', '世说新语', '东京梦华录', '山海经', '搜神记', '城南旧事', '边城',
  '湘行散记', '呼兰河传', '骆驼祥子', '四世同堂', '茶馆', '朝花夕拾', '呐喊', '彷徨',
  '野草', '故事新编', '子夜', '家春秋', '雷雨', '日出', '洗澡', '我们仨',
  '干校六记', '沉默的大多数', '黄金时代', '白银时代', '青铜时代', '红拂夜奔', '万寿寺', '一只特立独行的猪',
  '我与地坛', '病隙碎笔', '务虚笔记', '命若琴弦', '撒哈拉的故事', '温柔的夜', '穆斯林的葬礼', '尘埃落定',
  '额尔古纳河右岸', '长恨歌', '繁花', '人生海海', '文城', '许三观卖血记', '在细雨中呼喊', '兄弟',
  '第七天', '红高粱', '丰乳肥臀', '生死疲劳', '檀香刑', '蛙', '酒国', '一句顶一万句',
  '我不是潘金莲', '手机', '温故一九四二', '一地鸡毛', '废都', '秦腔', '带灯', '浮躁',
  '商州', '古船', '你在高原', '九月寓言', '芙蓉镇', '人生', '倾城之恋', '金锁记',
  '半生缘', '红玫瑰与白玫瑰', '色，戒', '小团圆', '受戒', '大淖记事', '棋王', '树王',
  '孩子王', '妻妾成群', '红粉', '河岸', '黄雀记', '推拿', '青衣', '玉米',
  '江南三部曲', '人面桃花', '山河入梦', '春尽江南', '望春风', '白雪乌鸦', '伪满洲国', '群山之巅',
  '陆犯焉识', '金陵十三钗', '芳华', '小姨多鹤', '一个女人的史诗', '金粉世家', '啼笑因缘', '京华烟云',
  '鲁迅', '张爱玲', '萧红', '沈从文', '汪曾祺', '余华', '莫言', '苏童',
  '毕飞宇', '格非', '迟子建', '王安忆', '严歌苓', '刘震云', '贾平凹', '陈忠实',
  '路遥', '老舍', '巴金', '茅盾', '曹禺', '钱钟书', '杨绛', '王小波',
  '史铁生', '三毛', '张恨水', '林语堂', '朱自清', '徐志摩', '金庸', '古龙',
  '梁羽生', '温瑞安', '武侠小说', '仙侠小说', '玄幻小说', '言情小说', '历史小说', '都市小说',
  '悬疑小说', '推理小说', '网络小说', '连载小说', '茅盾文学奖', '鲁迅文学奖', '当代文学', '现代文学',
  '古典文学', '明清小说', '章回小说', '短篇小说', '中篇小说', '散文集', '诗集', '杂文',
  // 长篇小说
  '长篇小说', '世界名著', '外国文学', '俄国文学', '法国文学', '英国文学', '美国文学', '拉美文学',
  '日本文学', '悬疑推理', '侦探小说', '科幻小说', '奇幻小说', '历史演义', '家族史诗', '战争与和平',
  '安娜·卡列尼娜', '罪与罚', '卡拉马佐夫兄弟', '静静的顿河', '日瓦戈医生', '悲惨世界', '巴黎圣母院', '基督山伯爵',
  '红与黑', '包法利夫人', '追忆似水年华', '约翰·克利斯朵夫', '老人与海', '永别了，武器', '丧钟为谁而鸣', '喧哗与骚动',
  '百年孤独', '霍乱时期的爱情', '没有人给他写信的上校', '佩德罗·巴拉莫', '绿房子', '城市与狗', '跳房子', '沙丘',
  '银河帝国', '基地', '海伯利安', '安德的游戏', '冰与火之歌', '魔戒', '霍比特人', '村上春树',
  '挪威的森林', '海边的卡夫卡', '白夜行', '东野圭吾', '解忧杂货店', '恶意', '放学后', '人间失格',
  '雪国', '金阁寺', '罗生门', '追风筝的人', '灿烂千阳', '小王子', '局外人', '鼠疫',
  '月亮与六便士', '刀锋', '面纱', '人性的枷锁', '双城记', '飘', '傲慢与偏见', '简爱',
  '呼啸山庄', '苔丝', '雾都孤儿', '大卫·科波菲尔', '远大前程', '名利场', '尤利西斯', '都柏林人',
  '了不起的盖茨比', '太阳照常升起', '麦田里的守望者', '第二十二条军规', '愤怒的葡萄', '伊甸之东', '杀死一只知更鸟', '白鲸',
  '红字', '小妇人', '秘密花园', '爱丽丝梦游仙境', '绿野仙踪', '格列佛游记', '鲁滨逊漂流记', '堂吉诃德',
  '十日谈', '神曲', '荷马史诗', '伊利亚特', '奥德赛', '变形记', '城堡', '审判',
  // 科技
  '科技', '科普', '人工智能', '机器学习', '深度学习', '神经网络', '大语言模型', '自然语言处理',
  '计算机科学', '编程', '程序员', '软件工程', '算法', '数据结构', '操作系统', '计算机网络',
  '数据库', '编译原理', '计算机组成原理', '信息安全', '网络安全', '密码学', '黑客', '开源',
  '互联网', '区块链', '云计算', '大数据', '数据科学', '量子计算', '芯片', '半导体',
  '机器人', '自动化', '航空航天', '航天', '物理', '量子力学', '相对论', '数学',
  '几何', '微积分', '统计学', '概率论', '生物学', '基因', '进化论', '脑科学',
  '认知科学', '科技史', '科学史', '未来科技', '技术革命', '信息论', '控制论', '系统工程',
  '工业设计', '产品设计', '交互设计', '用户体验', '代码大全', '程序员修炼之道', '重构', '深入理解计算机系统',
  '算法导论', '操作系统导论', '设计模式', '人月神话', '黑客与画家', '浪潮之巅', '数学之美', '智能时代',
  '这就是搜索引擎', '三体', '球状闪电', '流浪地球',
  // 成人内容
  '成人小说', '成人文学', '情色文学', '情欲小说', '感官世界', '失乐园', '查泰莱夫人的情人', '洛丽塔',
  '情人', '金瓶梅', '肉蒲团', '姑妄言', '灯草和尚', '杏花天', '痴婆子传', '如意君传',
  '寻秦记', '覆雨翻云', '阿里布达年代记', '妖刀记', '金鳞岂是池中物', '风月大陆', '龙战士传说', '少妇白洁',
  '十八禁', '成人向', '禁忌之恋', '婚外情', '欲望都市', '风月小说', '艳情小说', '成人漫画',
];

function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 从当前推荐结果里提取下一轮可探索的作者 / 书名（动态候选词） */
function extractRecoCandidates(books: Book[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string, max: number) => {
    const v = raw.replace(/\s+/g, ' ').trim();
    if (v.length < 2 || v.length > max) return;
    if (!/[\u4e00-\u9fff]/.test(v)) return;
    if (/^(佚名|未知|匿名|anonymous|unknown)$/i.test(v)) return;
    if (seen.has(v)) return;
    seen.add(v);
    out.push(v);
  };
  for (const b of books) {
    const author = (b.author || '').split(/[\/、,，;；]/)[0] || '';
    add(author, 20);
    const title = (b.title || '').replace(/[（(【\[].*?[）)】\]]/g, '').trim();
    add(title, 18);
  }
  return out.slice(0, 16);
}

function filterDemo(q: string, chip: Chip): Book[] {
  const kw = q.trim().toLowerCase();
  let list = DEMO_RESULTS.filter(
    (b) => !kw || `${b.title} ${b.author} ${b.blurb ?? ''} ${b.pub ?? ''}`.toLowerCase().includes(kw)
  );
  if (chip === 'epub') list = list.filter((b) => b.ext === 'EPUB');
  if (chip === 'pdf') list = list.filter((b) => b.ext === 'PDF');
  if (chip === 'zh') list = list.filter((b) => b.lang === '中文');
  if (chip === 'en') list = list.filter((b) => b.lang === '英文');
  return kw ? list : list.slice(0, 6);
}

function filterByChip(books: Book[], chip: Chip): Book[] {
  if (chip === 'epub') return books.filter((b) => /epub/i.test(b.ext));
  if (chip === 'pdf') return books.filter((b) => /pdf/i.test(b.ext));
  if (chip === 'zh') return books.filter((b) => /中文|chinese|chi/i.test(b.lang));
  if (chip === 'en') return books.filter((b) => /english|eng/i.test(b.lang));
  return books;
}

function isEnglishBook(b: Book): boolean {
  return /英文|英语|english|\beng\b/i.test(b.lang || '');
}

/** 推荐场景默认只展示中文书目；手动切到「英文」筛选时保留英文结果 */
function filterRecoLang(books: Book[], chip: Chip): Book[] {
  return chip === 'en' ? books : books.filter((b) => !isEnglishBook(b));
}

function rotateList<T>(list: T[], seed: number): T[] {
  if (!list.length) return [];
  const k = ((seed % list.length) + list.length) % list.length;
  return [...list.slice(k), ...list.slice(0, k)];
}

/** 找书（列表屏幕）：安静氛围 → 大标题 → 玻璃搜索框 + 胶囊筛选 → 结果列表面板 */
export function SearchScreen() {
  const { colors, styles } = useThemed();
  const { bridge, checkBridge, showToast } = useStore();
  const desktop = useIsDesktop();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [chip, setChip] = useState<Chip>('all');
  const [results, setResults] = useState<Book[]>(() => filterDemo('', 'all'));
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<Book | null>(null);
  /** 下载完成面板：与书籍详情弹层互斥；详情完全退场后才弹出，任何时刻只存在一个底部弹层 */
  const [downloadDone, setDownloadDone] = useState<DownloadDoneInfo | null>(null);
  const doneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (doneTimerRef.current) clearTimeout(doneTimerRef.current);
    },
    []
  );
  const showDownloadDone = (info: DownloadDoneInfo) => {
    if (doneTimerRef.current) clearTimeout(doneTimerRef.current);
    doneTimerRef.current = setTimeout(() => {
      doneTimerRef.current = null;
      setDownloadDone(info);
    }, 240);
  };

  /** 推荐种子：用于演示书目轮换与列表动画重建；关键词由洗牌词袋 + 动态候选词挑选 */
  const [recoSeed, setRecoSeed] = useState(() => Math.floor(Math.random() * 100000));
  const [recoSource, setRecoSource] = useState('');
  const recoBagRef = useRef<string[]>([]);
  const recoRecentRef = useRef<string[]>([]);
  const recoDynamicRef = useRef<string[]>([]);
  const [recoKeyword, setRecoKeyword] = useState(() => {
    const bag = shuffle(RECO_KEYWORDS);
    recoBagRef.current = bag;
    const first = bag.pop() || RECO_KEYWORDS[0];
    recoRecentRef.current = [first];
    return first;
  });

  const nextRecoKeyword = () => {
    const recent = recoRecentRef.current;
    const blocked = (k: string) => recent.includes(k);
    let next = '';
    // 约一半机会从当前结果里的作者 / 书名继续探索，其余从洗牌词袋抽未用过的词
    const dynamic = recoDynamicRef.current.filter((k) => !blocked(k));
    if (dynamic.length && Math.random() < 0.55) {
      next = dynamic[Math.floor(Math.random() * dynamic.length)];
    }
    if (!next) {
      let bag = recoBagRef.current;
      if (!bag.length) bag = shuffle(RECO_KEYWORDS);
      while (bag.length) {
        const c = bag.pop() as string;
        if (!blocked(c)) {
          next = c;
          break;
        }
      }
      if (!next) {
        bag = shuffle(RECO_KEYWORDS);
        while (bag.length) {
          const c = bag.pop() as string;
          if (!blocked(c)) {
            next = c;
            break;
          }
        }
      }
      recoBagRef.current = bag;
    }
    if (!next || next === recoKeyword) {
      const pool = [...RECO_KEYWORDS, ...recoDynamicRef.current].filter((k) => !blocked(k) && k !== recoKeyword);
      next = pool[Math.floor(Math.random() * pool.length)] || recoKeyword;
    }
    recent.push(next);
    if (recent.length > 24) recent.shift();
    return next;
  };

  const isReco = !query.trim();

  useEffect(() => {
    const kw = query.trim();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    if (!kw) {
      // 空搜索：展示推荐。已连接书源时随机抽一个关键词去书源搜真实书目，未连接时轮换内置演示书目
      const demo = rotateList(DEMO_RESULTS, recoSeed);
      const demoPicked = filterRecoLang(filterByChip(demo, chip), chip).slice(0, 6);
      if (!bridge.ok) {
        setLoading(false);
        setResults(demoPicked);
        setRecoSource('内置演示书目 · 连接书源后推荐真实书籍');
        return;
      }
      setLoading(true);
      setRecoSource(`书源推荐 · 关键词「${recoKeyword}」`);
      timer = setTimeout(async () => {
        const ext = chip === 'epub' ? 'epub' : chip === 'pdf' ? 'pdf' : undefined;
        const res = await searchBooks(bridge.base.trim().replace(/\/+$/, ''), recoKeyword, { ext, limit: 20 });
        if (cancelled) return;
        if (res.ok && res.books.length) {
          const filtered = filterRecoLang(filterByChip(res.books, chip), chip);
          const picked = rotateList(filtered, recoSeed + 3).slice(0, 10);
          if (picked.length) {
            const candidates = extractRecoCandidates(filtered);
            const pool = recoDynamicRef.current;
            for (const c of candidates) {
              if (!pool.includes(c)) pool.push(c);
            }
            if (pool.length > 120) pool.splice(0, pool.length - 120);
            setResults(picked);
            setLoading(false);
            return;
          }
        }
        // 书源没搜到 / 搜索失败：退回演示书目，保证页面不空白
        setResults(demoPicked);
        setRecoSource(`书源「${recoKeyword}」暂无结果 · 当前为演示书目，可点「换一批」重试`);
        setLoading(false);
      }, 60);
      return () => {
        cancelled = true;
        if (timer) clearTimeout(timer);
      };
    }
    if (!bridge.ok) {
      setLoading(false);
      setResults(filterDemo(kw, chip));
      return;
    }
    setLoading(true);
    timer = setTimeout(async () => {
      const ext = chip === 'epub' ? 'epub' : chip === 'pdf' ? 'pdf' : '';
      const res = await searchBooks(bridge.base.trim().replace(/\/+$/, ''), kw, {
        ext: ext || undefined,
        limit: 20,
      });
      if (cancelled) return;
      if (res.ok) {
        let books = res.books;
        if (chip === 'zh') books = books.filter((b) => /中文|chinese|chi/i.test(b.lang));
        if (chip === 'en') books = books.filter((b) => /english|eng/i.test(b.lang));
        setResults(books);
      } else {
        setResults(filterDemo(kw, chip));
        showToast(res.error || '搜索失败');
      }
      setLoading(false);
    }, 420);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [query, chip, bridge.ok, bridge.base, bridge.version, recoSeed, recoKeyword, showToast]);

  const statusText = bridge.ok
    ? `已连接 zlib${bridge.version ? ` · ${bridge.version}` : ''}${
        bridge.loggedIn === false ? ' · 账号未登录' : ''
      }`
    : bridge.checking
      ? '正在连接…'
      : '未连接 zlib，当前为演示数据';

  const showStatusRow = bridge.checking || !bridge.ok || bridge.loggedIn === false;

  const footerNote = isReco
    ? bridge.ok
      ? '推荐书目随机取自书源 zlib · 点「换一批」继续换关键词或从当前书目的作者、书名里发现新书'
      : '以上为内置演示书目 · 连接书源后可推荐 / 搜索真实书籍'
    : bridge.ok
      ? '结果来自书源 · 点任意一本查看详情并下载'
      : '以上为内置演示书目 · 连接书源后可搜索真实结果';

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
        keyboardShouldPersistTaps="handled"
      >
        {desktop ? (
          <Rise style={styles.deskHead} distance={6} duration={360}>
            <View>
              <Text style={styles.deskTitle} accessibilityRole="header">
                找书
              </Text>
              <Text style={styles.deskSub}>书名 / 作者 / ISBN · 找到后加入书架或下载到本机</Text>
            </View>
            <View style={styles.deskTools}>
              <GlassCircle icon="plug" size={36} iconSize={17} label="重新连接书源" onPress={() => checkBridge(false)} />
            </View>
          </Rise>
        ) : (
          <Rise distance={6} duration={360}>
            <ScreenHeader
              title="找书"
              sub="书名 / 作者 / ISBN"
              rightIcon="plug"
              rightLabel="重新连接书源"
              onRightPress={() => checkBridge(false)}
              inlineRight
            />
          </Rise>
        )}

        <Rise style={[styles.body, desktop && styles.bodyDesk]} delay={50}>
          <View style={[desktop && styles.filterRow]}>
          {/* 搜索框：10px 圆角纸面控件 */}
          <View style={[styles.searchField, desktop && styles.searchFieldDesk]}>
            <Icon name="search" size={16} color={colors.ink2} />
            <TextInput
              style={styles.input}
              placeholder="输入书名或作者"
              placeholderTextColor={colors.ink3}
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="搜索书名或作者"
            />
            {query.length > 0 ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="清空搜索">
                <Icon name="close" size={16} color={colors.ink2} />
              </Pressable>
            ) : null}
          </View>

          {/* 筛选：8px 圆角分段片 */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: desktop ? 0 : 0 }}
            contentContainerStyle={[styles.chips, desktop && { paddingTop: 0, paddingBottom: 0 }]}
          >
            {CHIPS.map((c) => {
              const on = chip === c.key;
              return (
                <ScalePressable
                  key={c.key}
                  scaleTo={0.93}
                  style={[styles.chip, on && styles.chipOn]}
                  onPress={() => setChip(c.key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{c.label}</Text>
                </ScalePressable>
              );
            })}
          </ScrollView>
          </View>

          {/* 状态：仅在连接中 / 未连接 / 未登录时出现，正常连接时保持页面干净 */}
          {showStatusRow ? (
            <View style={styles.statusRow}>
              <View style={[styles.statusDot, { backgroundColor: bridge.ok ? colors.tint : colors.ink3 }]} />
              <Text style={styles.statusText} numberOfLines={2}>
                {statusText}
              </Text>
              {!bridge.ok && !bridge.checking ? (
                <Pressable onPress={() => checkBridge(false)} hitSlop={8} accessibilityRole="button">
                  <Text style={styles.statusLink}>连接</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </Rise>

        {isReco ? (
          <View style={[styles.recoHead, desktop && styles.recoHeadDesk]}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.recoTitle}>为你推荐</Text>
              <Text style={styles.recoSub} numberOfLines={1}>
                {recoSource || (bridge.ok ? '正在从书源挑选…' : '内置演示书目')}
              </Text>
            </View>
            <Pressable
              testID="reco-refresh"
              onPress={() => {
                setRecoKeyword(nextRecoKeyword());
                setRecoSeed(Math.floor(Math.random() * 100000));
              }}
              style={({ pressed }) => [styles.recoRefresh, pressed && { opacity: 0.65 }]}
              accessibilityRole="button"
              accessibilityLabel="换一批推荐"
            >
              <Icon name="refresh" size={14} color={colors.ink2} />
              <Text style={styles.recoRefreshTxt}>换一批</Text>
            </Pressable>
          </View>
        ) : null}

        {loading ? (
          <Pulse min={0.55} duration={720}>
          <GlassPanel r={radius.panel} style={desktop ? styles.panelDesk : { marginHorizontal: 16, marginTop: 8 }}>
            {[0, 1, 2, 3].map((i) => (
              <View key={i} style={styles.skeletonRow}>
                <View style={styles.skCover} />
                <View style={{ flex: 1, paddingTop: 6 }}>
                  <View style={[styles.skLine, { width: '62%' }]} />
                  <View style={[styles.skLine, { width: '38%', marginTop: 10, height: 12 }]} />
                </View>
              </View>
            ))}
          </GlassPanel>
          </Pulse>
        ) : results.length === 0 ? (
          <Rise style={styles.empty}>
            <EmptyMark size={104} />
            <Text style={[styles.emptyTitle, { marginTop: 10 }]}>没有找到</Text>
            <Text style={styles.emptyText}>换个关键词，或去掉格式筛选</Text>
          </Rise>
        ) : (
          <GlassPanel r={radius.panel} style={desktop ? styles.panelDesk : { marginHorizontal: 16, marginTop: 8 }}>
            {results.map((b, i) => (
              <Rise key={`${query}|${chip}|${recoSeed}|${b.id}`} delay={Math.min(i, 6) * 30} distance={8}>
              <Pressable
                style={({ pressed }) => [styles.row, pressed && { backgroundColor: 'rgba(17,17,19,0.04)' }]}
                onPress={() => setDetail(b)}
                accessibilityRole="button"
                accessibilityLabel={`${b.title}，${b.author}，${b.ext}`}
              >
                <View style={{ width: desktop ? 46 : 44 }}>
                  <Cover book={b} size="xs" width={desktop ? 46 : 44} />
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {b.title}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {b.author} · {b.year} · {b.ext}
                  </Text>
                </View>
                <Text style={styles.rowValue}>{b.size}</Text>
                <Icon name="chevron" size={14} color={colors.ink3} strokeWidth={2} />
                {i < results.length - 1 ? <View style={styles.separator} /> : null}
              </Pressable>
              </Rise>
            ))}
          </GlassPanel>
        )}

        <Text style={[styles.hint, desktop && styles.hintDesk]}>{footerNote}</Text>
      </ScrollView>

      <BookDetailSheet book={detail} onClose={() => setDetail(null)} onDownloadDone={showDownloadDone} />
      <DownloadDoneSheet visible={!!downloadDone} info={downloadDone} onClose={() => setDownloadDone(null)} />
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
  content: { paddingBottom: 140 },
  contentDesk: {
    width: '100%',
    maxWidth: DESK_MAX_W,
    alignSelf: 'center',
    paddingHorizontal: DESK_PAD_X,
    paddingTop: 28,
    paddingBottom: 64,
  },
  deskHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  deskTitle: {
    fontFamily: fonts.sans,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '600',
    letterSpacing: -0.4,
    color: colors.ink,
  },
  deskSub: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 20, color: colors.ink2, marginTop: 4 },
  deskTools: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  body: { paddingHorizontal: 16 },
  bodyDesk: { paddingHorizontal: 0, marginTop: 28 },
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  searchFieldDesk: { marginTop: 0, flex: 1, maxWidth: 640, height: 46, paddingHorizontal: 16 },
  panelDesk: { marginHorizontal: 0, marginTop: 12 },
  hintDesk: { paddingHorizontal: 0, fontSize: 13, lineHeight: 19, marginTop: 16 },
  searchField: {
    marginTop: 12,
    height: 46,
    borderRadius: radius.control,
    backgroundColor: colors.glass,
    borderWidth: 0.75,
    borderColor: colors.hairline,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    minWidth: 0,
    padding: 0,
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 22,
    color: colors.ink,
    outlineStyle: 'none',
  } as object,
  chips: { paddingTop: 12, paddingBottom: 2, gap: 8, alignItems: 'center' },
  chip: {
    height: 30,
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: 'transparent',
    justifyContent: 'center',
  },
  chipOn: {
    backgroundColor: colors.ink,
  },
  chipText: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, fontWeight: '500', color: colors.ink2 },
  chipTextOn: { fontWeight: '500', color: colors.canvas },
  recoHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    marginTop: 18,
    marginBottom: 2,
  },
  recoHeadDesk: { paddingHorizontal: 0, marginTop: 24 },
  recoTitle: { fontFamily: fonts.sans, fontSize: 17, lineHeight: 23, fontWeight: '600', color: colors.ink },
  recoSub: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 18, color: colors.ink2, marginTop: 2 },
  recoRefresh: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: colors.well,
  },
  recoRefreshTxt: { fontFamily: fonts.sans, fontSize: 12.5, lineHeight: 17, fontWeight: '500', color: colors.ink2 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 14 },
  statusDot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, color: colors.ink2, flexShrink: 1 },
  statusLink: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, fontWeight: '500', color: colors.tint },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
    minHeight: 84,
  },
  rowBody: { flex: 1, minWidth: 0 },
  rowTitle: {
    fontFamily: fonts.sans,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: '400',
    color: colors.ink,
  },
  rowSub: {
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 20,
    color: colors.ink2,
    marginTop: 2,
  },
  rowValue: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 20, color: colors.ink2, ...tabular },
  separator: {
    position: 'absolute',
    left: 72,
    right: 0,
    bottom: 0,
    height: HAIR,
    backgroundColor: colors.hairline,
  },
  skeletonRow: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
    minHeight: 84,
    alignItems: 'center',
  },
  skCover: { width: 44, height: 63, borderRadius: radius.ribbon, backgroundColor: colors.well },
  skLine: { height: 14, borderRadius: 6, backgroundColor: colors.well },
  empty: { paddingVertical: 56, paddingHorizontal: 32, alignItems: 'center' },
  emptyTitle: { fontFamily: fonts.sans, fontSize: 20, lineHeight: 27, fontWeight: '500', color: colors.ink },
  emptyText: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 21, color: colors.ink2, marginTop: 4, textAlign: 'center' },
  hint: {
    paddingHorizontal: 20,
    marginTop: 14,
    fontFamily: fonts.sans,
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink2,
  },
});
