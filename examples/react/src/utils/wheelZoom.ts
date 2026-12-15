import type { ScatterPlotView } from '@uoa-css-lab/duckscatter';

/** ホイール入力を CSS px に揃え、基準点だけを描画バッファーの座標に変換する。 */
export function wheelZoom(
  { zoom, width, height }: Pick<ScatterPlotView, 'zoom' | 'width' | 'height'>,
  {
    deltaMode,
    deltaY,
    clientX,
    clientY,
  }: Pick<WheelEvent, 'deltaMode' | 'deltaY' | 'clientX' | 'clientY'>,
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>
) {
  if (![zoom, width, height, rect.width, rect.height].every((n) => Number.isFinite(n) && n > 0)) {
    return null;
  }

  // deltaMode は 0 がピクセル、1 が行（16 px 換算）、2 がページ。
  const deltaPx = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? rect.height : 1);
  if (!Number.isFinite(deltaPx) || deltaPx === 0) return null;

  // 入力を分割しても同じ倍率になる。上下限では余分な再描画をしない。
  const nextZoom = Math.max(0.01, Math.min(100, zoom * Math.exp(-deltaPx / 200)));
  if (nextZoom === zoom) return null;
  const x = ((clientX - rect.left) * width) / rect.width;
  const y = ((clientY - rect.top) * height) / rect.height;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { zoom: nextZoom, x, y };
}
