import { useRef, useEffect, useCallback, useState } from 'react';
import { useScatterPlot } from '../context/ScatterPlotContext';
import { wheelZoom } from '../utils/wheelZoom';
import { HoverInfoDisplay } from './HoverInfoDisplay';
import { ScaleBar } from './ScaleBar';

// 選択範囲の表示と確定には、同じキャンバス内の CSS 座標を使う。
function brushBounds(start: MouseEvent, end: MouseEvent, rect: DOMRect) {
  const x = (e: MouseEvent) => Math.max(0, Math.min(rect.width, e.clientX - rect.left));
  const y = (e: MouseEvent) => Math.max(0, Math.min(rect.height, e.clientY - rect.top));
  return {
    left: Math.min(x(start), x(end)),
    top: Math.min(y(start), y(end)),
    width: Math.abs(x(end) - x(start)),
    height: Math.abs(y(end) - y(start)),
  };
}

export function ScatterPlotCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [brush, setBrush] = useState<ReturnType<typeof brushBounds> | null>(null);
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

  // 押した時点の Shift キーでブラシとパンを区別し、操作途中では切り替えない。
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !plot) return;
    let lastMouse: MouseEvent | null = null;
    let brushStart: MouseEvent | null = null;

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (e.shiftKey) brushStart = e;
      else lastMouse = e;
      canvas.style.cursor = brushStart ? 'crosshair' : 'grabbing';
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (brushStart) {
        setBrush(brushBounds(brushStart, e, canvas.getBoundingClientRect()));
        return;
      }
      if (!lastMouse) return;
      const dx = e.clientX - lastMouse.clientX;
      const dy = e.clientY - lastMouse.clientY;
      lastMouse = e;
      if (dx === 0 && dy === 0) return;

      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      // ピクセルの移動量を、-1 から 1 のクリップ座標の移動量へ変換する。
      const clipDx = (dx / rect.width) * 2;
      const clipDy = -(dy / rect.height) * 2; // Y 軸は上下を反転する。
      plot.pan(clipDx, clipDy);
    };

    const cancelDrag = () => {
      brushStart = null;
      setBrush(null);
      lastMouse = null;
      canvas.style.cursor = 'grab';
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button !== 0) return;
      if (brushStart) {
        const rect = canvas.getBoundingClientRect();
        const { left, top, width, height } = brushBounds(brushStart, e, rect);
        // toggle をドラッグ中に繰り返さず、マウスを離したときだけ選択を反転する。
        if (width > 0 && height > 0) {
          const sx = canvas.width / rect.width;
          const sy = canvas.height / rect.height;
          plot.brushSelectScreenRect(
            { x0: left * sx, y0: top * sy, x1: (left + width) * sx, y1: (top + height) * sy },
            { mode: 'toggle' }
          );
        }
      }
      cancelDrag();
    };

    canvas.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', cancelDrag);
    canvas.style.cursor = 'grab';

    return () => {
      canvas.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', cancelDrag);
    };
  }, [plot]);

  return (
    <div ref={containerRef} className="absolute inset-0">
      <canvas ref={canvasRef} className="block w-full h-full" />
      {brush && (
        <div
          className="pointer-events-none absolute z-10 border border-blue-700 bg-blue-500/10"
          style={brush}
        />
      )}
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
