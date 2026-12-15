import { MAX_GPU_FILTER_COLUMNS } from '../constants.js';
import type { BrushBounds, FilteredPointDisplayMode, SelectionStyle } from '../types.js';
import type { LodSizeCutoff } from '../data/lod.js';

/** WGSL の Uniforms、FilterUniforms、BrushUniforms のサイズ（byte）。 */
export const RENDER_UNIFORM_SIZE = 208;
export const FILTER_UNIFORM_SIZE = 80;
export const BRUSH_UNIFORM_SIZE = 80;

export interface FilterRange {
  columnIndex: number;
  min: number;
  max: number;
}

export interface RenderFilterCondition extends FilterRange {
  fade?: { width: number; edges: 'both' | 'min' | 'max' };
}

/** 描画・絞り込み・ブラシで共有するフィルター列と範囲。 */
export function packFilterRanges(conditions: readonly RenderFilterCondition[]) {
  const min = Array<number>(MAX_GPU_FILTER_COLUMNS).fill(-Infinity);
  const max = Array<number>(MAX_GPU_FILTER_COLUMNS).fill(Infinity);
  const fadeWidth = Array<number>(MAX_GPU_FILTER_COLUMNS).fill(0);
  let activeMask = 0;
  let fadeEdges = 0;

  for (const { columnIndex: column, min: lower, max: upper, fade } of conditions) {
    if (!(column >= 0 && column < MAX_GPU_FILTER_COLUMNS)) continue;
    activeMask |= 1 << column;
    min[column] = lower;
    max[column] = upper;
    if (fade && fade.width > 0) {
      fadeWidth[column] = fade.width;
      // 各列に 2 ビットを使う。下端と上端を別々に有効化する。
      if (fade.edges !== 'max') fadeEdges |= 1 << (2 * column);
      if (fade.edges !== 'min') fadeEdges |= 1 << (2 * column + 1);
    }
  }
  return { min, max, activeMask, fadeWidth, fadeEdges };
}

type FilterRanges = ReturnType<typeof packFilterRanges>;

interface RenderUniformOptions {
  viewMatrix: Float32Array;
  zoomScale: number;
  width: number;
  height: number;
  pointAlpha: number;
  pointSizeScale: number;
  filters: FilterRanges;
  selection: Required<SelectionStyle>;
  forceSelectionActive: boolean;
  clampReceded: boolean;
  recededColor: readonly [number, number, number] | null;
}

/** WGSL の Uniforms に合わせ、浮動小数と整数を同じバッファに配置する。 */
export function encodeRenderUniforms(options: RenderUniformOptions): ArrayBuffer {
  const buffer = new ArrayBuffer(RENDER_UNIFORM_SIZE);
  const f = new Float32Array(buffer);
  const u = new Uint32Array(buffer);
  f.set(options.viewMatrix, 0);
  f.set(
    [options.zoomScale, options.width, options.height, options.pointAlpha, options.pointSizeScale],
    16
  );
  u[22] = options.filters.fadeEdges;
  // vec4 の直前の空き 4 バイトに線幅を入れ、既存の各フィールドの位置を保つ。
  const { selectedOutlineWidth: width, selectedOutlineColor: outline } = options.selection;
  f[23] = Number.isFinite(width) && width > 0 && outline.a > 0 ? width : 0;
  f.set(options.filters.min, 24);
  f.set(options.filters.max, 28);
  f.set(options.filters.fadeWidth, 32);
  const { selectedColor, unselectedAlpha, selectedSizeScale, highlightSelected } =
    options.selection;
  f.set([selectedColor.r, selectedColor.g, selectedColor.b, selectedColor.a], 36);
  f[40] = unselectedAlpha;
  f[41] = selectedSizeScale;
  f[42] = highlightSelected ? 1 : 0;
  f[43] = options.forceSelectionActive ? 1 : 0;
  u[44] = options.clampReceded ? 2 : 0;
  const rgb = options.recededColor;
  f.set(rgb ? [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255] : [-1, -1, -1], 45);
  f.set([outline.r, outline.g, outline.b, outline.a], 48);
  return buffer;
}

/** 受動層は描画モードだけを差し替える。フィルター不一致点はフェードを無効にする。 */
export function encodeRenderPassUniforms(
  main: ArrayBuffer,
  pass: 'receded' | 'filtered'
): ArrayBuffer {
  const buffer = main.slice(0);
  const u = new Uint32Array(buffer);
  u[44] = pass === 'receded' ? 1 : 0;
  if (pass === 'filtered') {
    new Float32Array(buffer)[21] = 1;
    u[22] = 0;
  }
  return buffer;
}

interface PointFilterOptions {
  bounds: BrushBounds;
  totalCount: number;
  filters: FilterRanges;
  whereFilterEnabled: boolean;
}

function writeBounds(view: Float32Array, bounds: BrushBounds): void {
  view.set([bounds.minX, bounds.minY, bounds.maxX, bounds.maxY], 0);
}

export interface DrawFilter extends PointFilterOptions {
  lodThreshold: number;
  cutoff?: LodSizeCutoff;
  filteredDisplayMode: FilteredPointDisplayMode;
}

/** 表示範囲と LOD を WGSL の FilterUniforms に合わせる。 */
export function encodeFilterUniforms(options: DrawFilter): ArrayBuffer {
  const buffer = new ArrayBuffer(FILTER_UNIFORM_SIZE);
  const f = new Float32Array(buffer);
  const u = new Uint32Array(buffer);
  writeBounds(f, options.bounds);
  u[4] = options.lodThreshold;
  u[5] = options.totalCount;
  u[6] = options.filters.activeMask;
  u[7] = Number(options.whereFilterEnabled);
  f.set(options.filters.min, 8);
  f.set(options.filters.max, 12);
  u[16] = Number(options.filteredDisplayMode === 'grayed');
  u[17] = Number(options.cutoff !== undefined);
  f[18] = options.cutoff?.size ?? 0;
  u[19] = options.cutoff?.tieHashThreshold ?? 0;
  return buffer;
}

/** 選択範囲と対象集合を WGSL の BrushUniforms に合わせる。 */
export function encodeBrushUniforms(
  options: PointFilterOptions & { mode: number; applyFilter: boolean }
): ArrayBuffer {
  const buffer = new ArrayBuffer(BRUSH_UNIFORM_SIZE);
  const f = new Float32Array(buffer);
  const u = new Uint32Array(buffer);
  writeBounds(f, options.bounds);
  f.set(options.filters.min, 4);
  f.set(options.filters.max, 8);
  u[12] = options.totalCount;
  u[13] = options.mode;
  u[14] = Number(options.applyFilter);
  u[15] = options.filters.activeMask;
  u[16] = Number(options.whereFilterEnabled);
  return buffer;
}
