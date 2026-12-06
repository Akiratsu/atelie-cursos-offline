import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Cpu, RefreshCw, Subtitles } from 'lucide-react';
import { ApiError, apiFetch } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { SystemStatus, TranscriptCopyFormat } from '../../types';

export function SystemPanel({ onJumpCourse }: { onJumpCourse: (courseId: number) => void }) {
  const { preferences, refreshSession, notify } = useAuth();
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [copyFormat, setCopyFormat] = useState<TranscriptCopyFormat>(
    preferences.transcript_copy_format,
  );
  const [autoCaptions, setAutoCaptions] = useState(preferences.auto_captions);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<SystemStatus>('/api/admin/system-status');
      setStatus(data);
      if (data.preferences) {
        setCopyFormat(data.preferences.transcript_copy_format);
        setAutoCaptions(data.preferences.auto_captions);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const savePrefs = async (nextFormat: TranscriptCopyFormat, nextAutoCaptions: boolean) => {
    setCopyFormat(nextFormat);
    setAutoCaptions(nextAutoCaptions);
    setSavingPrefs(true);
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          transcript_copy_format: nextFormat,
          auto_captions: nextAutoCaptions,
        }),
      });
      await refreshSession();
      notify('Preferência de transcrição e legendas salva!', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao salvar preferência.', 'error');
    } finally {
      setSavingPrefs(false);
    }
  };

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

      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <Subtitles className="h-4 w-4 text-[var(--accent)]" />
              Preferências de Legendas (SRT/VTT) &amp; Cópia de Transcrição
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Aulas com <strong>.srt</strong> ou <strong>.vtt</strong> ganham legendas nativas (botão <strong>CC</strong>) no player de vídeo automaticamente. Transcrições em <strong>.txt</strong> puro ficam disponíveis apenas para leitura, botão Copiar e MCP/IA.
            </p>
          </div>
          {savingPrefs && (
            <span className="text-xs font-semibold text-[var(--accent)]">Salvando...</span>
          )}
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-semibold uppercase text-[var(--muted)]">
            Formato padrão no botão &ldquo;Copiar Transcrição&rdquo;
          </span>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {[
              {
                id: 'txt' as const,
                label: 'TXT (Texto limpo)',
                hint: 'Ideal para colar em IA (Claude/ChatGPT) sem marcações de tempo.',
              },
              {
                id: 'srt' as const,
                label: 'SRT (SubRip)',
                hint: 'Mantém índices e tempos (00:00:00,000) compatível com editores.',
              },
              {
                id: 'vtt' as const,
                label: 'VTT (WebVTT)',
                hint: 'Formato web padrão (WEBVTT) usado nativamente pelo player.',
              },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => void savePrefs(opt.id, autoCaptions)}
                className={`rounded-xl border p-3 text-left transition ${
                  copyFormat === opt.id
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--line)] bg-[var(--bg)] hover:border-[var(--accent)]/60'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[var(--ink)]">{opt.label}</span>
                  {copyFormat === opt.id && (
                    <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold text-white">
                      Padrão
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-[var(--muted)]">{opt.hint}</p>
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center gap-2.5 pt-1 text-xs font-medium text-[var(--ink)]">
          <input
            type="checkbox"
            checked={autoCaptions}
            onChange={(e) => void savePrefs(copyFormat, e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Ativar legendas (CC) automaticamente no Player quando a aula possuir SRT ou VTT
        </label>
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
