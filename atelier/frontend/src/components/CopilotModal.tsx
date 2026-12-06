import { useEffect, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, Cpu, PlayCircle, Sparkles, X } from 'lucide-react';
import { Link } from 'react-router-dom';

interface CopilotModalProps {
  open: boolean;
  title: string;
  subtitle?: string;
  prompt: string;
  courseId?: number;
  moduleId?: number;
  videoUrl?: string | null;
  onClose: () => void;
}

export function CopilotModal({
  open,
  title,
  subtitle,
  prompt,
  courseId,
  moduleId,
  videoUrl,
  onClose,
}: CopilotModalProps) {
  const [showVideo, setShowVideo] = useState(false);
  const [copied, setCopied] = useState<'prompt' | 'mcp' | null>(null);

  useEffect(() => {
    if (open) setShowVideo(false);
  }, [open, title, prompt]);

  if (!open) return null;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(prompt);
    setCopied('prompt');
    window.setTimeout(() => setCopied(null), 2000);
  };

  const handleCopyWithMcp = async () => {
    const refParts = [
      courseId ? `curso=${courseId}` : '',
      moduleId ? `modulo=${moduleId}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    const mcpHeader = `Antes de responder, use o servidor MCP local "atelie" (chame obter_copiloto(${refParts}) ou preparar_projeto para ler as aulas, transcrições, prompts e arquivos anexos deste módulo).\n\n`;
    await navigator.clipboard.writeText(`${mcpHeader}${prompt}`);
    setCopied('mcp');
    window.setTimeout(() => setCopied(null), 2200);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--line)] px-6 py-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-[var(--ink)]">Copiloto IA: {title}</h2>
              {subtitle && (
                <p className="mt-0.5 line-clamp-2 text-xs text-[var(--muted)]">{subtitle}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {videoUrl && (
            <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--bg)]">
              <button
                type="button"
                onClick={() => setShowVideo((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-muted)]/50"
              >
                <span className="inline-flex items-center gap-2">
                  <PlayCircle className="h-4 w-4 text-[var(--accent)]" />
                  {showVideo ? 'Ocultar vídeo' : 'Veja o vídeo explicando como usar o Copiloto'}
                </span>
                {showVideo ? (
                  <ChevronUp className="h-4 w-4 text-[var(--muted)]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[var(--muted)]" />
                )}
              </button>
              {showVideo && (
                <div className="border-t border-[var(--line)] bg-black p-2">
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    src={videoUrl}
                    className="aspect-video max-h-64 w-full rounded-lg"
                  />
                </div>
              )}
            </div>
          )}

          {/* 3-Step Visual Guide */}
          <div className="grid grid-cols-3 gap-2.5">
            {[
              { step: '1', label: 'Copie o prompt' },
              { step: '2', label: 'Cole na sua IA' },
              { step: '3', label: 'Siga o passo a passo' },
            ].map((item) => (
              <div
                key={item.step}
                className="flex flex-col items-center rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-3 text-center"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-bold text-white">
                  {item.step}
                </span>
                <span className="mt-1.5 text-xs font-medium text-[var(--ink)]">{item.label}</span>
              </div>
            ))}
          </div>

          {/* Prompt Scroll Box */}
          <div className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4">
            <pre className="max-h-56 overflow-y-auto font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ink)]">
              {prompt}
            </pre>
          </div>

          <p className="text-center text-xs text-[var(--muted)]">
            Cole tudo de uma vez na sua IA (Claude Code, Codex CLI, Cursor ou ChatGPT).
          </p>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent)]/25 bg-[var(--accent-soft)]/50 px-3.5 py-2.5 text-xs">
            <span className="flex items-center gap-2 text-[var(--ink)]">
              <Cpu className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <span>
                MCP Local ativo{moduleId ? ` · Módulo #${moduleId}` : ''}
                {courseId ? ` · Curso #${courseId}` : ''}
              </span>
            </span>
            <Link
              to="/perfil"
              onClick={onClose}
              className="font-semibold text-[var(--accent)] hover:underline"
            >
              Configurar MCP →
            </Link>
          </div>
        </div>

        {/* Footer CTA */}
        <div className="grid gap-2 border-t border-[var(--line)] px-6 py-4 sm:grid-cols-[1fr_auto]">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#4f63f6] to-[#7c5cff] px-4 py-3 text-sm font-bold text-white shadow-lg transition hover:opacity-95"
          >
            {copied === 'prompt' ? (
              <>
                <Check className="h-4 w-4" /> Copiado para a IA!
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" /> Copiar para a IA
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => void handleCopyWithMcp()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-4 py-3 text-xs font-bold text-[var(--accent)] transition hover:bg-[var(--accent)] hover:text-white"
            title="Copia o comando já instruindo a IA a consultar as aulas e arquivos via MCP local"
          >
            {copied === 'mcp' ? (
              <>
                <Check className="h-4 w-4" /> Prompt + MCP copiado!
              </>
            ) : (
              <>
                <Cpu className="h-4 w-4" /> Copiar + MCP
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
