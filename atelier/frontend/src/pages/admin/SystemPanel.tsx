import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Cpu, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../api/client';
import type { SystemStatus } from '../../types';

export function SystemPanel({ onJumpCourse }: { onJumpCourse: (courseId: number) => void }) {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<SystemStatus>('/api/admin/system-status');
      setStatus(data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !status) {
    return (
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-10 text-center text-sm text-[var(--muted)]">
        Verificando diagnósticos locais...
      </div>
    );
  }

  if (!status) return null;

  const checks = [
    {
      name: 'Whisper Local (Transcrição)',
      ok: status.whisper_ready,
      detail: status.whisper_ready ? `Modelo pronto em ${status.whisper_path}` : `Modelo não encontrado em ${status.whisper_path}`,
    },
    {
      name: 'Tesseract OCR (Texto em quadros)',
      ok: status.tesseract_ready,
      detail: status.tesseract_ready ? 'Executável detectado' : 'Instale Tesseract-OCR no Windows para usar OCR',
    },
    {
      name: 'Ollama Local (Assistente IA)',
      ok: status.ollama_ready,
      detail: status.ollama_ready
        ? `Serviço ativo em 127.0.0.1:11434 (modelo ${status.ollama_model})`
        : 'Serviço Ollama não detectado na porta 11434',
    },
  ];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-lg font-bold text-[var(--ink)]">
          <Cpu className="h-5 w-5 text-[var(--accent)]" />
          Diagnóstico de IA, Mídia &amp; Fila
        </h2>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Atualizar
        </button>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        {checks.map((item) => (
          <div
            key={item.name}
            className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-4"
          >
            <div className="flex items-center gap-2">
              {item.ok ? (
                <CheckCircle2 className="h-4 w-4 text-[var(--success)]" />
              ) : (
                <AlertCircle className="h-4 w-4 text-amber-500" />
              )}
              <span className="text-sm font-bold text-[var(--ink)]">{item.name}</span>
            </div>
            <p className="mt-1.5 break-all text-xs text-[var(--muted)]">{item.detail}</p>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <h3 className="mb-2 text-sm font-bold text-[var(--ink)]">
          Integridade de Vídeos ({status.missing_videos.length} ausentes)
        </h3>
        {status.missing_videos.length === 0 ? (
          <p className="text-xs text-[var(--success)]">
            Todos os arquivos de vídeo cadastrados foram encontrados no disco.
          </p>
        ) : (
          <div className="space-y-2">
            {status.missing_videos.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/5 px-3.5 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-[var(--ink)]">{m.title}</span>
                  <p className="break-all text-[11px] text-[var(--muted)]">{m.video}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onJumpCourse(m.course)}
                  className="rounded-lg bg-[var(--accent-soft)] px-2.5 py-1 font-semibold text-[var(--accent)]"
                >
                  Abrir curso
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <h3 className="mb-3 text-sm font-bold text-[var(--ink)]">
          Últimos Processamentos (Whisper / OCR)
        </h3>
        {status.recent_jobs.length === 0 ? (
          <p className="text-xs text-[var(--muted)]">Nenhum processamento executado ainda.</p>
        ) : (
          <div className="space-y-1.5 text-xs">
            {status.recent_jobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--bg)] px-3 py-2"
              >
                <span className="font-medium text-[var(--ink)]">
                  {job.lesson_title} •{' '}
                  <span className="text-[var(--muted)]">
                    {job.kind === 'transcript' ? 'Transcrição' : 'OCR'}
                  </span>
                </span>
                <span className="font-semibold text-[var(--accent)]">
                  {job.status} {job.detail ? `— ${job.detail}` : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
