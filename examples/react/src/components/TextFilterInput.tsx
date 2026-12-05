import { useEffect, useId, useState } from 'react';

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
  const [value, setValue] = useState('');

  useEffect(() => {
    if (!ready || disabled) return;
    const timeout = setTimeout(() => {
      void (async () => {
        try {
          await apply(value);
        } catch (error) {
          console.error('Text filter update failed:', error);
        }
      })();
    }, 300);
    return () => clearTimeout(timeout);
  }, [value, ready, disabled, apply]);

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
        onChange={(event) => setValue(event.target.value)}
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
