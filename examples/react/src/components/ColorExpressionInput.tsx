import { useDebouncedCallback, useSetState } from '@mantine/hooks';
import { useScatterPlot } from '../context/ScatterPlotContext';
import type { PointColorMode } from '../utils/clusterColors';

export function ColorExpressionInput() {
  const { state, updatePointColor } = useScatterPlot();
  const [{ color, error, isUpdating }, setPicker] = useSetState<{
    color: string;
    error: string | null;
    isUpdating: boolean;
  }>({ color: state.pointColor, error: null, isUpdating: false });
  const disabled = !state.plot || isUpdating;

  const applyColor = async (mode: PointColorMode, nextColor: string) => {
    setPicker({ isUpdating: true, error: null });
    try {
      await updatePointColor(mode, nextColor);
    } catch (e) {
      setPicker({
        error: e instanceof Error ? e.message : 'Failed to update point colors',
        color: state.pointColor,
      });
    } finally {
      setPicker({ isUpdating: false });
    }
  };

  // ピッカーの表示は即時に変え、描画には最後に選んだ単色だけを反映する。
  const applySingleColor = useDebouncedCallback((nextColor: string) => {
    if (!disabled && state.colorMode === 'single' && nextColor !== state.pointColor) {
      void applyColor('single', nextColor);
    }
  }, 100);

  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium text-zinc-700">Point Color</label>
      <select
        aria-label="Point color mode"
        value={state.colorMode}
        disabled={disabled}
        onChange={(event) => {
          // 単色の更新待ちにクラスタ色へ戻した場合は、遅れて上書きしない。
          applySingleColor.cancel();
          const mode = event.currentTarget.value === 'single' ? 'single' : 'cluster';
          void applyColor(mode, mode === 'single' ? color : state.pointColor);
        }}
        className="w-full px-3 py-2 bg-white border border-zinc-300 rounded text-zinc-800 text-sm disabled:opacity-50"
      >
        <option value="cluster" disabled={!state.hasClusterColors}>
          Cluster Colors
        </option>
        <option value="single">Single Color</option>
      </select>
      {state.colorMode === 'single' && (
        <input
          type="color"
          aria-label="Single point color"
          value={color}
          disabled={disabled}
          onChange={(event) => {
            const nextColor = event.currentTarget.value;
            setPicker({ color: nextColor });
            applySingleColor(nextColor);
          }}
          className="w-full h-10 cursor-pointer rounded border border-zinc-300 disabled:opacity-50"
        />
      )}
      {state.plot && !state.hasClusterColors && (
        <p className="text-zinc-500 text-xs">
          Cluster colors require cluster IDs and label colors.
        </p>
      )}
      {error && <p className="text-red-500 text-xs">{error}</p>}
    </div>
  );
}
