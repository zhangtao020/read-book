import { useEffect, useRef } from 'react';
import { Animated } from 'react-native';
import Ola from 'ola';

/**
 * Ola：让频繁变化的目标值平滑追随（三次 Hermite 插值，带速度连续性）。
 * 适合「滚动 / 连续输入」驱动的值：目标一直变，它从当前值和当前速度自然接管，不会一顿一顿。
 *
 * 返回 Animated.Value（只走 JS 端 setValue，直接驱动样式，不触发 React 重渲染）。
 * 用法：const progress = useOlaValue(scrollPercent, 280);
 */
export function useOlaValue(target: number, time = 280): Animated.Value {
  const anim = useRef(new Animated.Value(target)).current;
  const ola = useRef<ReturnType<typeof Ola> | null>(null);
  const raf = useRef<number | null>(null);
  const targetRef = useRef(target);
  const alive = useRef(true);

  if (!ola.current) ola.current = Ola({ v: target }, time);

  useEffect(() => {
    alive.current = true;
    targetRef.current = target;
    ola.current!.set({ v: target }, time);

    const tick = () => {
      if (!alive.current) {
        raf.current = null;
        return;
      }
      const v = ola.current!.v;
      const t = targetRef.current;
      if (Math.abs(v - t) <= 0.05) {
        anim.setValue(t);
        raf.current = null;
        return;
      }
      anim.setValue(v);
      raf.current = requestAnimationFrame(tick);
    };

    if (raf.current == null) raf.current = requestAnimationFrame(tick);
  }, [target, time, anim]);

  useEffect(
    () => () => {
      alive.current = false;
      if (raf.current != null) cancelAnimationFrame(raf.current);
      raf.current = null;
    },
    []
  );

  return anim;
}