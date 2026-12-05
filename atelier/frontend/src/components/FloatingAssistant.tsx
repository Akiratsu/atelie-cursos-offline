import React, { useState } from 'react';
import { Bot, Loader2, Send, Sparkles, X } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { apiFetch } from '../api/client';

interface SourceItem {
  lesson: number;
  title: string;
  text: string;
  seconds: number | null;
}

export function FloatingAssistant() {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sources, setSources] = useState<SourceItem[]>([]);

  if (location.pathname.startsWith('/admin') || location.pathname === '/login') {
    return null;
  }

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || loading) return;
    setLoading(true);
    setAnswer(null);
    setError(null);
    try {
      const res = await apiFetch<{ answer?: string; error?: string; sources?: SourceItem[] }>(
        '/api/student/assistant',
        {
          method: 'POST',
          body: JSON.stringify({ question }),
        },
      );
      setAnswer(res.answer || null);
      setError(res.error || null);
      setSources(res.sources || []);
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      {open && (
        <div className="fixed right-4 bottom-20 z-40 flex max-h-[75vh] w-[min(92vw,390px)] flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl">
          <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--accent-soft)] px-4 py-3">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--accent)] text-white">
                <Bot className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-xs font-bold text-[var(--ink)]">Assistente IA Ateliê</h3>
                <p className="text-[11px] text-[var(--muted)]">Busca em transcrições e prompts (Ollama)</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-lg p-1 text-[var(--muted)] hover:bg-[var(--surface)]"
              aria-label="Fechar assistente"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
            {!answer && !error && !loading && (
              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-[var(--muted)]">
                <Sparkles className="mb-1 h-4 w-4 text-[var(--accent)]" />
                Pergunte sobre qualquer aula, conceito, código ou prompt cadastrado na sua biblioteca.
              </div>
            )}

            {loading && (
              <div className="flex items-center gap-2 text-[var(--muted)]">
                <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                Consultando materiais e Ollama local...
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-[var(--ink)]">
                {error}
              </div>
            )}

            {answer && (
              <div className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 leading-relaxed whitespace-pre-wrap text-[var(--ink)]">
                {answer}
              </div>
            )}

            {sources.length > 0 && (
              <div className="space-y-1.5">
                <p className="font-bold text-[var(--muted)] uppercase">Fontes:</p>
                {sources.slice(0, 4).map((src, i) => (
                  <Link
                    key={i}
                    to={`/aula/${src.lesson}${src.seconds !== null ? `?t=${src.seconds}` : ''}`}
                    onClick={() => setOpen(false)}
                    className="block rounded-lg border border-[var(--line)] bg-[var(--bg)] p-2 hover:border-[var(--accent)]"
                  >
                    <span className="font-semibold text-[var(--accent)]">{src.title}</span>
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--muted)]">{src.text}</p>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <form onSubmit={handleAsk} className="flex gap-2 border-t border-[var(--line)] p-3">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Pergunte sobre as aulas..."
              className="flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)] outline-none focus:border-[var(--accent)]"
            />
            <button
              type="submit"
              disabled={loading || !question.trim()}
              className="rounded-xl bg-[var(--accent)] p-2 text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
              aria-label="Enviar pergunta"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Falar com Assistente IA"
        aria-label="Falar com Assistente IA"
        className="fixed right-5 bottom-5 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-br from-[#4f63f6] to-[#7c5cff] text-white shadow-xl transition hover:scale-105"
      >
        {open ? <X className="h-5 w-5" /> : <Bot className="h-5 w-5" />}
      </button>
    </>
  );
}
