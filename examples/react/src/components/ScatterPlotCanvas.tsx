import { useRef, useEffect, useCallback } from 'react';
import { useScatterPlot } from '../context/ScatterPlotContext';
import { HoverInfoDisplay } from './HoverInfoDisplay';
import { ScaleBar } from './ScaleBar';

export function ScatterPlotCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const { initializePlot, plot, state } = useScatterPlot();
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const controller = new AbortController();
    void initializePlot(canvas, controller.signal);
    return () => controller.abort();
  }, [initializePlot]);

  const handleResize = useCallback(() => {
    if (!containerRef.current || !canvasRef.current || !plot) return;

    const { width, height } = containerRef.current.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;

    canvasRef.current.style.width = `${width}px`;
    canvasRef.current.style.height = `${height}px`;

    plot.resize(width * dpr, height * dpr);
  }, [plot]);

  useEffect(() => {
    window.addEventListener('resize', handleResize);
    handleResize();
    return () => window.removeEventListener('resize', handleResize);
  }, [handleResize]);

  return (
    <div ref={containerRef} className="absolute inset-0">
      <canvas ref={canvasRef} className="block w-full h-full" />
      {plot && <ScaleBar plot={plot} canvasRef={canvasRef} />}
      <HoverInfoDisplay containerRef={containerRef} />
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
