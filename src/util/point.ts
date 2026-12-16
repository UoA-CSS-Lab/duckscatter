import type { Color4f, SelectionStyle } from '../types.js';

/** 選択点の描画とヒット判定で、塗りの可視性と描画バッファー上の幅を共有する。 */
export function selectionAppearance(style?: Required<SelectionStyle>, pointAlpha = 1) {
  const color = style?.highlightSelected ? style.selectedColor : null;
  // 既定の強調だけは点の alpha と全体の pointAlpha を無視する。フィルターのフェードは別途適用する。
  const fillAlpha = style?.highlightSelected && !color ? 1 : pointAlpha;
  const addition = style?.highlightSelected ? style.selectedSizeAddition : 0;
  const width =
    style && pointAlpha > 0 && style.selectedOutlineColor.a > 0 ? style.selectedOutlineWidth : 0;
  return {
    color,
    fillAlpha,
    visible: fillAlpha > 0 && (!color || color.a > 0),
    addition: Number.isFinite(addition) && addition > 0 ? addition : 0,
    outline: Number.isFinite(width) && width > 0 ? width : 0,
  };
}

/** 倍率を適用してから半径を加算する。サイズ 0 の非表示点は選択しても復活させない。 */
export function pointFillRadius(size: number, scale: number, addition: number): number {
  const base = Math.abs(size * scale);
  return base > 0 && Number.isFinite(base) ? base + addition : 0;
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
