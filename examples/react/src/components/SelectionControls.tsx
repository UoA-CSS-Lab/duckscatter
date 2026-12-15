import { useEffect, useState } from 'react';
import { useScatterPlot } from '../context/ScatterPlotContext';

export function SelectionControls() {
  const { plot } = useScatterPlot();
  const [color, setColor] = useState('#111827');
  const [width, setWidth] = useState(3);

  useEffect(() => {
    // クラスタの配色、点の半径、背景の明るさを保ち、輪郭だけで選択を示す。
    const rgb = parseInt(color.slice(1), 16);
    plot?.setSelectionStyle({
      highlightSelected: false,
      unselectedAlpha: 1,
      selectedOutlineWidth: width,
      selectedOutlineColor: {
        r: (rgb >> 16) / 255,
        g: ((rgb >> 8) & 255) / 255,
        b: (rgb & 255) / 255,
        a: 1,
      },
    });
  }, [plot, color, width]);

  return (
    <fieldset disabled={!plot} className="flex flex-col gap-1 text-xs text-zinc-600">
      <legend className="mb-1 text-sm font-medium text-zinc-700">Selection outline</legend>
      <div className="flex items-center gap-2">
        <input
          aria-label="Selection outline color"
          type="color"
          value={color}
          onChange={(event) => setColor(event.target.value)}
          className="h-7 w-8 cursor-pointer"
        />
        <input
          aria-label="Selection outline width in pixels"
          type="range"
          min={0}
          max={10}
          value={width}
          onChange={(event) => setWidth(event.target.valueAsNumber)}
          className="min-w-0 flex-1 accent-blue-500"
        />
        <span className="w-8 text-right tabular-nums">{width} px</span>
        <button
          onClick={() => plot?.clearSelection()}
          className="rounded bg-zinc-200 px-2 py-1 text-zinc-700 hover:bg-zinc-300"
        >
          Clear selection
        </button>
      </div>
      <p>Shift + drag to toggle points inside a rectangle.</p>
    </fieldset>
  );
}
