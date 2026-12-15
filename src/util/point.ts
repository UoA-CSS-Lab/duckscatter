import type { Color4f, SelectionStyle } from '../types.js';

/** 選択点の描画とヒット判定に使う倍率と外側の線幅。線幅にはズームを掛けない。 */
export function selectionMetrics(style?: Required<SelectionStyle>) {
  const width = style?.selectedOutlineWidth ?? 0;
  return {
    multiplier: style?.highlightSelected ? style.selectedSizeScale : 1,
    outline:
      style && style.selectedOutlineColor.a > 0 && Number.isFinite(width) && width > 0 ? width : 0,
  };
}

/**
 * 行データからポイントの色を取得する
 * @param row 行データ
 * @returns RGBAカラーオブジェクト
 */
export function getPointColor(row: Record<string, any>): Color4f {
  const argbRaw = row['__color__'];
  if (argbRaw == null) {
    return { r: 0.3, g: 0.3, b: 0.8, a: 0.3 };
  }
  const argb = typeof argbRaw === 'bigint' ? Number(argbRaw) : argbRaw;
  return {
    a: ((argb >>> 24) & 0xff) / 255,
    r: ((argb >>> 16) & 0xff) / 255,
    g: ((argb >>> 8) & 0xff) / 255,
    b: (argb & 0xff) / 255,
  };
}

/**
 * 行データからポイントのサイズを取得する
 * @param row 行データ
 * @returns ポイントサイズ
 */
export function getPointSize(row: Record<string, any>): number {
  const size = row['__size__'];
  if (size == null) {
    return 3;
  }
  return size;
}
