import { useEffect } from 'react';
import { useDebouncedCallback, useId, useInputState } from '@mantine/hooks';

interface TextFilterInputProps {
  label: string;
  placeholder: string;
  ready: boolean;
  disabled?: boolean;
  apply: (value: string) => void | Promise<void>;
}

/** 入力はその場で更新し、描画に使うフィルターは入力が止まってから適用する。 */
export function TextFilterInput({
  label,
  placeholder,
  ready,
  disabled = false,
  apply,
}: TextFilterInputProps) {
  const id = useId();
  const [value, setValue] = useInputState('');
  const applyFilter = useDebouncedCallback(async (text: string) => {
    try {
      await apply(text);
    } catch (error) {
      console.error('Text filter update failed:', error);
    }
  }, 300);

  // 読み込み中に入力したラベルも初期化後に反映し、無効になったら予約を取り消す。
  useEffect(() => {
    if (!ready || disabled) return;
    applyFilter(value);
    return applyFilter.cancel;
  }, [value, ready, disabled, applyFilter]);

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-medium text-zinc-700">
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        disabled={disabled}
        onChange={setValue}
        placeholder={placeholder}
        className="px-3 py-2 bg-white border border-zinc-300 rounded text-zinc-800 text-sm"
      />
      {value && (
        <button
          onClick={() => setValue('')}
          className="text-xs text-zinc-500 hover:text-zinc-800 self-start"
        >
          Clear filter
        </button>
      )}
    </div>
  );
}
