import { useScatterPlot } from '../context/ScatterPlotContext';
import { TextFilterInput } from './TextFilterInput';

export function LabelFilterInput() {
  const { state, updateLabelFilter } = useScatterPlot();
  return (
    <TextFilterInput
      label="Filter Labels"
      placeholder="Filter by label or description..."
      ready={state.isInitialized}
      apply={updateLabelFilter}
    />
  );
}
