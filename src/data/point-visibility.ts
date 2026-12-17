import type { BrushBounds, GpuWhereCondition, SelectionStyle } from '../types.js';
import type { LodSizeCutoff } from './lod.js';

/** 列名と既定値を解決した後、空間検索と描画に同じ範囲を渡す。 */
export interface PointFilterRange {
  columnIndex: number;
  min: number;
  max: number;
  fade?: Required<GpuWhereCondition['fade']>;
}

/** 選択点の描画とポインター判定で共有する同じ世代のマスク。 */
export interface SelectionMask {
  flags: Uint32Array;
  ids?: number[];
}

/** 通常点のうち、直近の描画で間引きと表示範囲の判定に使った条件。 */
export interface PointSampling {
  bounds: BrushBounds;
  lodThreshold: number;
  cutoff?: LodSizeCutoff;
}

/** 選択結果の読み戻しを待っても、入力時点の表示条件でヒット判定する。 */
export interface PointPickState {
  filter?: PointSampling;
  hoverFlags?: Uint32Array;
  style: Required<SelectionStyle>;
  pointSizeScale: number;
  pointAlpha: number;
  forceSelectionActive: boolean;
}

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

/** 不一致は null を返し、範囲端に一致する点のフェード係数 0 と区別する。 */
export function pointFilterFade(
  index: number,
  visibilityFlags: Uint32Array,
  values: Float32Array,
  ranges: readonly PointFilterRange[]
): number | null {
  if (visibilityFlags.length && !(visibilityFlags[index >>> 5] & (1 << (index & 31)))) return null;
  if (!values.length || !ranges.length) return 1;
  let alpha = 1;
  for (const { columnIndex, min, max, fade } of ranges) {
    const value = values[index * 4 + columnIndex];
    if (!(value >= min && value <= max)) return null;
    if (fade && fade.width > 0) {
      if (fade.edges !== 'max') alpha *= Math.min(1, (value - min) / fade.width);
      if (fade.edges !== 'min') alpha *= Math.min(1, (max - value) / fade.width);
    }
  }
  return alpha;
}
