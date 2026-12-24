import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Atmosphere } from '../components/Atmosphere';
import { GlassPanel } from '../components/Glass';
import { Icon } from '../components/Icon';
import { fonts, radius, tabular, type Palette } from '../theme';
import { usePalette } from '../display';
import { useStore } from '../store';
import { useIsDesktop } from '../layout';

type Mode = 'login' | 'register';

/** 账号门禁：未登录时展示，登录 / 注册成功后由 App 切换到书架 */
export function AuthScreen() {
  const { colors, styles } = useThemed();
  const { login, register, showToast } = useStore();
  const desktop = useIsDesktop();
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const confirmRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [kbHeight, setKbHeight] = useState(0);

  // 监听软键盘高度（iOS 用 will 事件更跟手，Android 只有 did 事件；Web 不处理）
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => {
      const h = e?.endCoordinates?.height ?? 0;
      setKbHeight(h);
      // 键盘升起后把表单滚到底部，保证密码 / 确认密码框完整露出
      if (revealTimer.current) clearTimeout(revealTimer.current);
      revealTimer.current = setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      }, Platform.OS === 'ios' ? 260 : 140);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKbHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
      if (revealTimer.current) clearTimeout(revealTimer.current);
    };
  }, []);

  // 聚焦密码类输入框时，延迟滚动到底部，避免被键盘遮挡
  const revealPasswordFields = () => {
    if (revealTimer.current) clearTimeout(revealTimer.current);
    revealTimer.current = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, Platform.OS === 'ios' ? 280 : 160);
  };

  const switchMode = (next: Mode) => {
    if (busy || next === mode) return;
    setMode(next);
    setError('');
    setConfirm('');
  };

  const submit = async () => {
    if (busy) return;
    const name = username.trim();
    if (name.length < 3) {
      setError('账号至少 3 位');
      return;
    }
    if (password.length < 6) {
      setError('密码至少 6 位');
      return;
    }
    if (mode === 'register' && password !== confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const res = mode === 'login' ? await login(name, password) : await register(name, password);
      if (!res.ok) {
        setError(res.error || (mode === 'login' ? '登录失败，请重试' : '注册失败，请重试'));
        return;
      }
      showToast(mode === 'login' ? `欢迎回来，${res.user?.username || name}` : '注册成功，已登录');
    } catch (e) {
      setError(e instanceof Error ? e.message : '网络异常，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root}>
      <Atmosphere mode="quiet" />
      <View style={{ flex: 1 }}>
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={[
            styles.content,
            desktop && styles.contentDesk,
            {
              paddingTop: Math.max(insets.top, 20) + (desktop ? 40 : 46),
              paddingBottom: (kbHeight > 0 ? kbHeight + 28 : Math.max(insets.bottom, 20) + 28),
            },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
          showsVerticalScrollIndicator={false}
        >
          <View style={[styles.wrap, desktop && styles.wrapDesk]}>
            <View style={styles.brand}>
              <View style={styles.mark}>
                <Icon name="shelf" size={26} color={colors.cream} strokeWidth={1.6} />
              </View>
              <Text style={styles.title} accessibilityRole="header">
                藏卷读书
              </Text>
              <Text style={styles.subtitle}>
                登录同一个账号，书架、文件夹、阅读进度与书籍正文在所有设备同步。
              </Text>
            </View>

            <GlassPanel r={20} style={styles.card}>
              <View style={styles.tabs} accessibilityRole="tablist">
                <Pressable
                  onPress={() => switchMode('login')}
                  disabled={busy}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: mode === 'login' }}
                  accessibilityLabel="登录"
                  style={[styles.tab, mode === 'login' && styles.tabOn]}
                >
                  <Text style={[styles.tabTxt, mode === 'login' && styles.tabTxtOn]}>登录</Text>
                </Pressable>
                <Pressable
                  onPress={() => switchMode('register')}
                  disabled={busy}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: mode === 'register' }}
                  accessibilityLabel="注册"
                  style={[styles.tab, mode === 'register' && styles.tabOn]}
                >
                  <Text style={[styles.tabTxt, mode === 'register' && styles.tabTxtOn]}>注册</Text>
                </Pressable>
              </View>

              <View style={styles.form}>
                <View style={styles.field}>
                  <Text style={styles.label}>账号</Text>
                  <TextInput
                    testID="auth-username"
                    value={username}
                    onChangeText={(v) => {
                      setUsername(v);
                      if (error) setError('');
                    }}
                    placeholder="3–32 位字母、数字或中文"
                    placeholderTextColor={colors.ink3}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="username"
                    editable={!busy}
                    returnKeyType="next"
                    onSubmitEditing={() => passwordRef.current?.focus()}
                    style={styles.input}
                    selectionColor={colors.tint}
                  />
                </View>

                <View style={styles.field}>
                  <Text style={styles.label}>密码</Text>
                  <TextInput
                    ref={passwordRef}
                    testID="auth-password"
                    value={password}
                    onChangeText={(v) => {
                      setPassword(v);
                      if (error) setError('');
                    }}
                    placeholder="至少 6 位"
                    placeholderTextColor={colors.ink3}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    editable={!busy}
                    onFocus={revealPasswordFields}
                    returnKeyType={mode === 'register' ? 'next' : 'go'}
                    onSubmitEditing={() => (mode === 'register' ? confirmRef.current?.focus() : void submit())}
                    style={styles.input}
                    selectionColor={colors.tint}
                  />
                </View>

                {mode === 'register' ? (
                  <View style={styles.field}>
                    <Text style={styles.label}>确认密码</Text>
                    <TextInput
                      ref={confirmRef}
                      testID="auth-confirm"
                      value={confirm}
                      onChangeText={(v) => {
                        setConfirm(v);
                        if (error) setError('');
                      }}
                      placeholder="再输入一次密码"
                      placeholderTextColor={colors.ink3}
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      autoComplete="new-password"
                      editable={!busy}
                      onFocus={revealPasswordFields}
                      returnKeyType="go"
                      onSubmitEditing={() => void submit()}
                      style={styles.input}
                      selectionColor={colors.tint}
                    />
                  </View>
                ) : null}

                {error ? (
                  <Text testID="auth-error" style={styles.error} accessibilityLiveRegion="polite">
                    {error}
                  </Text>
                ) : null}

                <Pressable
                  testID="auth-submit"
                  onPress={() => void submit()}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={mode === 'login' ? '登录' : '注册并登录'}
                  style={({ pressed }) => [styles.submit, (pressed || busy) && { opacity: 0.82 }]}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color={colors.cream} />
                  ) : (
                    <Text style={styles.submitTxt}>{mode === 'login' ? '登录' : '注册并登录'}</Text>
                  )}
                </Pressable>
              </View>

              <Text style={styles.footnote}>
                {mode === 'login'
                  ? '还没有账号？点上方「注册」创建，书架与进度会绑定到该账号。'
                  : '账号支持中文、字母、数字等 3–32 位；密码至少 6 位。'}
              </Text>
            </GlassPanel>

            <Text style={styles.serverHint}>书架与正文保存在你的藏卷服务中 · 不与其他账号混用</Text>
          </View>
        </ScrollView>
      </View>
    </View>
  );
}

