/**
 * ola 1.x 没有自带类型声明，这里补一份最小可用声明（只用到对象形式）。
 * 用法：const pos = Ola({ v: 0 }, 280); pos.set({ v: 100 }); 读取 pos.v 即当前插值。
 */
declare module 'ola' {
  type OlaObject = Record<string, number> & {
    set(values: Record<string, number>, time?: number): void;
  };
  export default function Ola(initial: Record<string, number>, time?: number): OlaObject;
}