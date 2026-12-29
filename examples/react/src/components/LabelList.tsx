import { useMemo } from 'react';
import { useScatterPlot, useScatterPlotHover } from '../context/ScatterPlotContext';
import { PagedList } from './PagedList';

export function LabelList() {
  const { state, setLabelHover } = useScatterPlot();
  const { hoveredLabel } = useScatterPlotHover();

  // ラベルの差し替えを反映し、件数の降順で一覧を作る。
  const labels = useMemo(
    () => [...state.labels].sort((a, b) => (b.count ?? 0) - (a.count ?? 0)),
    [state.labels]
  );

  if (!state.plot) {
    return <div className="text-xs text-zinc-400">Not initialized</div>;
  }

  if (labels.length === 0) {
    return <div className="text-xs text-zinc-400">No labels</div>;
  }

  return (
    <div className="flex flex-col gap-2">
      <PagedList count={labels.length} hideSinglePage>
        {(page, size) =>
          labels.slice(page * size, (page + 1) * size).map((label, idx) => (
            <div
              key={`${label.text}-${idx}`}
              onClick={() => setLabelHover({ text: label.text })}
              className={`px-2 py-1 text-xs cursor-pointer border-b border-zinc-100 last:border-b-0 hover:bg-blue-50 ${
                hoveredLabel?.text === label.text ? 'bg-blue-100 font-medium' : ''
              }`}
            >
              <div className="flex justify-between items-center">
                <span className="text-zinc-700 truncate flex-1">{label.text}</span>
                {label.count !== undefined && (
                  <span className="text-zinc-400 ml-2">({label.count})</span>
                )}
              </div>
              {label.cluster !== undefined && (
                <span className="text-zinc-400 text-[10px]">cluster: {label.cluster}</span>
              )}
              {typeof label.properties?.cluster_description === 'string' && (
                <p className="mt-1 text-zinc-500 line-clamp-2">
                  {label.properties.cluster_description}
                </p>
              )}
            </div>
          ))
        }
      </PagedList>
      <div className="text-[10px] text-zinc-400">Total: {labels.length} labels</div>
    </div>
  );
}
