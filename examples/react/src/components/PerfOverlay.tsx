import { useEffect } from 'react';
import { useDisclosure, useId, useInterval, useSetState, useTimeout } from '@mantine/hooks';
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
  const {
    state: { plot },
  } = useScatterPlot();
  const [isOpen, { toggle }] = useDisclosure(true);
  const panelId = useId();
  // 計測 API のないバージョンでは、診断用の問い合わせも開始しない。
  const canMeasure =
    plot &&
    typeof plot.setInstrumentation === 'function' &&
    typeof plot.getFrameStats === 'function';

  return (
    <div className="pointer-events-none absolute bottom-3 left-3 z-50 flex w-64 max-w-[calc(100%_-_1.5rem)] select-none flex-col-reverse rounded-lg bg-black/80 text-xs text-gray-100 shadow-lg @max-[26rem]:bottom-14">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={toggle}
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
        {isOpen && canMeasure && <PerfReadings plot={plot} />}
      </div>
    </div>
  );
}

/**
 * フレーム計測とメモリの表示。GPU の確保量はフレーム統計と一緒に 250 ms ごとに取得する。
 * DuckDB は別の低頻度ポーリングにし、描画のたびに診断用 SQL が走らないようにする。
 */
function PerfReadings({ plot }: { plot: ScatterPlot }) {
  const [{ stats, memoryBytes }, setReadings] = useSetState<{
    stats: FrameStats | null;
    memoryBytes?: number | null;
  }>({ stats: null });

  useEffect(() => {
    plot.setInstrumentation(true);
    return () => plot.setInstrumentation(false);
  }, [plot]);
  useInterval(() => setReadings({ stats: plot.getFrameStats() }), 250, { autoInvoke: true });

  // 次の取得は完了から 1 秒後に予約し、遅いクエリでも診断要求を重ねない。
  const { start: schedule, clear: cancel } = useTimeout((read: () => void) => read(), 1000);
  useEffect(() => {
    let cancelled = false;
    const runQuery = plot.runQuery.bind(plot);
    const updateMemory = async () => {
      // 未取得の undefined と取得失敗の null を実測 0 と区別する。
      const memoryBytes = await readDuckdbMemory(runQuery).catch(() => null);
      if (cancelled) return;
      setReadings({ memoryBytes });
      schedule(updateMemory);
    };
    void updateMemory();
    return () => {
      cancelled = true;
      cancel();
    };
  }, [plot, setReadings, schedule, cancel]);

  if (!stats) return null;

  const pct =
    stats.totalPointCount > 0
      ? Math.round((stats.drawnCount / stats.totalPointCount) * 1000) / 10
      : 0;

  const deltaCompute = Math.max(0, stats.gpuComputeMs - stats.gpuIdleMs);
  const duckdbMemoryText =
    memoryBytes === undefined
      ? '未取得'
      : memoryBytes === null
        ? '取得失敗'
        : `${(memoryBytes / (1024 * 1024)).toFixed(2)} MiB`;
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
