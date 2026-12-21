/**
 * shifty 的 package.json exports 只暴露了 JS 入口、没带 types 条件，
 * TS 在 "moduleResolution: bundler" 下解析不到自带声明，这里补一份最小声明。
 */
declare module 'shifty' {
  type State = Record<string, number>;
  type EasingFn = ((t: number) => number) & { displayName?: string };
  type TweenConfig = {
    from?: State;
    to?: State;
    duration?: number;
    delay?: number;
    easing?: string | EasingFn;
    render?: (state: State, timeElapsed: number, data: unknown) => void;
    start?: () => void;
    finish?: () => void;
  };
  type TweenHandle = {
    stop(): void;
    then?: (resolve?: () => void, reject?: (e: unknown) => void) => Promise<void>;
  };
  export function tween(config?: TweenConfig): TweenHandle;
  export function setBezierFunction(name: string, x1: number, y1: number, x2: number, y2: number): EasingFn;
  export const VERSION: string;
}