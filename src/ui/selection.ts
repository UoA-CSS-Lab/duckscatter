import type { DataLayer } from '../data/data-layer.js';
import type { SelectionMask } from '../renderer/gpu-layer.js';
import type { Color4f, ScatterPlotView, SelectionStyle } from '../types.js';
import { pointFillRadius, selectionAppearance } from '../util/point.js';
import { isValidView, worldToScreen } from '../util/view-transform.js';

interface SelectionPaint {
  style: Required<SelectionStyle>;
  pointAlpha: number;
  pointSizeScale: number;
  grayedPointColor: Color4f | null;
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
  { style, pointAlpha, pointSizeScale, grayedPointColor }: SelectionPaint
): void {
  if (!isValidView(view)) return;
  const { color, fillAlpha, visible, addition, outline } = selectionAppearance(style, pointAlpha);
  if (!visible && !grayedPointColor) return;
  const { width, height, zoom, panX, panY } = view;
  const scale = pointSizeScale * Math.pow(zoom, 0.3);
  ctx.save();
  const selectedFill = color && cssColor(color);
  if (outline) {
    ctx.strokeStyle = cssColor(style.selectedOutlineColor);
    ctx.lineWidth = outline;
  }
  data.forEachSelectedPoint(mask, (x, y, size, argb, fade) => {
    const alpha = color?.a ?? (style.highlightSelected ? 1 : (argb >>> 24) / 255);
    const showSelection = visible && alpha > 0 && fade > 0;
    const mixGray = grayedPointColor && fade < 1;
    if (!showSelection && !mixGray) return;
    const radius = pointFillRadius(size, scale, addition);
    if (!radius) return;
    const p = worldToScreen(x, y, width, height, zoom, panX, panY);
    const stroke = size > 0 ? outline : 0;
    const outer = radius + stroke;
    if (p.x <= -outer || p.y <= -outer || p.x >= width + outer || p.y >= height + outer) return;

    if (mixGray) {
      // 既定の選択色は全体の不透明度を無視するため、両端の実効 alpha を補間する。
      const gray = 1 - fade;
      ctx.globalAlpha = 1;
      ctx.fillStyle = cssColor({
        r: gray * grayedPointColor.r + fade * (color?.r ?? ((argb >>> 16) & 255) / 255),
        g: gray * grayedPointColor.g + fade * (color?.g ?? ((argb >>> 8) & 255) / 255),
        b: gray * grayedPointColor.b + fade * (color?.b ?? (argb & 255) / 255),
        a: gray * grayedPointColor.a * pointAlpha + fade * alpha * fillAlpha,
      });
    } else {
      ctx.globalAlpha = fillAlpha * fade;
      ctx.fillStyle =
        selectedFill ??
        `rgba(${(argb >>> 16) & 255}, ${(argb >>> 8) & 255}, ${argb & 255}, ${alpha})`;
    }
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fill();
    if (stroke && showSelection) {
      ctx.globalAlpha = pointAlpha * fade;
      // Canvas は線の中心を指定するので、塗りを覆わないよう半幅だけ外へずらす。
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius + stroke / 2, 0, Math.PI * 2);
      ctx.stroke();
    }
  });
  ctx.restore();
}
