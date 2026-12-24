import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon } from './Icon';
import { PrimaryButton, SecondaryButton } from './Glass';
import { Sheet } from './Sheet';
import { fonts, radius, type Palette } from '../theme';
import { usePalette } from '../display';
import { saveOriginalFile, webSavePlatform } from '../books/download';

export type DownloadDoneInfo = {
  name: string;
  bytes?: Uint8Array;
  readable: boolean;
  cloudPending?: boolean;
  /** 原始格式未保留，已按正文导出为 TXT */
  converted?: boolean;
  /** 导出方式或兜底原因说明 */
  note?: string;
};

type Props = {
  visible: boolean;
  info: DownloadDoneInfo | null;
  onClose: () => void;
};

/**
 * 下载完成面板：明确告诉用户原始文件去了哪里，并给出该设备的保存方式。
 * - iPhone / iPad：提供「保存到“文件”」按钮，走系统分享面板，用户自己选存储位置；
 * - Android / 电脑：显示默认下载目录，并支持重新保存原始文件。
 */
export function DownloadDoneSheet({ visible, info, onClose }: Props) {
  const { colors, styles } = useThemed();
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [saveErr, setSaveErr] = useState('');

  useEffect(() => {
    if (visible) {
      setSaving(false);
      setSaveMsg('');
      setSaveErr('');
    }
  }, [visible, info?.name]);

  if (!info) return null;
  const plat = webSavePlatform();
  const hasBytes = !!info.bytes && info.bytes.length > 0;
  const canSave = plat !== 'native' && (hasBytes || !!info.name);

  const hint =
    plat === 'ios'
      ? {
          title: '文件保存位置',
          lines: [
            '点下方「保存到“文件”」，在弹出的系统面板里选择「存储到“文件”」，再选择「我的 iPhone」或「iCloud 云盘」即可。',
            info.converted
              ? '不保存文件也可以：正文已经存在本机书架，断网也能继续阅读。'
              : info.readable
                ? '不保存原始文件也可以：正文已经存在本机书架，断网也能继续阅读。'
                : '该格式正文暂不能解析，建议先把原始文件保存到「文件」里。',
          ],
        }
      : plat === 'android'
        ? {
            title: '文件保存位置',
            lines: [
              '文件保存在手机「文件管理 → Download」文件夹，也可以在浏览器「下载内容」里查看。',
              info.readable
                ? '正文已经存在本机书架，断网也能继续阅读。'
                : '该格式正文暂不能解析，原始文件已保留下载。',
            ],
          }
        : plat === 'desktop'
          ? {
              title: info.converted ? 'TXT 文件保存位置' : '文件保存位置',
              lines: [
                `${info.converted ? 'TXT 文件' : '原始文件'}已交给浏览器保存到默认下载目录；Windows 通常为「此电脑 → 下载」（C:\\Users\\<用户名>\\Downloads），macOS 为「下载」文件夹，Chrome / Edge 可按 Ctrl+J 查看实际路径。`,
                info.readable
                  ? '正文已经存在本机书架，断网也能继续阅读。'
                  : '该格式正文暂不能解析，原始文件已保留下载。',
              ],
            }
          : {
              title: '保存位置',
              lines: ['正文已保存在本机书架，可在应用内直接阅读。'],
            };

  const onSave = async () => {
    if (saving) return;
    setSaving(true);
    setSaveMsg('');
    setSaveErr('');
    const res = await saveOriginalFile(info.name, info.bytes);
    setSaving(false);
    if (res.ok) {
      setSaveMsg(
        res.method === 'share'
          ? '已打开系统面板，选择「存储到“文件”」即可。'
          : '已重新触发下载，请在浏览器默认下载目录查看（Chrome / Edge 按 Ctrl+J 可看实际路径）。'
      );
    } else if (res.canceled) {
      setSaveMsg('已取消保存。');
    } else {
      setSaveErr(res.error || '保存失败，请重试');
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose}>
      <View style={styles.body} testID="download-done-sheet">
        <View style={styles.head}>
          <View style={styles.iconWrap}>
            <Icon name="check" size={20} color={colors.tint} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.title}>
              {info.converted ? '已导出为 TXT' : info.readable ? '已下载到本机' : '文件已下载'}
            </Text>
            <Text style={styles.fileName} numberOfLines={2} selectable>
              {info.name}
            </Text>
          </View>
        </View>

        {info.converted ? (
          <Text style={styles.lead}>
            {info.note || '原始格式未保存在本机，已把正文导出为 TXT 文本文件。'}
            {info.cloudPending ? ' 同时正在后台同步到云端。' : ''}
          </Text>
        ) : info.readable ? (
          <Text style={styles.lead}>
            正文已保存到本机书架，之后断网也可以直接阅读。
            {info.cloudPending ? ' 同时正在后台同步到云端。' : ''}
          </Text>
        ) : (
          <Text style={styles.lead}>文件已保存，但该格式的正文暂不能解析；可先把原始文件存到手机上。</Text>
        )}

        <View style={styles.locationCard}>
          <Text style={styles.locationK}>{hint.title}</Text>
          {hint.lines.map((line, i) => (
            <Text key={i} style={styles.locationLine}>
              {line}
            </Text>
          ))}
        </View>

        {saveMsg ? <Text style={styles.saveOk}>{saveMsg}</Text> : null}
        {saveErr ? <Text style={styles.saveErr}>{saveErr}</Text> : null}

        {plat === 'ios' && canSave ? (
          <>
            <PrimaryButton
              label={
                saving
                  ? '正在打开系统面板…'
                  : info.converted
                    ? '保存 TXT 到「文件」'
                    : '保存原始文件到「文件」'
              }
              icon="download"
              onPress={onSave}
              busy={saving}
              style={{ marginTop: 16 }}
            />
            <SecondaryButton label={info.readable ? '直接开始阅读' : '知道了'} onPress={onClose} style={{ marginTop: 10 }} />
          </>
        ) : (
          <>
            <PrimaryButton
              label={info.readable ? '开始阅读' : '知道了'}
              onPress={onClose}
              style={{ marginTop: 16 }}
            />
            {canSave && hasBytes ? (
              <SecondaryButton
                label={
                  saving
                    ? '正在保存…'
                    : info.converted
                      ? '再保存一份 TXT'
                      : '再保存一份原始文件'
                }
                onPress={onSave}
                style={{ marginTop: 10 }}
              />
            ) : null}
          </>
        )}
      </View>
    </Sheet>
  );
}

