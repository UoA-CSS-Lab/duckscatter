import type { BrushBounds, ScatterPlotScale, ScatterPlotView } from '../types.js';

type ViewTransform = Pick<ScatterPlotView, 'zoom' | 'panX' | 'panY'>;

/** 直接指定、基準点ズーム、自動移動で同じ範囲に倍率を収める。 */
export function clampZoom(zoom: number): number {
  return Math.max(0.01, Math.min(100, zoom));
}

/** 表示範囲と座標変換の双方で、逆変換できないビューを除く。 */
export function isValidView({ width, height, zoom, panX, panY }: ScatterPlotView): boolean {
  return (
    width > 0 &&
    height > 0 &&
    Number.isFinite(zoom) &&
    zoom > 0 &&
    Number.isFinite(panX) &&
    Number.isFinite(panY)
  );
}

/** CSS での表示位置を、点とラベルが共有する描画バッファーの座標に変換する。 */
export function clientToBuffer(
  { width, height }: Pick<ScatterPlotView, 'width' | 'height'>,
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  clientX: number,
  clientY: number
) {
  if (!(width > 0 && height > 0 && rect.width > 0 && rect.height > 0)) return null;
  const x = ((clientX - rect.left) * width) / rect.width;
  const y = ((clientY - rect.top) * height) / rect.height;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** ホイール量を CSS px に揃え、ズームの基準点だけを描画バッファーの座標へ変換する。 */
export function wheelZoom(
  view: ScatterPlotView,
  { deltaMode, deltaY, clientX, clientY }: WheelEvent,
  rect: DOMRect
) {
  if (!isValidView(view)) return null;

  // 1 行は 16 CSS px、1 ページは表示中のキャンバスの高さとして扱う。
  const deltaPx = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? rect.height : 1);
  if (!Number.isFinite(deltaPx) || deltaPx === 0) return null;
  const anchor = clientToBuffer(view, rect, clientX, clientY);
  if (!anchor) return null;

  // 同じ移動量なら、細かい入力に分かれても倍率が変わらないようにする。
  return { zoom: clampZoom(view.zoom * Math.exp(-deltaPx / 200)), ...anchor };
}

/** 表示幅に収まり、30 CSS px に最も近い目盛りを 1・2・5 × 10ⁿ から選ぶ。 */
export function scatterScale(
  { zoom, width, height }: Pick<ScatterPlotView, 'zoom' | 'width' | 'height'>,
  cssWidth: number,
  maxLength = cssWidth
): ScatterPlotScale | null {
  if (![zoom, width, height, cssWidth, maxLength].every((n) => Number.isFinite(n) && n > 0)) {
    return null;
  }

  // 投影は描画バッファーの高さが基準。横の表示比で物理 px から CSS px に戻す。
  const pixelsPerUnit = ((zoom * height) / 2) * (cssWidth / width);
  const available = Math.min(cssWidth, maxLength);
  const target = Math.min(30, available) / pixelsPerUnit;
  const exponent = Math.floor(Math.log10(target));
  let best: ScatterPlotScale | null = null;
  let error = Infinity;
  for (const multiple of [1, 2, 5, 10]) {
    // 乗算による端数がラベルに出ないように、十進表記から直接数値にする。
    const distance = Number(`${multiple}e${exponent}`);
    const length = distance * pixelsPerUnit;
    const difference = Math.abs(Math.log(distance / target));
    if (length <= available && difference < error) {
      best = { pixelsPerUnit, distance, length };
      error = difference;
    }
  }
  return best;
}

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

/** ラベルと同じ投影を使う。画面外でも座標は切り詰めない。 */
export function projectPoint(view: ScatterPlotView, x: number, y: number) {
  if (!isValidView(view)) return null;
  const { width, height, zoom, panX, panY } = view;
  const point = worldToScreen(x, y, width, height, zoom, panX, panY);
  return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
}

/** ホバーと同じ逆変換を使い、入力や演算結果が非有限なら座標を返さない。 */
export function unprojectPoint(view: ScatterPlotView, screenX: number, screenY: number) {
  if (!isValidView(view)) return null;
  const point = screenToWorld(screenX, screenY, view);
  return Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null;
}
