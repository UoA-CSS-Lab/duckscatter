import { useEffect } from 'react';
import { useSetState } from '@mantine/hooks';
import { useScatterPlot, useScatterPlotHover } from '../context/ScatterPlotContext';
import type { PointListItem } from '../utils/pointQueries';
import { formatPublishDate } from '../utils/formatPublishDate';
import { PagedList } from './PagedList';

export function PointList() {
  const { state } = useScatterPlot();
  if (!state.plot) {
    return <div className="text-xs text-zinc-400">Not initialized</div>;
  }

  return (
    <PagedList count={state.pointCount ?? 0}>
      {(page, size) => <PointPage key={page} page={page} size={size} />}
    </PagedList>
  );
}

/** ページごとに取得結果を持ち、切り替え時に前のページの内容を残さない。 */
function PointPage({ page, size }: { page: number; size: number }) {
  const { fetchPoints, setPointHover } = useScatterPlot();
  const { hoveredPoint } = useScatterPlotHover();
  const [{ points, error }, setResult] = useSetState<{
    points: PointListItem[] | null;
    error: string | null;
  }>({ points: null, error: null });

  useEffect(() => {
    let active = true;
    void fetchPoints(page, size).then(
      (points) => {
        if (active) setResult({ points });
      },
      (error: unknown) => {
        if (active) {
          setResult({
            error:
              error instanceof Error && error.message ? error.message : 'Failed to load points.',
          });
        }
      }
    );
    return () => {
      active = false;
    };
  }, [page, size, fetchPoints, setResult]);

  if (error) {
    return (
      <p role="alert" className="p-2 text-xs text-red-700">
        {error}
      </p>
    );
  }
  if (!points) return <div className="p-2 text-xs text-zinc-400">Loading...</div>;
  if (!points.length) return <div className="p-2 text-xs text-zinc-400">No points</div>;

  // 属性列の rowid ではなく、ライブラリが付けた点 ID で照合する。
  const hoveredId = hoveredPoint?.__point_id__;
  return points.map((point) => (
    <div
      key={point.id}
      onClick={() => void setPointHover(point.id)}
      className={`px-2 py-1 text-xs cursor-pointer border-b border-zinc-100 last:border-b-0 hover:bg-blue-50 ${
        hoveredId === point.id ? 'bg-blue-100 font-medium' : ''
      }`}
    >
      {point.headlineText && <div className="text-zinc-700 break-words">{point.headlineText}</div>}
      <div className="text-zinc-500">
        {point.publishDate !== null && <span>{formatPublishDate(point.publishDate)} · </span>}
        rowid:{point.id} ({point.x.toFixed(2)}, {point.y.toFixed(2)})
      </div>
    </div>
  ));
}
