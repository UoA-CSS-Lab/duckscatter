import { useLayoutEffect, useState, type RefObject } from 'react';
import type { ScatterPlot, ScatterPlotScale, ScatterPlotView } from '@uoa-css-lab/duckscatter';

interface ScaleBarProps {
  plot: ScatterPlot;
  canvasRef: RefObject<HTMLCanvasElement | null>;
}

/** 右下の線が表す座標距離を示す。パンだけでは縮尺は変わらない。 */
export function ScaleBar({ plot, canvasRef }: ScaleBarProps) {
  const [scale, setScale] = useState<ScatterPlotScale | null>(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let previous = plot.getViewState();
    const measure = () => setScale(plot.getScale());
    const onView = (view: ScatterPlotView) => {
      if (
        view.zoom === previous.zoom &&
        view.width === previous.width &&
        view.height === previous.height
      )
        return;
      previous = view;
      measure();
    };
    // ブラウザーの拡大操作など、描画寸法を変えずに CSS 幅だけが変わる場合も追う。
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    plot.on('viewchange', onView);
    measure();
    return () => {
      observer.disconnect();
      plot.off('viewchange', onView);
    };
  }, [plot, canvasRef]);

  if (!scale) return null;
  return (
    <div
      role="img"
      aria-label={`散布図の縮尺、横方向の座標距離 ${scale.distance}`}
      className="pointer-events-none absolute right-3 bottom-3 z-10 flex select-none items-center gap-2 rounded bg-white/95 px-2 py-1 text-xs text-zinc-900 tabular-nums shadow-sm @max-[10rem]:right-1 @max-[10rem]:flex-col @max-[10rem]:gap-1 @max-[10rem]:px-1 @max-[4rem]:hidden"
    >
      {scale.distance}
      <span aria-hidden="true" className="h-2 border-x border-b" style={{ width: scale.length }} />
    </div>
  );
}
