import { useEffect, useRef, useState } from 'react';
import { tween, setBezierFunction } from 'shifty';

let easingReady = false;

function ensureEasing() {
  if (easingReady) return;
  easingReady = true;
  try {
    // 与全局一致的 iOS 式减速曲线：ease-out cubic-bezier(0.22, 1, 0.36, 1)
    setBezierFunction('cangjuanOut', 0.22, 1, 0.36, 1);
  } catch {
    // 重复注册时忽略
  }
}

type TweenHandle = ReturnType<typeof tween>;

/**
 * Shifty：可中断补间。
 * 目标值在动画途中变化时，旧补间立即停止、从「当前值」接管重新补间——不回跳、不排队。
 * 缓动使用注册到 Shifty 的自定义贝塞尔 `cangjuanOut`。
 *
 * @param target   目标值（变化即触发补间）
 * @param opts.from 起始值（默认等于首次的 target；书架 Hero 传 0 做入场滚动）
 * @param opts.duration 补间时长 ms
 * @param opts.onFrame 每帧回调（原始小数），可直接写入 Animated.Value（如进度带书签点）
 */
export function useShiftyNumber(
  target: number,
  opts?: { duration?: number; from?: number; onFrame?: (v: number) => void }
): number {
  const duration = opts?.duration ?? 720;
  const from = opts?.from ?? target;
  const [value, setValue] = useState(from);
  const current = useRef(from);
  const handle = useRef<TweenHandle | null>(null);
  const frameRef = useRef(opts?.onFrame);
  frameRef.current = opts?.onFrame;

  useEffect(() => {
    ensureEasing();
    const cur = current.current;
    if (cur === target) {
      frameRef.current?.(target);
      return;
    }
    try {
      handle.current?.stop();
    } catch {
      // 已结束则忽略
    }
    let cancelled = false;
    const h = tween({
      from: { v: cur },
      to: { v: target },
      duration,
      easing: 'cangjuanOut',
      render: (state: Record<string, number>) => {
        if (cancelled) return;
        const v = state.v;
        current.current = v;
        setValue(v);
        frameRef.current?.(v);
      },
      finish: () => {
        if (cancelled) return;
        current.current = target;
        setValue(target);
        frameRef.current?.(target);
      },
    });
    handle.current = h;
    return () => {
      cancelled = true;
      try {
        h.stop();
      } catch {
        // noop
      }
    };
  }, [target, duration]);

  return value;
}