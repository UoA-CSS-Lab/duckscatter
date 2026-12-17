import { DEFAULT_LABEL_FONT_SIZE, useScatterPlot } from '../context/ScatterPlotContext';
import { Slider } from './Slider';
import { TextFilterInput } from './TextFilterInput';
import { ColorExpressionInput } from './ColorExpressionInput';
import { FilteredPointModeSelector } from './FilteredPointModeSelector';
import { StatsDisplay } from './StatsDisplay';
import { HoverControlPanel } from './HoverControlPanel';
import { TimeFilterSlider } from './TimeFilterSlider';

export function ControlPanel() {
  const {
    state,
    updatePointAlpha,
    updatePointSizeScale,
    updateLabelFontSize,
    updateSearch,
    updateLabelFilter,
  } = useScatterPlot();
  // サイズ変更だけはデータの読み込みが完了してから受け付ける。
  const sizeDisabled = !state.isInitialized || state.isLoading;

  return (
    <div className="w-80 bg-zinc-100 border-r border-zinc-300 p-4 flex flex-col gap-4 overflow-y-auto">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-zinc-800">Controls</h2>
        <StatsDisplay />
      </div>
      <Slider
        label="Point Alpha"
        min={0}
        max={1}
        step={0.01}
        defaultValue={1}
        onChange={updatePointAlpha}
        minLabel="0"
        maxLabel="1"
      />
      <Slider
        label="Size Scale"
        min={0.1}
        max={10}
        step={0.05}
        defaultValue={1}
        disabled={sizeDisabled}
        onChange={updatePointSizeScale}
        formatValue={(value) => `${value.toFixed(2)}x`}
        minLabel="0.1x"
        maxLabel="10x"
      />
      <Slider
        label="Label Size"
        min={8}
        max={32}
        step={1}
        defaultValue={DEFAULT_LABEL_FONT_SIZE}
        disabled={sizeDisabled}
        onChange={updateLabelFontSize}
        formatValue={(value) => `${value} px`}
        minLabel="8 px"
        maxLabel="32 px"
      />
      <TimeFilterSlider />
      <ColorExpressionInput />
      <TextFilterInput
        label="Search Headlines"
        placeholder="Filter by headline..."
        ready={state.isInitialized}
        disabled={!state.isInitialized || !state.hasHeadlineText}
        apply={updateSearch}
      />
      <FilteredPointModeSelector />
      <TextFilterInput
        label="Filter Labels"
        placeholder="Filter by label or description..."
        ready={state.isInitialized}
        apply={updateLabelFilter}
      />
      <HoverControlPanel />
    </div>
  );
}
