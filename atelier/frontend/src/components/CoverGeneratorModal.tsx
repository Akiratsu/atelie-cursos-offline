import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import { ApiError, apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type {
  CoverPlanItem,
  ImageProviderInfo,
  ImageSettings,
  ImageStylePreset,
  OpenRouterImageModel,
  OpenRouterLlmModel,
} from '../types';

interface CoverGeneratorModalProps {
  open: boolean;
  title: string;
  description?: string;
  kind: 'formation' | 'trail' | 'course' | 'module';
  targetId?: number | null;
  orientation: 'portrait' | 'landscape';
  onClose: () => void;
  onApplyFile: (file: File) => void;
}

function formatLlmOption(m: OpenRouterLlmModel): string {
  if (m.is_free) return `[GRÁTIS] ${m.name} (${m.id})`;
  const price = m.prompt_per_1m !== null ? `$${m.prompt_per_1m}/1M` : '';
  return `${m.name}${price ? ` · ${price}` : ''} (${m.id})`;
}

export function CoverGeneratorModal({
  open,
  title,
  description = '',
  kind,
  targetId = null,
  orientation,
  onClose,
  onApplyFile,
}: CoverGeneratorModalProps) {
  const { notify } = useAuth();
  const [providers, setProviders] = useState<ImageProviderInfo[]>([]);
  const [styles, setStyles] = useState<ImageStylePreset[]>([]);
  const [provider, setProvider] = useState('openrouter');
  const [imageModel, setImageModel] = useState('google/gemini-2.5-flash-image');
  const [llmModel, setLlmModel] = useState('deepseek/deepseek-chat');
  const [useLlmPrompt, setUseLlmPrompt] = useState(true);
  const [hasOrKey, setHasOrKey] = useState(false);
  const [styleId, setStyleId] = useState('auto');
  const [customStyle, setCustomStyle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [summary, setSummary] = useState('');
  const [sourcesNote, setSourcesNote] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drafting, setDrafting] = useState(false);

  // OpenRouter live catalog
  const [orImageModels, setOrImageModels] = useState<OpenRouterImageModel[]>([]);
  const [orLlmModels, setOrLlmModels] = useState<OpenRouterLlmModel[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [imgSearch, setImgSearch] = useState('');
  const [llmSearch, setLlmSearch] = useState('');
  const [onlyFreeLlm, setOnlyFreeLlm] = useState(false);

  const loadCatalog = useCallback(async (refresh = false) => {
    setLoadingCatalog(true);
    try {
      const res = await apiFetch<{
        image_models?: OpenRouterImageModel[];
        llm_models?: OpenRouterLlmModel[];
      }>(`/api/admin/covers/openrouter/models?kind=all${refresh ? '&refresh=1' : ''}`);
      if (res.image_models) setOrImageModels(res.image_models);
      if (res.llm_models) setOrLlmModels(res.llm_models);
    } catch {
      // Catalog is optional; keep manual input available
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setPreviewUrl(null);
    setPrompt('');
    setSummary('');
    setSourcesNote('');
    void apiFetch<{
      image_settings: ImageSettings;
      image_providers: ImageProviderInfo[];
      image_styles: ImageStylePreset[];
    }>('/api/admin/settings').then((res) => {
      setProviders(res.image_providers);
      setStyles(res.image_styles);
      setProvider(res.image_settings.image_provider);
      setImageModel(res.image_settings.image_model);
      setStyleId(res.image_settings.image_style || 'auto');
      setLlmModel(res.image_settings.image_llm_model || 'deepseek/deepseek-chat');
      setHasOrKey(Boolean(res.image_settings.openrouter_api_key_set));
      setUseLlmPrompt(res.image_settings.image_use_llm_prompt !== false);
      if (res.image_settings.image_provider === 'openrouter' || res.image_settings.openrouter_api_key_set) {
        void loadCatalog(false);
      }
    });
  }, [open, loadCatalog]);

  const filteredImgModels = useMemo(() => {
    const q = imgSearch.trim().toLowerCase();
    if (!q) return orImageModels;
    return orImageModels.filter(
      (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q),
    );
  }, [orImageModels, imgSearch]);

  const filteredLlmModels = useMemo(() => {
    const q = llmSearch.trim().toLowerCase();
    return orLlmModels.filter((m) => {
      if (onlyFreeLlm && !m.is_free) return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
    });
  }, [orLlmModels, llmSearch, onlyFreeLlm]);

  if (!open) return null;

  const draftPrompt = async () => {
    setDrafting(true);
    try {
      const res = await apiFetch<{
        summary: string;
        prompt: string;
        llm_model: string;
        sources_used?: { modules: number; lessons: number; transcripts: number };
      }>('/api/admin/covers/draft-prompt', {
        method: 'POST',
        body: JSON.stringify({
          kind,
          target_id: targetId || undefined,
          title,
          description,
          orientation,
          style_id: styleId,
          custom_style: customStyle.trim(),
          llm_model: llmModel,
        }),
      });
      setPrompt(res.prompt);
      setSummary(res.summary || '');
      if (res.sources_used) {
        setSourcesNote(
          `Baseado em ${res.sources_used.modules} módulo(s), ${res.sources_used.lessons} aula(s) e ${res.sources_used.transcripts} transcrição(ões) via ${res.llm_model}`,
        );
      }
      notify('Resumo e prompt criados pela IA com base no conteúdo do curso!', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Falha ao criar prompt com IA.', 'error');
    } finally {
      setDrafting(false);
    }
  };

  const generatePreview = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{
        data_url: string;
        prompt: string;
        summary?: string;
        sources_used?: { modules: number; lessons: number; transcripts: number };
      }>('/api/admin/covers/preview', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          kind,
          target_id: targetId || undefined,
          orientation,
          provider,
          model: provider === 'openrouter' ? imageModel : undefined,
          style_id: styleId,
          custom_style: customStyle.trim(),
          llm_model: llmModel,
          use_llm_prompt: useLlmPrompt && hasOrKey && !prompt.trim(),
          prompt: prompt.trim(),
        }),
      });
      setPreviewUrl(res.data_url);
      if (!prompt.trim() && res.prompt) setPrompt(res.prompt);
      if (res.summary) setSummary(res.summary);
      if (res.sources_used) {
        setSourcesNote(
          `Baseado em ${res.sources_used.modules} módulo(s), ${res.sources_used.lessons} aula(s) e ${res.sources_used.transcripts} transcrição(ões)`,
        );
      }
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Falha ao gerar prévia.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const applyGenerated = async () => {
    if (!previewUrl) return;
    const blob = await fetch(previewUrl).then((r) => r.blob());
    const ext = blob.type.includes('webp') ? 'webp' : blob.type.includes('jpeg') ? 'jpg' : 'png';
    const file = new File([blob], `ia-capa-${kind}-${Date.now()}.${ext}`, {
      type: blob.type || 'image/png',
    });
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
        className="max-h-[92vh] w-full max-w-3xl space-y-4 overflow-y-auto rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-bold text-[var(--ink)]">
              <Sparkles className="h-5 w-5 text-[var(--accent)]" />
              Gerar Capa com IA ({orientation === 'portrait' ? 'Vertical 9:16' : 'Horizontal 16:9'})
            </h3>
            <p className="text-xs text-[var(--muted)]">
              Para: <strong>{title || 'Novo item'}</strong>
              {targetId ? ' • A IA lê módulos, aulas e transcrições reais do curso' : ''}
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
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Provedor de Imagem
            </span>
            <select
              value={provider}
              onChange={(e) => {
                const next = e.target.value;
                setProvider(next);
                if (next === 'openrouter' && orImageModels.length === 0) void loadCatalog(false);
              }}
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
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Direção Criativa (Opcional)
            </span>
            <select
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

        {provider === 'openrouter' && (
          <div className="space-y-3 rounded-xl border border-[var(--accent)]/30 bg-[var(--bg)]/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--ink)]">
                Catálogo OpenRouter ({orImageModels.length} imagem • {orLlmModels.length} LLM)
              </span>
              <button
                type="button"
                disabled={loadingCatalog}
                onClick={() => void loadCatalog(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
              >
                <RefreshCw className={`h-3 w-3 ${loadingCatalog ? 'animate-spin' : ''}`} />
                {loadingCatalog ? 'Atualizando...' : 'Atualizar catálogo'}
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                    Modelo de Imagem
                  </span>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3 w-3 -translate-y-1/2 text-[var(--muted)]" />
                  <input
                    type="search"
                    value={imgSearch}
                    onChange={(e) => setImgSearch(e.target.value)}
                    placeholder="Buscar flux, banana, seedream..."
                    className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] py-1 pr-2 pl-7 text-[11px] text-[var(--ink)]"
                  />
                </div>
                <select
                  value={imageModel}
                  onChange={(e) => setImageModel(e.target.value)}
                  className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                >
                  {!filteredImgModels.some((m) => m.id === imageModel) && (
                    <option value={imageModel}>{imageModel}</option>
                  )}
                  {filteredImgModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.id})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                    LLM p/ Resumo &amp; Prompt
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] text-[var(--muted)]">
                    <input
                      type="checkbox"
                      checked={onlyFreeLlm}
                      onChange={(e) => setOnlyFreeLlm(e.target.checked)}
                      className="h-3 w-3 accent-[var(--accent)]"
                    />
                    Só grátis
                  </label>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3 w-3 -translate-y-1/2 text-[var(--muted)]" />
                  <input
                    type="search"
                    value={llmSearch}
                    onChange={(e) => setLlmSearch(e.target.value)}
                    placeholder="Buscar deepseek, gemini, llama..."
                    className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] py-1 pr-2 pl-7 text-[11px] text-[var(--ink)]"
                  />
                </div>
                <select
                  value={llmModel}
                  onChange={(e) => setLlmModel(e.target.value)}
                  className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                >
                  {!filteredLlmModels.some((m) => m.id === llmModel) && (
                    <option value={llmModel}>{llmModel}</option>
                  )}
                  {filteredLlmModels.slice(0, 120).map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatLlmOption(m)}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        )}

        {selectedProvider && provider !== 'openrouter' && (
          <p className="rounded-xl bg-[var(--bg)] px-3 py-2 text-[11px] text-[var(--muted)]">
            {selectedProvider.note}{' '}
            {selectedProvider.needs_key && '(Configure sua chave em Admin → Sistema & IA.)'}
          </p>
        )}

        <input
          type="text"
          value={customStyle}
          onChange={(e) => setCustomStyle(e.target.value)}
          placeholder="Instrução visual livre opcional (ex.: pintura a óleo quente, anime clean, fotografia dramática...)"
          className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-xs text-[var(--ink)]"
        />

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Prompt da Capa (editável)
            </span>
            {hasOrKey && (
              <div className="flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--muted)]">
                  <input
                    type="checkbox"
                    checked={useLlmPrompt}
                    onChange={(e) => setUseLlmPrompt(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--accent)]"
                  />
                  Auto-criar prompt via LLM
                </label>
                <button
                  type="button"
                  disabled={drafting || busy}
                  onClick={() => void draftPrompt()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-50"
                >
                  {drafting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  {drafting ? 'Lendo transcrições...' : 'Gerar Prompt com IA'}
                </button>
              </div>
            )}
          </div>
          {summary && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-[var(--ink)]">
              <strong className="text-emerald-500">Resumo do conteúdo:</strong> {summary}
              {sourcesNote && <span className="mt-0.5 block text-[10px] text-[var(--muted)]">{sourcesNote}</span>}
            </div>
          )}
          <textarea
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Clique em 'Gerar Prompt com IA' para analisar as transcrições do curso, ou escreva livremente sua ideia..."
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-xs text-[var(--ink)]"
          />
        </div>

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
            disabled={busy || drafting}
            onClick={() => void generatePreview()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)] bg-[var(--accent-soft)] px-4 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
            {busy ? 'Gerando imagem...' : previewUrl ? 'Gerar outra variação' : 'Gerar Prévia'}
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
  const [provider, setProvider] = useState('openrouter');
  const [imageModel, setImageModel] = useState('google/gemini-2.5-flash-image');
  const [llmModel, setLlmModel] = useState('deepseek/deepseek-chat');
  const [useLlmPrompt, setUseLlmPrompt] = useState(true);
  const [hasOrKey, setHasOrKey] = useState(false);
  const [styleId, setStyleId] = useState('auto');
  const [customStyle, setCustomStyle] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [includeModules, setIncludeModules] = useState(true);
  const [plan, setPlan] = useState<CoverPlanItem[]>([]);
  const [results, setResults] = useState<
    Record<string, { status: string; url?: string; error?: string; summary?: string }>
  >({});
  const [running, setRunning] = useState(false);
  const stopRef = useRef(false);

  // OpenRouter live catalog
  const [orImageModels, setOrImageModels] = useState<OpenRouterImageModel[]>([]);
  const [orLlmModels, setOrLlmModels] = useState<OpenRouterLlmModel[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [imgSearch, setImgSearch] = useState('');
  const [llmSearch, setLlmSearch] = useState('');
  const [onlyFreeLlm, setOnlyFreeLlm] = useState(false);

  const loadCatalog = useCallback(async (refresh = false) => {
    setLoadingCatalog(true);
    try {
      const res = await apiFetch<{
        image_models?: OpenRouterImageModel[];
        llm_models?: OpenRouterLlmModel[];
      }>(`/api/admin/covers/openrouter/models?kind=all${refresh ? '&refresh=1' : ''}`);
      if (res.image_models) setOrImageModels(res.image_models);
      if (res.llm_models) setOrLlmModels(res.llm_models);
    } catch {
      // Optional
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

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
      setImageModel(res.image_settings.image_model);
      setStyleId(res.image_settings.image_style || 'auto');
      setLlmModel(res.image_settings.image_llm_model || 'deepseek/deepseek-chat');
      setHasOrKey(Boolean(res.image_settings.openrouter_api_key_set));
      setUseLlmPrompt(res.image_settings.image_use_llm_prompt !== false);
      if (res.image_settings.image_provider === 'openrouter' || res.image_settings.openrouter_api_key_set) {
        void loadCatalog(false);
      }
    });
  }, [open, loadCatalog]);

  useEffect(() => {
    if (!open || !targetId) return;
    void loadPlan();
  }, [open, scope, targetId, onlyMissing, includeModules]);

  const filteredImgModels = useMemo(() => {
    const q = imgSearch.trim().toLowerCase();
    if (!q) return orImageModels;
    return orImageModels.filter(
      (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q),
    );
  }, [orImageModels, imgSearch]);

  const filteredLlmModels = useMemo(() => {
    const q = llmSearch.trim().toLowerCase();
    return orLlmModels.filter((m) => {
      if (onlyFreeLlm && !m.is_free) return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
    });
  }, [orLlmModels, llmSearch, onlyFreeLlm]);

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
        const res = await apiFetch<{ cover_url: string; summary?: string }>(
          '/api/admin/covers/generate-target',
          {
            method: 'POST',
            body: JSON.stringify({
              kind: item.kind,
              target_id: item.target_id,
              field: item.field,
              provider,
              model: provider === 'openrouter' ? imageModel : undefined,
              style_id: styleId,
              custom_style: customStyle.trim(),
              llm_model: llmModel,
              use_llm_prompt: useLlmPrompt && hasOrKey,
            }),
          },
        );
        okCount++;
        setResults((prev) => ({
          ...prev,
          [k]: { status: 'ok', url: `${res.cover_url}?t=${Date.now()}`, summary: res.summary },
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
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--line)] px-6 py-4">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-bold text-[var(--ink)]">
              <Layers className="h-5 w-5 text-[var(--accent)]" />
              Gerar Capas em Massa com IA
            </h3>
            <p className="text-xs text-[var(--muted)]">
              Escopo: <strong>{targetTitle}</strong> • Cada curso ganha resumo + prompt próprios a partir das suas aulas/transcrições.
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
              <span className="text-xs font-semibold uppercase text-[var(--muted)]">
                Provedor de Imagem
              </span>
              <select
                disabled={running}
                value={provider}
                onChange={(e) => {
                  const next = e.target.value;
                  setProvider(next);
                  if (next === 'openrouter' && orImageModels.length === 0) void loadCatalog(false);
                }}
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
              <span className="text-xs font-semibold uppercase text-[var(--muted)]">
                Direção Criativa (Opcional)
              </span>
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

          {provider === 'openrouter' && (
            <div className="space-y-3 rounded-xl border border-[var(--accent)]/30 bg-[var(--bg)]/60 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--ink)]">
                  Catálogo OpenRouter ({orImageModels.length} imagem • {orLlmModels.length} LLM)
                </span>
                <button
                  type="button"
                  disabled={loadingCatalog || running}
                  onClick={() => void loadCatalog(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingCatalog ? 'animate-spin' : ''}`} />
                  {loadingCatalog ? 'Atualizando...' : 'Atualizar catálogo'}
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                    Modelo de Imagem
                  </span>
                  <input
                    type="search"
                    disabled={running}
                    value={imgSearch}
                    onChange={(e) => setImgSearch(e.target.value)}
                    placeholder="Buscar flux, banana, seedream..."
                    className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[11px] text-[var(--ink)]"
                  />
                  <select
                    disabled={running}
                    value={imageModel}
                    onChange={(e) => setImageModel(e.target.value)}
                    className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                  >
                    {!filteredImgModels.some((m) => m.id === imageModel) && (
                      <option value={imageModel}>{imageModel}</option>
                    )}
                    {filteredImgModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.id})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                      LLM p/ Resumo &amp; Prompt
                    </span>
                    <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] text-[var(--muted)]">
                      <input
                        type="checkbox"
                        disabled={running}
                        checked={onlyFreeLlm}
                        onChange={(e) => setOnlyFreeLlm(e.target.checked)}
                        className="h-3 w-3 accent-[var(--accent)]"
                      />
                      Só grátis
                    </label>
                  </div>
                  <input
                    type="search"
                    disabled={running}
                    value={llmSearch}
                    onChange={(e) => setLlmSearch(e.target.value)}
                    placeholder="Buscar deepseek, gemini, llama..."
                    className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[11px] text-[var(--ink)]"
                  />
                  <select
                    disabled={running}
                    value={llmModel}
                    onChange={(e) => setLlmModel(e.target.value)}
                    className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                  >
                    {!filteredLlmModels.some((m) => m.id === llmModel) && (
                      <option value={llmModel}>{llmModel}</option>
                    )}
                    {filteredLlmModels.slice(0, 120).map((m) => (
                      <option key={m.id} value={m.id}>
                        {formatLlmOption(m)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          )}

          <input
            type="text"
            disabled={running}
            value={customStyle}
            onChange={(e) => setCustomStyle(e.target.value)}
            placeholder="Instrução visual livre opcional (ex.: deixar cada curso com seu próprio estilo temático)..."
            className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-xs text-[var(--ink)]"
          />

          <div className="flex flex-wrap gap-4 text-xs text-[var(--ink)]">
            {hasOrKey && (
              <label className="flex items-center gap-2 font-semibold text-[var(--accent)]">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={useLlmPrompt}
                  onChange={(e) => setUseLlmPrompt(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
                Criar prompt por curso via LLM (lendo transcrições)
              </label>
            )}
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
              <div className="max-h-64 divide-y divide-[var(--line)] overflow-y-auto">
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
                            className="h-9 w-14 shrink-0 rounded object-cover"
                          />
                        )}
                        <div className="min-w-0">
                          <span className="block truncate font-semibold text-[var(--ink)]">
                            {item.label}
                          </span>
                          <span className="block text-[10px] text-[var(--muted)]">
                            {item.orientation === 'portrait' ? '607×1080 (Vertical)' : '1080×607 (Horizontal)'}
                          </span>
                          {st?.summary && (
                            <span className="mt-0.5 block line-clamp-2 text-[10px] text-emerald-500">
                              {st.summary}
                            </span>
                          )}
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
                              ? useLlmPrompt && hasOrKey
                                ? 'Resumindo e gerando...'
                                : 'Gerando...'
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
