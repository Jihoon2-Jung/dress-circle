import { useId, useMemo, useState } from 'react';
import { compactText, extractInitialConsonants } from '@/services/search/hybridSearch';

interface AutoCompleteInputProps {
  id?: string;
  label: string;
  required?: boolean;
  value: string;
  onChange: (value: string) => void;
  suggestions: string[];
  placeholder?: string;
  helperText?: string;
}

export function AutoCompleteInput({
  id,
  label,
  required = false,
  value,
  onChange,
  suggestions,
  placeholder,
  helperText,
}: AutoCompleteInputProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const [focused, setFocused] = useState(false);

  const filtered = useMemo(() => {
    const q = compactText(value);
    const qCho = extractInitialConsonants(value);
    if (!q) return suggestions.slice(0, 8);
    return suggestions
      .filter((item) => {
        const c = compactText(item);
        if (c === q) return false;
        return c.includes(q) || (qCho.length > 0 && extractInitialConsonants(item).includes(qCho));
      })
      .slice(0, 8);
  }, [suggestions, value]);

  return (
    <div className="relative space-y-1.5">
      <label htmlFor={inputId} className="block text-xs font-bold text-primary">
        {label}
        {required && <span className="ml-0.5 text-velvet">*</span>}
      </label>

      <input
        id={inputId}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => window.setTimeout(() => setFocused(false), 150)}
        placeholder={placeholder}
        autoComplete="off"
        className="w-full rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 text-sm text-primary placeholder:text-muted transition-colors focus:border-velvet focus:bg-surface focus:outline-none"
      />

      {helperText && <p className="text-[11px] text-muted">{helperText}</p>}

      {focused && filtered.length > 0 && (
        <ul
          role="listbox"
          className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-subtle bg-surface p-1 shadow-card-hover"
        >
          {filtered.map((item) => (
            <li key={item}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(item);
                  setFocused(false);
                }}
                className="w-full rounded-lg px-3 py-2 text-left text-xs font-medium text-primary hover:bg-elevated"
              >
                {item}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