/** 主题化样式：色板随日间 / 深夜切换重建 */
function useThemed() {
  const colors = usePalette();
  const styles = React.useMemo(() => makeStyles(colors), [colors]);
  return { colors, styles };
}

const makeStyles = (colors: Palette) => StyleSheet.create({
  body: { paddingHorizontal: 22, paddingTop: 20, paddingBottom: 8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.well,
  },
  title: { fontFamily: fonts.sans, fontSize: 20, lineHeight: 26, fontWeight: '700', color: colors.ink },
  fileName: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 18, color: colors.ink2, marginTop: 2 },
  lead: { fontFamily: fonts.sans, fontSize: 14, lineHeight: 22, color: colors.ink2, marginTop: 14 },
  locationCard: {
    marginTop: 14,
    padding: 14,
    borderRadius: radius.panel,
    backgroundColor: colors.canvas,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.hairline,
  },
  locationK: {
    fontFamily: fonts.sans,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.ink3,
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  locationLine: { fontFamily: fonts.sans, fontSize: 13.5, lineHeight: 21, color: colors.ink },
  saveOk: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 19, color: colors.tint, marginTop: 10 },
  saveErr: { fontFamily: fonts.sans, fontSize: 13, lineHeight: 19, color: colors.error, marginTop: 10 },
});