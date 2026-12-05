import type { BrushBounds, ScatterPlotView } from '../types.js';

type ViewTransform = Pick<ScatterPlotView, 'zoom' | 'panX' | 'panY'>;

/** クリップ座標の矩形をデータ空間へ戻す。Y 軸はどちらも上向き。 */
export function worldBounds(view: ViewTransform, aspectRatio: number): BrushBounds {
  return {
    minX: ((-1 - view.panX) * aspectRatio) / view.zoom,
    maxX: ((1 - view.panX) * aspectRatio) / view.zoom,
    minY: (-1 - view.panY) / view.zoom,
    maxY: (1 - view.panY) / view.zoom,
  };
}

/** 物理ピクセルからデータ座標へ変換する。画面の Y 軸は下向き。 */
export function screenToWorld(
  x: number,
  y: number,
  view: ScatterPlotView,
  aspectRatio = view.width / view.height
): { x: number; y: number } {
  const clipX = (x / view.width) * 2 - 1;
  const clipY = -((y / view.height) * 2 - 1);
  return {
    x: ((clipX - view.panX) * aspectRatio) / view.zoom,
    y: (clipY - view.panY) / view.zoom,
  };
}

/** 点の中心をキャンバスの物理ピクセルに投影する。 */
export function worldToScreen(
  x: number,
  y: number,
  width: number,
  height: number,
  zoom: number,
  panX: number,
  panY: number
): { x: number; y: number } {
  const clipX = x * (zoom / (width / height)) + panX;
  const clipY = y * zoom + panY;
  return {
    x: (clipX + 1) * 0.5 * width,
    y: (1 - clipY) * 0.5 * height,
  };
}
