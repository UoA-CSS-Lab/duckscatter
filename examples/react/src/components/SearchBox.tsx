import { useScatterPlot } from '../context/ScatterPlotContext';
import { TextFilterInput } from './TextFilterInput';

export function SearchBox() {
  const { state, updateSearch } = useScatterPlot();
  return (
    <TextFilterInput
      label="Search Headlines"
      placeholder="Filter by headline..."
      ready={state.isInitialized}
      disabled={!state.isInitialized || !state.hasHeadlineText}
      apply={updateSearch}
    />
  );
}
