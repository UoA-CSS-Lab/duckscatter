import { useUncontrolled } from '@mantine/hooks';

interface SliderProps {
  /** ラベルテキスト */
  label: string;
  /** 最小値 */
  min: number;
  /** 最大値 */
  max: number;
  /** ステップ値 */
  step: number;
  /** 初期値 */
  defaultValue: number;
  /** 読み込み中など、値を変更できないときに指定する */
  disabled?: boolean;
  /** 値変更時のコールバック */
  onChange: (value: number) => void;
  /** 表示用のフォーマット関数（デフォルト: 小数点 2 桁） */
  formatValue?: (v: number) => string;
  /** 左端のラベル */
  minLabel?: string;
  /** 右端のラベル */
  maxLabel?: string;
}

/**
 * 汎用スライダーコンポーネント
 */
export function Slider({
  label,
  min,
  max,
  step,
  defaultValue,
  disabled = false,
  onChange,
  formatValue = (v) => v.toFixed(2),
  minLabel,
  maxLabel,
}: SliderProps) {
  const [value, setValue] = useUncontrolled({ defaultValue, onChange });

  return (
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium text-zinc-700">
        {label}: {formatValue(value)}
      </label>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => setValue(event.currentTarget.valueAsNumber)}
        className="w-full h-2 bg-zinc-200 rounded-lg appearance-none cursor-pointer accent-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
      />
      {(minLabel || maxLabel) && (
        <div className="flex justify-between text-xs text-zinc-500">
          <span>{minLabel ?? min}</span>
          <span>{maxLabel ?? max}</span>
        </div>
      )}
    </div>
  );
}