const HAIR = StyleSheet.hairlineWidth;
const SERIF = Platform.select({
  ios: 'Songti SC',
  android: 'serif',
  web: '"Songti SC", "Noto Serif SC", "Source Han Serif SC", Georgia, serif',
  default: 'serif',
}) as string;

/** 主题化样式：色板随日间 / 深夜切换重建 */
function useThemed() {
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  content: { flexGrow: 1, paddingHorizontal: 20, justifyContent: 'center' },
  contentDesk: { paddingHorizontal: 40 },
  wrap: { width: '100%', maxWidth: 420, alignSelf: 'center' },
  wrapDesk: { maxWidth: 440 },
  brand: { alignItems: 'center', marginBottom: 26 },
  mark: {
    width: 56,
    height: 56,
    borderRadius: 17,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontFamily: SERIF,
    fontSize: 28,
    lineHeight: 35,
    fontWeight: '700',
    letterSpacing: 1,
    color: colors.ink,
  },
  subtitle: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    lineHeight: 20,
    color: colors.ink2,
    textAlign: 'center',
    marginTop: 8,
    maxWidth: 300,
  },
  card: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 20 },
  tabs: {
    flexDirection: 'row',
    backgroundColor: colors.well,
    borderRadius: radius.tile,
    padding: 3,
    gap: 3,
  },
  tab: {
    flex: 1,
    height: 38,
    borderRadius: radius.tile - 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabOn: {
    backgroundColor: colors.glass,
    borderWidth: HAIR,
    borderColor: colors.hairline,
  },
  tabTxt: { fontFamily: fonts.sans, fontSize: 15, lineHeight: 20, fontWeight: '500', color: colors.ink2 },
  tabTxtOn: { color: colors.ink, fontWeight: '700' },
  form: { marginTop: 18, gap: 14 },
  field: { gap: 6 },
  label: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.ink2 },
  input: {
    height: 46,
    borderRadius: radius.tile,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.glassClear,
    paddingHorizontal: 13,
    fontFamily: fonts.sans,
    fontSize: 16,
    color: colors.ink,
    ...Platform.select({
      web: ({ outlineStyle: 'none' } as object),
      default: {},
    }),
  },
  error: {
    fontFamily: fonts.sans,
    fontSize: 13,
    lineHeight: 18,
    color: colors.error,
    backgroundColor: colors.error + '16',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    overflow: 'hidden',
  },
  submit: {
    height: 48,
    borderRadius: radius.tile,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  submitTxt: { fontFamily: fonts.sans, fontSize: 16, lineHeight: 22, fontWeight: '600', color: colors.cream, ...tabular },
  footnote: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.ink2,
    marginTop: 16,
    textAlign: 'center',
  },
  serverHint: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: colors.ink3,
    textAlign: 'center',
    marginTop: 18,
  },
});