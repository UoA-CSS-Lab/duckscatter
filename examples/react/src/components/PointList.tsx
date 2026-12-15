import { useState, useEffect } from 'react';
import type { ScatterPlot } from '@uoa-css-lab/duckscatter';
import { useScatterPlot, useScatterPlotHover } from '../context/ScatterPlotContext';
import type { PointListItem } from '../utils/pointQueries';
import { formatPublishDate } from '../utils/formatPublishDate';

const PAGE_SIZE = 20;

export function PointList() {
  const { plot, state, fetchPoints, setPointHover } = useScatterPlot();
  const { hoveredPoint } = useScatterPlotHover();
  const [page, setPage] = useState(0);
  const [result, setResult] = useState<{
    plot: ScatterPlot;
    page: number;
    points: PointListItem[];
    error?: string;
  } | null>(null);

  const totalPages = state.pointCount ? Math.ceil(state.pointCount / PAGE_SIZE) : 0;

  useEffect(() => {
    if (!plot) return;
    let active = true;
    // ページ切り替え後に届いた前の問い合わせ結果は表示しない。
    void fetchPoints(page, PAGE_SIZE).then(
      (points) => {
        if (active) setResult({ plot, page, points });
      },
      (error: unknown) => {
        if (active) {
          setResult({
            plot,
            page,
            points: [],
            error: error instanceof Error ? error.message : 'Failed to load points.',
          });
        }
      }
    );
    return () => {
      active = false;
    };
  }, [plot, page, fetchPoints]);

  const current = result?.plot === plot && result?.page === page ? result : null;

  const handlePrev = () => {
    if (page > 0) setPage(page - 1);
  };

  const handleNext = () => {
    if (page < totalPages - 1) setPage(page + 1);
  };

  const handlePointClick = async (id: number) => {
    await setPointHover(id);
  };

  // 属性列の rowid ではなく、ライブラリが付けた点 ID で照合する。
  const hoveredId = hoveredPoint?.__point_id__;

  if (!state.isInitialized) {
    return <div className="text-xs text-zinc-400">Not initialized</div>;
  }

  return (
    <div className="flex flex-col gap-2">
      {/* 点一覧 */}
      <div className="max-h-48 overflow-y-auto border border-zinc-200 rounded bg-white">
        {!current ? (
          <div className="p-2 text-xs text-zinc-400">Loading...</div>
        ) : current.error ? (
          <p role="alert" className="p-2 text-xs text-red-700">
            {current.error}
          </p>
        ) : current.points.length === 0 ? (
          <div className="p-2 text-xs text-zinc-400">No points</div>
        ) : (
          current.points.map((point) => (
            <div
              key={String(point.id)}
              onClick={() => handlePointClick(point.id)}
              className={`px-2 py-1 text-xs cursor-pointer border-b border-zinc-100 last:border-b-0 hover:bg-blue-50 ${
                hoveredId === point.id ? 'bg-blue-100 font-medium' : ''
              }`}
            >
              {point.headlineText && (
                <div className="text-zinc-700 break-words">{point.headlineText}</div>
              )}
              <div className="text-zinc-500">
                {point.publishDate !== null && (
                  <span>{formatPublishDate(point.publishDate)} · </span>
                )}
                rowid:{point.id} ({point.x.toFixed(2)}, {point.y.toFixed(2)})
              </div>
            </div>
          ))
        )}
      </div>

      {/* ページ切り替え */}
      <div className="flex items-center justify-between text-xs">
        <button
          disabled={!current?.points.length}
          onClick={() => {
            if (current) plot?.setSelectedPointIds(current.points.map((point) => point.id));
          }}
          className="px-2 py-1 bg-zinc-200 rounded hover:bg-zinc-300 disabled:opacity-50"
        >
          Select page
        </button>
        <button
          onClick={handlePrev}
          disabled={page === 0}
          className="px-2 py-1 bg-zinc-100 rounded hover:bg-zinc-200 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Prev
        </button>
        <span className="text-zinc-500">
          {page + 1} / {totalPages || 1}
        </span>
        <button
          onClick={handleNext}
          disabled={page >= totalPages - 1}
          className="px-2 py-1 bg-zinc-100 rounded hover:bg-zinc-200 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Next
        </button>
      </div>
    </div>
  );
}
