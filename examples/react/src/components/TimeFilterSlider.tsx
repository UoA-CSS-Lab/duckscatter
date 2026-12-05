import { useState, useCallback } from 'react';
import { useScatterPlot } from '../context/ScatterPlotContext';

// 公開日は日単位なので、両端を UTC の日付境界に保つ。
const SECONDS_PER_DAY = 24 * 60 * 60;

// 両端の入力で同じつまみを使い、ブラウザごとの差分を一か所で管理する。
const RANGE_INPUT_CLASS = `absolute w-full h-2 top-1/2 -translate-y-1/2 appearance-none bg-transparent pointer-events-none
            [&::-webkit-slider-thumb]:pointer-events-auto
            [&::-webkit-slider-thumb]:w-4
            [&::-webkit-slider-thumb]:h-4
            [&::-webkit-slider-thumb]:appearance-none
            [&::-webkit-slider-thumb]:bg-blue-500
            [&::-webkit-slider-thumb]:rounded-full
            [&::-webkit-slider-thumb]:cursor-pointer
            [&::-webkit-slider-thumb]:shadow-md
            [&::-webkit-slider-thumb]:border-2
            [&::-webkit-slider-thumb]:border-white
            [&::-moz-range-thumb]:pointer-events-auto
            [&::-moz-range-thumb]:w-4
            [&::-moz-range-thumb]:h-4
            [&::-moz-range-thumb]:appearance-none
            [&::-moz-range-thumb]:bg-blue-500
            [&::-moz-range-thumb]:rounded-full
            [&::-moz-range-thumb]:cursor-pointer
            [&::-moz-range-thumb]:shadow-md
            [&::-moz-range-thumb]:border-2
            [&::-moz-range-thumb]:border-white`;

export function TimeFilterSlider() {
  const { state, updateTimeFilter } = useScatterPlot();
  const { timeRange } = state;

  if (!timeRange) return null;
  return (
    <TimeRangeControl
      key={`${timeRange.min}:${timeRange.max}`}
      timeRange={timeRange}
      updateTimeFilter={updateTimeFilter}
    />
  );
}

function TimeRangeControl({
  timeRange,
  updateTimeFilter,
}: {
  timeRange: { min: number; max: number };
  updateTimeFilter: (min: number | null, max: number | null) => Promise<void>;
}) {
  const [minValue, setMinValue] = useState(timeRange.min);
  const [maxValue, setMaxValue] = useState(timeRange.max);

  const handleMinChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const newMin = parseFloat(e.target.value);
      // 下端が上端を超えないようにする。
      const clampedMin = Math.min(newMin, maxValue);
      setMinValue(clampedMin);
      updateTimeFilter(clampedMin, maxValue);
    },
    [maxValue, updateTimeFilter]
  );

  const handleMaxChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const newMax = parseFloat(e.target.value);
      // 上端が下端を下回らないようにする。
      const clampedMax = Math.max(newMax, minValue);
      setMaxValue(clampedMax);
      updateTimeFilter(minValue, clampedMax);
    },
    [minValue, updateTimeFilter]
  );

  const handleReset = useCallback(() => {
    setMinValue(timeRange.min);
    setMaxValue(timeRange.max);
    void updateTimeFilter(null, null);
  }, [timeRange, updateTimeFilter]);

  // SQL が返す UNIX 秒を UTC の公開日として表示する。
  const formatTime = (timestamp: number) => {
    return new Date(timestamp * 1000).toLocaleDateString('ja-JP', {
      timeZone: 'UTC',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  // 選択範囲の割合を計算（トラックのハイライト用）
  const range = timeRange.max - timeRange.min;
  const minPercent = range > 0 ? ((minValue - timeRange.min) / range) * 100 : 0;
  const maxPercent = range > 0 ? ((maxValue - timeRange.min) / range) * 100 : 100;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex justify-between items-center">
        <label className="text-sm font-medium text-zinc-700">Publish Date</label>
        <button
          onClick={handleReset}
          className="text-xs text-zinc-500 hover:text-zinc-800 underline"
        >
          Reset
        </button>
      </div>

      <div className="relative h-6">
        {/* トラック背景 */}
        <div className="absolute top-1/2 -translate-y-1/2 w-full h-2 bg-zinc-200 rounded-lg" />

        {/* 選択範囲ハイライト */}
        <div
          className="absolute top-1/2 -translate-y-1/2 h-2 bg-blue-500 rounded-lg"
          style={{
            left: `${minPercent}%`,
            width: `${maxPercent - minPercent}%`,
          }}
        />

        {/* 最小値スライダー */}
        <input
          type="range"
          aria-label="Earliest publish date"
          min={timeRange.min}
          max={timeRange.max}
          step={SECONDS_PER_DAY}
          value={minValue}
          onChange={handleMinChange}
          className={RANGE_INPUT_CLASS}
        />

        {/* 最大値スライダー */}
        <input
          type="range"
          aria-label="Latest publish date"
          min={timeRange.min}
          max={timeRange.max}
          step={SECONDS_PER_DAY}
          value={maxValue}
          onChange={handleMaxChange}
          className={RANGE_INPUT_CLASS}
        />
      </div>

      {/* 日時表示 */}
      <div className="flex justify-between text-xs text-zinc-500">
        <span>{formatTime(minValue)}</span>
        <span>{formatTime(maxValue)}</span>
      </div>
    </div>
  );
}
