import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Layers, Loader2, Play, Sparkles, Square, Wand2, X } from 'lucide-react';
import { ApiError, apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type {
  CoverPlanItem,
  ImageProviderInfo,
  ImageSettings,
  ImageStylePreset,
} from '../types';

interface CoverGeneratorModalProps {
  open: boolean;
  title: string;
  description?: string;
  kind: 'formation' | 'trail' | 'course' | 'module';
  orientation: 'portrait' | 'landscape';
  onClose: () => void;
  onApplyFile: (file: File) => void;
}

export function CoverGeneratorModal({
  open,
  title,
  description = '',
  kind,
  orientation,
  onClose,
  onApplyFile,
}: CoverGeneratorModalProps) {
  const { notify } = useAuth();
  const [providers, setProviders] = useState<ImageProviderInfo[]>([]);
  const [styles, setStyles] = useState<ImageStylePreset[]>([]);
  const [provider, setProvider] = useState('pollinations');
  const [styleId, setStyleId] = useState('saas_dark');
  const [prompt, setPrompt] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPreviewUrl(null);
    setPrompt('');
    void apiFetch<{
      image_settings: ImageSettings;
      image_providers: ImageProviderInfo[];
      image_styles: ImageStylePreset[];
    }>('/api/admin/settings').then((res) => {
      setProviders(res.image_providers);
      setStyles(res.image_styles);
      setProvider(res.image_settings.image_provider);
      setStyleId(res.image_settings.image_style);
    });
  }, [open]);

  if (!open) return null;

  const generatePreview = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ data_url: string; prompt: string }>('/api/admin/covers/preview', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          kind,
          orientation,
          provider,
          style_id: styleId,
          prompt: prompt.trim(),
        }),
      });
      setPreviewUrl(res.data_url);
      if (!prompt.trim()) setPrompt(res.prompt);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Falha ao gerar prévia.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const applyGenerated = async () => {
    if (!previewUrl) return;
    const blob = await fetch(previewUrl).then((r) => r.blob());
    const ext = blob.type.includes('webp') ? 'webp' : 'png';
    const file = new File([blob], `ia-capa-${kind}-${Date.now()}.${ext}`, { type: blob.type || 'image/png' });
    onApplyFile(file);
    notify('Capa gerada aplicada! Clique em Salvar para confirmar.', 'success');
    onClose();
  };

  const selectedProvider = providers.find((p) => p.id === provider);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-bold text-[var(--ink)]">
              <Sparkles className="h-5 w-5 text-[var(--accent)]" />
              Gerar Capa com IA ({orientation === 'portrait' ? 'Vertical 9:16' : 'Horizontal 16:9'})
            </h3>
            <p className="text-xs text-[var(--muted)]">
              Para: <strong>{title || 'Novo item'}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">Provedor / API</span>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs font-medium text-[var(--ink)]"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">DNA Visual (Estilo)</span>
            <select
              value={styleId}
              onChange={(e) => {
                setStyleId(e.target.value);
                setPrompt('');
              }}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs font-medium text-[var(--ink)]"
            >
              {styles.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {selectedProvider && (
          <p className="rounded-xl bg-[var(--bg)] px-3 py-2 text-[11px] text-[var(--muted)]">
            {selectedProvider.note}{' '}
            {selectedProvider.needs_key && '(Configure sua chave em Admin → Sistema & IA.)'}
          </p>
        )}

        <label className="block space-y-1">
          <span className="text-xs font-semibold uppercase text-[var(--muted)]">
            Prompt personalizado (deixe em branco para gerar automático sem texto)
          </span>
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Opcional: descreva a cena em inglês para melhores resultados..."
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-xs text-[var(--ink)]"
          />
        </label>

        {previewUrl && (
          <div className="flex justify-center rounded-2xl border border-[var(--line)] bg-black/50 p-4">
            <img
              src={previewUrl}
              alt="Prévia gerada"
              className={`rounded-xl border border-white/15 object-cover shadow-lg ${
                orientation === 'portrait' ? 'aspect-[607/1080] max-h-72' : 'aspect-video max-h-60'
              }`}
            />
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void generatePreview()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] px-4 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
            {busy ? 'Gerando...' : previewUrl ? 'Gerar outra variação' : 'Gerar Prévia'}
          </button>
          {previewUrl && (
            <button
              type="button"
              onClick={() => void applyGenerated()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-bold text-white hover:bg-[var(--accent-hover)]"
            >
              <CheckCircle2 className="h-4 w-4" />
              Usar esta Capa
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface BatchCoverModalProps {
  open: boolean;
  scope: 'formation' | 'trail' | 'course';
  targetId: number;
  targetTitle: string;
  onClose: () => void;
  onFinished: () => void;
}

export function BatchCoverModal({
  open,
  scope,
  targetId,
  targetTitle,
  onClose,
  onFinished,
}: BatchCoverModalProps) {
  const { notify } = useAuth();
  const [providers, setProviders] = useState<ImageProviderInfo[]>([]);
  const [styles, setStyles] = useState<ImageStylePreset[]>([]);
  const [provider, setProvider] = useState('pollinations');
  const [styleId, setStyleId] = useState('saas_dark');
  const [customStyle, setCustomStyle] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [includeModules, setIncludeModules] = useState(true);
  const [plan, setPlan] = useState<CoverPlanItem[]>([]);
  const [results, setResults] = useState<Record<string, { status: string; url?: string; error?: string }>>({});
  const [running, setRunning] = useState(false);
  const stopRef = useRef(false);

  const loadPlan = async () => {
    const res = await apiFetch<{ items: CoverPlanItem[] }>(
      `/api/admin/covers/plan?scope=${scope}&id=${targetId}&only_missing=${onlyMissing ? '1' : '0'}&include_modules=${includeModules ? '1' : '0'}`,
    );
    setPlan(res.items);
    setResults({});
  };

  useEffect(() => {
    if (!open) return;
    void apiFetch<{
      image_settings: ImageSettings;
      image_providers: ImageProviderInfo[];
      image_styles: ImageStylePreset[];
    }>('/api/admin/settings').then((res) => {
      setProviders(res.image_providers);
      setStyles(res.image_styles);
      setProvider(res.image_settings.image_provider);
      setStyleId(res.image_settings.image_style);
    });
  }, [open]);

  useEffect(() => {
    if (!open || !targetId) return;
    void loadPlan();
  }, [open, scope, targetId, onlyMissing, includeModules]);

  if (!open) return null;

  const keyOf = (item: CoverPlanItem) => `${item.kind}-${item.target_id}-${item.field}`;

  const startBatch = async () => {
    if (!plan.length) return;
    setRunning(true);
    stopRef.current = false;
    let okCount = 0;

    for (const item of plan) {
      if (stopRef.current) break;
      const k = keyOf(item);
      setResults((prev) => ({ ...prev, [k]: { status: 'gerando' } }));
      try {
        const res = await apiFetch<{ cover_url: string }>('/api/admin/covers/generate-target', {
          method: 'POST',
          body: JSON.stringify({
            kind: item.kind,
            target_id: item.target_id,
            field: item.field,
            provider,
            style_id: styleId,
            custom_style: customStyle.trim(),
          }),
        });
        okCount++;
        setResults((prev) => ({
          ...prev,
          [k]: { status: 'ok', url: `${res.cover_url}?t=${Date.now()}` },
        }));
      } catch (err) {
        setResults((prev) => ({
          ...prev,
          [k]: { status: 'erro', error: err instanceof ApiError ? err.message : 'Falha' },
        }));
      }
    }

    setRunning(false);
    if (okCount > 0) {
      notify(`${okCount} capa(s) gerada(s) e salva(s)!`, 'success');
      onFinished();
    }
  };

  return (
    <div
      onClick={() => !running && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-4">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-bold text-[var(--ink)]">
              <Layers className="h-5 w-5 text-[var(--accent)]" />
              Gerar Capas em Cadeia com IA
            </h3>
            <p className="text-xs text-[var(--muted)]">
              Escopo: <strong>{targetTitle}</strong> • Mantém a identidade visual unificada em toda a hierarquia.
            </p>
          </div>
          {!running && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-[var(--muted)] hover:bg-[var(--surface-muted)]"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase text-[var(--muted)]">Provedor / API</span>
              <select
                disabled={running}
                value={provider}
                onChange={(e) => setProvider(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs font-medium text-[var(--ink)]"
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-semibold uppercase text-[var(--muted)]">DNA Visual da Cadeia</span>
              <select
                disabled={running}
                value={styleId}
                onChange={(e) => setStyleId(e.target.value)}
                className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs font-medium text-[var(--ink)]"
              >
                {styles.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <input
            type="text"
            disabled={running}
            value={customStyle}
            onChange={(e) => setCustomStyle(e.target.value)}
            placeholder="Estilo personalizado opcional para toda a cadeia (em inglês melhora consistência)..."
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-xs text-[var(--ink)]"
          />

          <div className="flex flex-wrap gap-4 text-xs text-[var(--ink)]">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={running}
                checked={onlyMissing}
                onChange={(e) => setOnlyMissing(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Somente itens sem capa (preserva capas existentes)
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={running}
                checked={includeModules}
                onChange={(e) => setIncludeModules(e.target.checked)}
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Incluir capas das Sessões / Módulos
            </label>
          </div>

          <div className="rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3">
            <p className="mb-2 text-xs font-bold text-[var(--ink)]">
              Fila de geração ({plan.length} {plan.length === 1 ? 'capa' : 'capas'})
            </p>
            {plan.length === 0 ? (
              <p className="py-4 text-center text-xs text-[var(--muted)]">
                Todos os itens deste escopo já possuem capa! Desmarque &ldquo;Somente itens sem capa&rdquo; para regerar.
              </p>
            ) : (
              <div className="max-h-60 divide-y divide-[var(--line)] overflow-y-auto">
                {plan.map((item) => {
                  const st = results[keyOf(item)];
                  return (
                    <div
                      key={keyOf(item)}
                      className="flex items-center justify-between gap-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {st?.url && (
                          <img
                            src={st.url}
                            alt={item.label}
                            className="h-8 w-12 shrink-0 rounded object-cover"
                          />
                        )}
                        <div className="min-w-0">
                          <span className="block truncate font-semibold text-[var(--ink)]">
                            {item.label}
                          </span>
                          <span className="text-[10px] text-[var(--muted)]">
                            {item.orientation === 'portrait' ? '607×1080 (Vertical)' : '1080×607 (Horizontal)'}
                          </span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 font-semibold ${
                          st?.status === 'ok'
                            ? 'text-[var(--success)]'
                            : st?.status === 'erro'
                              ? 'text-[var(--danger)]'
                              : st?.status === 'gerando'
                                ? 'text-[var(--accent)]'
                                : 'text-[var(--muted)]'
                        }`}
                      >
                        {st?.status === 'ok'
                          ? 'Salva ✓'
                          : st?.status === 'erro'
                            ? st.error || 'Erro'
                            : st?.status === 'gerando'
                              ? 'Gerando...'
                              : 'Na fila'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--line)] px-6 py-4">
          {running ? (
            <button
              type="button"
              onClick={() => {
                stopRef.current = true;
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs font-semibold text-[var(--danger)]"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              Parar após atual
            </button>
          ) : (
            <button
              type="button"
              disabled={plan.length === 0}
              onClick={() => void startBatch()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 py-2 text-xs font-bold text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Gerar {plan.length} {plan.length === 1 ? 'Capa' : 'Capas'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
