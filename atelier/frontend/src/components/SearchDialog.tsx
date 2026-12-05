import { useEffect, useRef, useState } from 'react';
import { BookOpen, Film, Search, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../api/client';

interface SearchResult {
  courses: Array<{
    id: number;
    title: string;
    trail_title: string;
    modules: number;
    should_show_modules: boolean;
    resume_lesson_id?: number | null;
  }>;
  lessons: Array<{
    id: number;
    title: string;
    topic: string;
    module_id: number;
    module_title: string;
    course_id: number;
    course_title: string;
  }>;
}

interface SearchDialogProps {
  open: boolean;
  onClose: () => void;
}

export function SearchDialog({ open, onClose }: SearchDialogProps) {
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult>({ courses: [], lessons: [] });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<SearchResult>(
          `/api/student/search?q=${encodeURIComponent(query.trim())}`,
        );
        if (!cancelled) setResults(res);
      } catch {
        if (!cancelled) setResults({ courses: [], lessons: [] });
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-4 pt-16 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--line)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--accent)]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
            }}
            placeholder="Buscar cursos, módulos, seções ou aulas... (Esc para fechar)"
            className="flex-1 bg-transparent text-sm text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
          />
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
            aria-label="Fechar busca"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[62vh] space-y-4 overflow-y-auto p-4">
          {loading && (
            <p className="text-center text-xs text-[var(--muted)]">Buscando...</p>
          )}

          {!loading && results.courses.length === 0 && results.lessons.length === 0 && (
            <p className="py-6 text-center text-sm text-[var(--muted)]">
              Nenhum curso ou aula encontrado para "{query}".
            </p>
          )}

          {results.courses.length > 0 && (
            <div className="space-y-1.5">
              <p className="px-2 text-[11px] font-bold tracking-wider text-[var(--muted)] uppercase">
                Cursos ({results.courses.length})
              </p>
              {results.courses.map((c) => (
                <button
                  key={`c-${c.id}`}
                  type="button"
                  onClick={() => {
                    navigate(
                      !c.should_show_modules && c.resume_lesson_id
                        ? `/aula/${c.resume_lesson_id}`
                        : `/curso/${c.id}`,
                    );
                    onClose();
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-[var(--surface-muted)]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <BookOpen className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-[var(--ink)]">
                        {c.title}
                      </span>
                      <span className="block truncate text-xs text-[var(--muted)]">
                        {c.trail_title}
                      </span>
                    </span>
                  </span>
                  {c.should_show_modules && c.modules > 1 && (
                    <span className="shrink-0 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent)]">
                      {c.modules} sessões
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}

          {results.lessons.length > 0 && (
            <div className="space-y-1.5">
              <p className="px-2 text-[11px] font-bold tracking-wider text-[var(--muted)] uppercase">
                Aulas ({results.lessons.length})
              </p>
              {results.lessons.map((l) => (
                <button
                  key={`l-${l.id}`}
                  type="button"
                  onClick={() => {
                    navigate(`/aula/${l.id}?modulo=${l.module_id}`);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-[var(--surface-muted)]"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Film className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-[var(--ink)]">
                        {l.title}
                      </span>
                      <span className="block truncate text-xs text-[var(--muted)]">
                        {l.course_title} • {l.module_title}
                        {l.topic ? ` • ${l.topic}` : ''}
                      </span>
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
