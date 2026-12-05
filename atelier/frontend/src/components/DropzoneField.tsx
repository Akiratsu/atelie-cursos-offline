import React, { useRef, useState } from 'react';
import { FolderOpen, UploadCloud, X } from 'lucide-react';

interface DropzoneFieldProps {
  label: string;
  hint?: string;
  accept?: string;
  multiple?: boolean;
  files: File[];
  onFilesChange: (files: File[]) => void;
  pathValue?: string;
  onPathChange?: (value: string) => void;
  pathPlaceholder?: string;
}

export function DropzoneField({
  label,
  hint,
  accept,
  multiple = false,
  files,
  onFilesChange,
  pathValue,
  onPathChange,
  pathPlaceholder = 'C:\\Caminho\\completo\\do\\arquivo',
}: DropzoneFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [showPath, setShowPath] = useState(false);

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const dropped = Array.from(event.dataTransfer.files);
    if (!dropped.length) return;
    onFilesChange(multiple ? [...files, ...dropped] : [dropped[0]]);
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-[var(--muted)]">
          {label}
        </span>
        {onPathChange && (
          <button
            type="button"
            onClick={() => setShowPath((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            {showPath ? 'Ocultar caminho no PC' : 'Usar caminho no PC'}
          </button>
        )}
      </div>

      <div
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-4 text-center transition ${
          dragging
            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
            : 'border-[var(--line)] bg-[var(--surface-muted)]/50 hover:border-[var(--accent)]/60'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          className="hidden"
          onChange={(e) => {
            const picked = Array.from(e.target.files || []);
            if (picked.length) {
              onFilesChange(multiple ? [...files, ...picked] : [picked[0]]);
            }
            e.target.value = '';
          }}
        />
        <UploadCloud className="mb-1.5 h-5 w-5 text-[var(--accent)]" />
        <p className="text-sm font-medium text-[var(--ink)]">
          Arraste {multiple ? 'arquivos' : 'um arquivo'} ou clique para selecionar
        </p>
        {hint && <p className="mt-0.5 text-xs text-[var(--muted)]">{hint}</p>}
      </div>

      {files.length > 0 && (
        <ul className="space-y-1.5">
          {files.map((file, idx) => (
            <li
              key={`${file.name}-${idx}`}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs"
            >
              <span className="truncate font-medium text-[var(--ink)]">{file.name}</span>
              <button
                type="button"
                onClick={() => onFilesChange(files.filter((_, i) => i !== idx))}
                className="rounded p-0.5 text-[var(--muted)] hover:text-[var(--danger)]"
                aria-label="Remover seleção"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {showPath && onPathChange && (
        <input
          type="text"
          value={pathValue || ''}
          onChange={(e) => onPathChange(e.target.value)}
          placeholder={pathPlaceholder}
          className="w-full rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
        />
      )}
    </div>
  );
}
