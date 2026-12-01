import { useEffect, useRef, useState } from 'react';

export interface PathPromptRequest {
  title: string;
  description: string;
  initialValue: string;
  placeholder: string;
  confirmLabel: string;
  onSubmit: (value: string) => void;
}

/**
 * In-app replacement for window.prompt. `ConfirmHost` is confirm-only (no text
 * field) and belongs to another owner, so rename/create use this dialog styled
 * from the same tokens: rounded-panel, ink-900, white/10 border. It never blocks
 * the renderer and Escape/backdrop cancel like every other dialog in the app.
 */
export function PathPromptDialog({
  request,
  onCancel
}: {
  request: PathPromptRequest;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(request.initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    // Select the file name but keep the parent path, so a rename starts editable.
    const slash = request.initialValue.lastIndexOf('/');
    input.setSelectionRange(slash + 1, request.initialValue.length);
  }, [request.initialValue]);

  const submit = () => {
    const next = value.trim();
    if (!next) return;
    request.onSubmit(next);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--scrim)] px-4 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={request.title}
        className="w-full max-w-sm rounded-panel border border-line-2 bg-base-2 p-4 shadow-sheet"
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
        }}
      >
        <h2 className="text-sm font-semibold text-ink">{request.title}</h2>
        <p className="mt-1.5 text-xs leading-relaxed text-ink-3">{request.description}</p>
        <input
          ref={inputRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={request.placeholder}
          spellCheck={false}
          autoComplete="off"
          aria-label={request.title}
          className="mt-3 w-full rounded-xl border border-line bg-base px-3 py-2 font-mono text-xs text-ink outline-none transition-colors placeholder:text-ink-5 focus:border-accent-line"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="apple-btn rounded-xl bg-overlay px-3.5 py-2 text-xs font-medium text-ink-3 hover:text-ink cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!value.trim()}
            className="apple-btn-primary rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-40 cursor-pointer"
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
