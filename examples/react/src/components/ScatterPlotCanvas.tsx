import { useCallback, useState } from 'react';
import {
  useElementSize,
  useHover,
  useIsomorphicEffect,
  useMergedRef,
  useWindowEvent,
} from '@mantine/hooks';
import { useScatterPlot } from '../context/ScatterPlotContext';
import { HoverInfoDisplay } from './HoverInfoDisplay';
import { ScaleBar } from './ScaleBar';

export function ScatterPlotCanvas() {
  const { initializePlot, state } = useScatterPlot();
  const { plot } = state;
  const { ref: containerRef, hovered } = useHover<HTMLDivElement>();
  const { ref: measureCanvas, width, height } = useElementSize<HTMLCanvasElement>();
  const [pixelRatio, setPixelRatio] = useState(window.devicePixelRatio || 1);

  // 同じキャンバスでの寸法変更と、付け替えによる初期化・破棄を分ける。
  const attachCanvas = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return;
      const controller = new AbortController();
      void initializePlot(canvas, controller.signal);
      return () => controller.abort();
    },
    [initializePlot]
  );
  const canvasRef = useMergedRef(attachCanvas, measureCanvas);

  // 画面間の移動など、CSS 寸法が変わらず画素比だけが変わる場合も追う。
  useWindowEvent('resize', () => setPixelRatio(window.devicePixelRatio || 1));
  useIsomorphicEffect(() => {
    if (!plot || !width || !height) return;
    plot.resize(width * pixelRatio, height * pixelRatio);
  }, [plot, width, height, pixelRatio]);

  return (
    <div ref={containerRef} className="absolute inset-0">
      <canvas ref={canvasRef} className="block w-full h-full" />
      {plot && <ScaleBar plot={plot} canvasWidth={width} />}
      <HoverInfoDisplay hovered={hovered} />
      {state.isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50">
          <span className="text-white">Loading...</span>
        </div>
      )}
      {state.error && (
        <div className="pointer-events-none absolute inset-x-3 top-3 z-50 flex justify-center">
          <div className="pointer-events-auto text-red-400 bg-zinc-950/95 rounded-lg p-4 max-w-3xl max-h-[60vh] overflow-auto text-left shadow-lg">
            <p className="font-bold">Error</p>
            <p className="whitespace-pre-wrap break-words">{state.error}</p>
          </div>
        </div>
      )}
    </div>
  );
}
