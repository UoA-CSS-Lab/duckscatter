import { useEffect, useId, useState } from 'react';
import { useScatterPlot } from '../context/ScatterPlotContext';
import type { FrameStats, ScatterPlot } from '@uoa-css-lab/duckscatter';
import { readDuckdbMemory } from '../utils/memoryUsage';

/** 1 行（ラベル + 値）。render 中に再生成しないようコンポーネント外で定義する（react-hooks/static-components）。 */
function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-gray-400">{k}</span>
      <span className="min-w-0 text-right font-mono break-words tabular-nums text-gray-100">
        {v}
      </span>
    </div>
  );
}

export function PerfOverlay() {
  const [isOpen, setIsOpen] = useState(true);
  const panelId = useId();

  return (
    <div className="pointer-events-none absolute bottom-3 left-3 z-50 flex w-64 max-w-[calc(100%_-_1.5rem)] select-none flex-col-reverse rounded-lg bg-black/80 text-xs text-gray-100 shadow-lg @max-[26rem]:bottom-14">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={() => setIsOpen((open) => !open)}
        className={`pointer-events-auto flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 font-semibold text-emerald-400 hover:bg-white/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-400 ${
          isOpen ? 'rounded-b-lg border-t border-white/10' : 'rounded-lg'
        }`}
      >
        perf
        <span
          aria-hidden="true"
          className={`size-1.5 border-r border-b border-current ${isOpen ? 'rotate-45' : '-rotate-[135deg]'}`}
        />
      </button>
      <div id={panelId} hidden={!isOpen}>
        {/* 閉じたときは計測コンポーネントを外し、ポーリングも止める。 */}
        {isOpen && <PerfReadings />}
      </div>
    </div>
  );
}

/**
 * フレーム計測とメモリの表示。GPU の確保量はフレーム統計と一緒に 250ms ごとに取得する。
 * DuckDB は別の低頻度ポーリングにし、描画のたびに診断用 SQL が走らないようにする。
 */
function PerfReadings() {
  const { plot, state } = useScatterPlot();
  const [frameReading, setFrameReading] = useState<{
    plot: ScatterPlot;
    stats: FrameStats;
  } | null>(null);
  const [duckdbMemory, setDuckdbMemory] = useState<{
    plot: ScatterPlot;
    bytes: number | null;
  } | null>(null);
  useEffect(() => {
    if (!plot || !state.isInitialized) return;
    // 旧 duckscatter（計測 API なし）では何もしない
    if (
      typeof (plot as { setInstrumentation?: unknown }).setInstrumentation !== 'function' ||
      typeof (plot as { getFrameStats?: unknown }).getFrameStats !== 'function'
    ) {
      return;
    }
    plot.setInstrumentation(true);
    const id = setInterval(() => setFrameReading({ plot, stats: plot.getFrameStats() }), 250);
    return () => {
      clearInterval(id);
      plot.setInstrumentation(false);
    };
  }, [plot, state.isInitialized]);

  useEffect(() => {
    if (!plot || !state.isInitialized) return;
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const runQuery = plot.runQuery.bind(plot);
    const updateMemory = async () => {
      try {
        const bytes = await readDuckdbMemory(runQuery);
        if (!cancelled) setDuckdbMemory({ plot, bytes });
      } catch {
        // 取得失敗を実測 0 として表示しない。描画自体は継続する。
        if (!cancelled) setDuckdbMemory({ plot, bytes: null });
      } finally {
        // 完了から 1 秒後に次を取得し、遅いクエリでも診断要求を重ねない。
        if (!cancelled) timeout = setTimeout(() => void updateMemory(), 1000);
      }
    };
    void updateMemory();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [plot, state.isInitialized]);

  const stats = frameReading?.plot === plot ? frameReading.stats : null;
  if (!stats || !plot || !state.isInitialized) return null;

  const pct =
    stats.totalPointCount > 0
      ? Math.round((stats.drawnCount / stats.totalPointCount) * 1000) / 10
      : 0;

  const deltaCompute = Math.max(0, stats.gpuComputeMs - stats.gpuIdleMs);
  // プロットを差し替えた直後は、前の DB の結果を新しいファイルの数値として表示しない。
  const currentMemory = duckdbMemory?.plot === plot ? duckdbMemory : null;
  const duckdbMemoryText = currentMemory
    ? currentMemory.bytes === null
      ? '取得失敗'
      : `${(currentMemory.bytes / (1024 * 1024)).toFixed(2)} MiB`
    : '未取得';
  const gpuMemoryText =
    typeof stats.gpuAllocatedBytes === 'number'
      ? `${(stats.gpuAllocatedBytes / (1024 * 1024)).toFixed(2)} MiB`
      : '未取得';

  return (
    <div className="px-3 py-2">
      <Row k="render fps" v={String(stats.fps)} />
      <Row k="compute" v={stats.computeRan ? 'ran' : 'idle'} />
      <Row k="processed" v={stats.processedCount.toLocaleString()} />
      <Row
        k="drawn"
        v={
          stats.drawnCountStatus === 'ready'
            ? `${stats.drawnCount.toLocaleString()} (${pct}%)`
            : stats.drawnCountStatus === 'error'
              ? 'readback failed'
              : 'not measured'
        }
      />
      <Row k="total" v={stats.totalPointCount.toLocaleString()} />
      <Row k="目標 GPU 時間" v={`${stats.targetRenderTimeMs.toFixed(2)} ms`} />
      <Row k="LOD 保持率" v={`${(stats.lodKeepRatio * 100).toFixed(2)}%`} />
      <Row
        k="計測 GPU 時間"
        v={stats.renderTimeMs === null ? '未取得' : `${stats.renderTimeMs.toFixed(2)} ms`}
      />
      <Row
        k="時間の計測方法"
        v={
          stats.renderTimeSource === 'timestamp-query'
            ? 'GPU 時刻'
            : stats.renderTimeSource === 'queue'
              ? 'キュー完了の推定'
              : '未取得'
        }
      />
      <Row k="DuckDB 管理メモリ" v={duckdbMemoryText} />
      <Row k="GPU 確保量" v={gpuMemoryText} />
      <Row k="cpu enc" v={`${stats.cpuEncodeMs.toFixed(2)} ms`} />
      <Row k="gpu cmp" v={`${stats.gpuComputeMs.toFixed(2)} ms`} />
      <Row k="gpu idle" v={`${stats.gpuIdleMs.toFixed(2)} ms`} />
      <Row k="Δ compute" v={`${deltaCompute.toFixed(2)} ms`} />
      <Row k="zoom" v={stats.zoom.toFixed(2)} />
    </div>
  );
}
