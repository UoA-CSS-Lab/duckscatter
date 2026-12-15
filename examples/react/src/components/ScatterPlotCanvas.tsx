import { useRef, useEffect, useCallback } from 'react';
import { useScatterPlot } from '../context/ScatterPlotContext';
import { wheelZoom } from '../utils/wheelZoom';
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

  // 点とラベルの両方で、ブラウザーが送った元のホイール操作だけを扱う。
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || !plot) return;

    const handleWheel = (e: WheelEvent) => {
      // ラベルから点のキャンバスへ転送された合成イベントや、エラー表示のスクロールは除く。
      if (!e.isTrusted || !(e.target instanceof HTMLCanvasElement)) return;
      e.preventDefault();
      const target = wheelZoom(plot.getViewState(), e, canvas.getBoundingClientRect());
      if (target) plot.zoomToPoint(target.zoom, target.x, target.y);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => container.removeEventListener('wheel', handleWheel);
  }, [plot]);

  // ドラッグによるパン。pan() 内部で描画されるので、同じ位置を二重に描かない。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !plot) return;
    let lastMouse: { x: number; y: number } | null = null;

    const handleMouseDown = (e: MouseEvent) => {
      lastMouse = { x: e.clientX, y: e.clientY };
      canvas.style.cursor = 'grabbing';
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!lastMouse) return;
      const dx = e.clientX - lastMouse.x;
      const dy = e.clientY - lastMouse.y;
      lastMouse = { x: e.clientX, y: e.clientY };
      if (dx === 0 && dy === 0) return;

      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      // ピクセルの移動量を、-1 から 1 のクリップ座標の移動量へ変換する。
      const clipDx = (dx / rect.width) * 2;
      const clipDy = -(dy / rect.height) * 2; // Y 軸は上下を反転する。
      plot.pan(clipDx, clipDy);
    };

    const handleMouseUp = () => {
      lastMouse = null;
      canvas.style.cursor = 'grab';
    };

    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    canvas.style.cursor = 'grab';

    return () => {
      canvas.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [plot]);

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
