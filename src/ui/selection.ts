import type { DataLayer } from '../data/data-layer.js';
import type { SelectionMask } from '../renderer/gpu-layer.js';
import type { Color4f, ScatterPlotView, SelectionStyle } from '../types.js';
import { selectionMetrics } from '../util/point.js';
import { isValidView, worldToScreen } from '../util/view-transform.js';

interface SelectionPaint {
  style: Required<SelectionStyle>;
  pointAlpha: number;
  pointSizeScale: number;
}

export interface SelectionOverlay extends SelectionPaint {
  mask: SelectionMask;
}

function cssColor({ r, g, b, a }: Color4f): string {
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`;
}

/** 通常点の描画リストを参照せず、選択ビットと固定座標から塗りと輪郭を描く。 */
export function drawSelectedPoints(
  ctx: CanvasRenderingContext2D,
  data: DataLayer,
  view: ScatterPlotView,
  mask: SelectionMask,
  { style, pointAlpha, pointSizeScale }: SelectionPaint
): void {
  if (!isValidView(view) || !pointAlpha) return;
  if (style.highlightSelected && !(style.selectedColor.a > 0)) return;
  const { width, height, zoom, panX, panY } = view;
  const { multiplier, outline } = selectionMetrics(style);
  const scale = pointSizeScale * multiplier * Math.pow(zoom, 0.3);
  ctx.save();
  if (style.highlightSelected) ctx.fillStyle = cssColor(style.selectedColor);
  if (outline) {
    ctx.strokeStyle = cssColor(style.selectedOutlineColor);
    ctx.lineWidth = outline;
  }
  data.forEachSelectedPoint(mask, (x, y, size, argb, fade) => {
    if (!style.highlightSelected && argb >>> 24 === 0) return;
    const radius = Math.abs(size * scale);
    if (!radius || !Number.isFinite(radius)) return;
    const p = worldToScreen(x, y, width, height, zoom, panX, panY);
    const stroke = size > 0 ? outline : 0;
    const outer = radius + stroke;
    if (p.x <= -outer || p.y <= -outer || p.x >= width + outer || p.y >= height + outer) return;

    ctx.globalAlpha = pointAlpha * fade;
    if (!style.highlightSelected) {
      ctx.fillStyle = `rgba(${(argb >>> 16) & 255}, ${(argb >>> 8) & 255}, ${argb & 255}, ${(argb >>> 24) / 255})`;
    }
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fill();
    if (stroke) {
      // Canvas は線の中心を指定するので、塗りを覆わないよう半幅だけ外へずらす。
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius + stroke / 2, 0, Math.PI * 2);
      ctx.stroke();
    }
  });
  ctx.restore();
}
