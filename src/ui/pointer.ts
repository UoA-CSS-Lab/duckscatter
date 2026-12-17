import type { ScatterPlotView } from '../types.js';
import { clampZoom, isValidView } from '../util/view-transform.js';

/** CSS での表示位置を、点とラベルが共有する描画バッファーの座標に変換する。 */
function clientToBuffer(
  { width, height }: Pick<ScatterPlotView, 'width' | 'height'>,
  rect: DOMRect,
  clientX: number,
  clientY: number
) {
  if (!(width > 0 && height > 0 && rect.width > 0 && rect.height > 0)) return null;
  const x = ((clientX - rect.left) * width) / rect.width;
  const y = ((clientY - rect.top) * height) / rect.height;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** ラベル上でも点のキャンバスを基準にし、領域外ではホバーやクリックを受け付けない。 */
export function pointerPosition(canvas: HTMLCanvasElement, { clientX, clientY }: MouseEvent) {
  const rect = canvas.getBoundingClientRect();
  if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
    return null;
  }
  return clientToBuffer(canvas, rect, clientX, clientY);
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
