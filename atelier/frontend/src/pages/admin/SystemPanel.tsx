import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Cpu, RefreshCw, Search, Sparkles, Subtitles, Wand2 } from 'lucide-react';
import { ApiError, apiFetch } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type {
  ImageProviderInfo,
  ImageSettings,
  ImageStylePreset,
  OpenRouterImageModel,
  OpenRouterKeyInfo,
  OpenRouterLlmModel,
  SystemStatus,
  TranscriptCopyFormat,
} from '../../types';

export function SystemPanel({ onJumpCourse }: { onJumpCourse: (courseId: number) => void }) {
  const { preferences, refreshSession, notify } = useAuth();
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [copyFormat, setCopyFormat] = useState<TranscriptCopyFormat>(
    preferences.transcript_copy_format,
  );
  const [autoCaptions, setAutoCaptions] = useState(preferences.auto_captions);
  const [showStudentTranscript, setShowStudentTranscript] = useState(
    Boolean(preferences.show_student_transcript),
  );
  const [savingPrefs, setSavingPrefs] = useState(false);

  // Image Generator API state
  const [providers, setProviders] = useState<ImageProviderInfo[]>([]);
  const [styles, setStyles] = useState<ImageStylePreset[]>([]);
  const [imgSettings, setImgSettings] = useState<ImageSettings>({
    image_provider: 'openrouter',
    image_model: 'google/gemini-2.5-flash-image',
    image_base_url: 'https://openrouter.ai/api/v1',
    image_style: 'auto',
    image_api_key_set: false,
    image_api_key_hint: '',
    openrouter_api_key_set: false,
    openrouter_api_key_hint: '',
    image_llm_model: 'deepseek/deepseek-chat',
    image_use_llm_prompt: true,
  });
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [testingCover, setTestingCover] = useState(false);
  const [testPreviewUrl, setTestPreviewUrl] = useState<string | null>(null);
  const [orImageModels, setOrImageModels] = useState<OpenRouterImageModel[]>([]);
  const [orLlmModels, setOrLlmModels] = useState<OpenRouterLlmModel[]>([]);
  const [loadingOrCatalog, setLoadingOrCatalog] = useState(false);
  const [orKeyInfo, setOrKeyInfo] = useState<OpenRouterKeyInfo | null>(null);
  const [orImgSearch, setOrImgSearch] = useState('');
  const [orLlmSearch, setOrLlmSearch] = useState('');
  const [orOnlyFreeLlm, setOrOnlyFreeLlm] = useState(false);

  const loadOpenRouterCatalog = useCallback(async (refresh = false) => {
    setLoadingOrCatalog(true);
    try {
      const res = await apiFetch<{
        image_models?: OpenRouterImageModel[];
        llm_models?: OpenRouterLlmModel[];
      }>(`/api/admin/covers/openrouter/models?kind=all${refresh ? '&refresh=1' : ''}`);
      if (res.image_models) setOrImageModels(res.image_models);
      if (res.llm_models) setOrLlmModels(res.llm_models);
    } catch (err) {
      if (refresh) {
        notify(err instanceof ApiError ? err.message : 'Erro ao consultar catálogo OpenRouter.', 'error');
      }
    } finally {
      setLoadingOrCatalog(false);
    }
  }, [notify]);

  const checkOpenRouterCredits = useCallback(async (explicitKey?: string) => {
    try {
      const qs = explicitKey ? `?api_key=${encodeURIComponent(explicitKey)}` : '';
      const info = await apiFetch<OpenRouterKeyInfo>(`/api/admin/covers/openrouter/key-info${qs}`);
      setOrKeyInfo(info);
    } catch {
      setOrKeyInfo(null);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [data, settingsData] = await Promise.all([
        apiFetch<SystemStatus>('/api/admin/system-status'),
        apiFetch<{
          image_settings: ImageSettings;
          image_providers: ImageProviderInfo[];
          image_styles: ImageStylePreset[];
        }>('/api/admin/settings'),
      ]);
      setStatus(data);
      if (data.preferences) {
        setCopyFormat(data.preferences.transcript_copy_format);
        setAutoCaptions(data.preferences.auto_captions);
        setShowStudentTranscript(Boolean(data.preferences.show_student_transcript));
      }
      setImgSettings(settingsData.image_settings);
      setProviders(settingsData.image_providers);
      setStyles(settingsData.image_styles);
      if (
        settingsData.image_settings.image_provider === 'openrouter' ||
        settingsData.image_settings.openrouter_api_key_set
      ) {
        void loadOpenRouterCatalog(false);
        if (settingsData.image_settings.openrouter_api_key_set) {
          void checkOpenRouterCredits();
        }
      }
    } finally {
      setLoading(false);
    }
  }, [loadOpenRouterCatalog, checkOpenRouterCredits]);

  const saveImageSettings = async (clearKey = false) => {
    setSavingPrefs(true);
    try {
      const payload: Record<string, unknown> = {
        image_provider: imgSettings.image_provider,
        image_model: imgSettings.image_model,
        image_base_url: imgSettings.image_base_url,
        image_style: imgSettings.image_style,
        image_llm_model: imgSettings.image_llm_model || 'deepseek/deepseek-chat',
        image_use_llm_prompt: imgSettings.image_use_llm_prompt !== false,
      };
      if (clearKey) {
        payload.clear_image_api_key = true;
        if (imgSettings.image_provider === 'openrouter') payload.clear_openrouter_api_key = true;
      } else if (apiKeyDraft.trim()) {
        payload.image_api_key = apiKeyDraft.trim();
        if (imgSettings.image_provider === 'openrouter' || apiKeyDraft.trim().startsWith('sk-or-')) {
          payload.openrouter_api_key = apiKeyDraft.trim();
        }
      }

      const res = await apiFetch<{ image_settings: ImageSettings }>('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setImgSettings(res.image_settings);
      setApiKeyDraft('');
      if (res.image_settings.openrouter_api_key_set) {
        void checkOpenRouterCredits();
      } else if (clearKey) {
        setOrKeyInfo(null);
      }
      notify('Configuração de geração de capas salva!', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao salvar API de capas.', 'error');
    } finally {
      setSavingPrefs(false);
    }
  };

  const filteredOrImgModels = useMemo(() => {
    const q = orImgSearch.trim().toLowerCase();
    if (!q) return orImageModels;
    return orImageModels.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
  }, [orImageModels, orImgSearch]);

  const filteredOrLlmModels = useMemo(() => {
    const q = orLlmSearch.trim().toLowerCase();
    return orLlmModels.filter((m) => {
      if (orOnlyFreeLlm && !m.is_free) return false;
      if (!q) return true;
      return m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q);
    });
  }, [orLlmModels, orLlmSearch, orOnlyFreeLlm]);

  const testCoverGen = async () => {
    setTestingCover(true);
    setTestPreviewUrl(null);
    try {
      const res = await apiFetch<{ data_url: string }>('/api/admin/covers/preview', {
        method: 'POST',
        body: JSON.stringify({
          title: 'Agentes Autônomos & MCP',
          description: 'Teste de geração de capa no Ateliê',
          kind: 'course',
          orientation: 'landscape',
          provider: imgSettings.image_provider,
          style_id: imgSettings.image_style,
          model: imgSettings.image_model,
          base_url: imgSettings.image_base_url,
          api_key: apiKeyDraft.trim() || undefined,
        }),
      });
      setTestPreviewUrl(res.data_url);
      notify('Imagem de teste gerada com sucesso!', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Falha no teste da API de imagem.', 'error');
    } finally {
      setTestingCover(false);
    }
  };

  const savePrefs = async (
    nextFormat: TranscriptCopyFormat,
    nextAutoCaptions: boolean,
    nextShowTranscript: boolean = showStudentTranscript,
  ) => {
    setCopyFormat(nextFormat);
    setAutoCaptions(nextAutoCaptions);
    setShowStudentTranscript(nextShowTranscript);
    setSavingPrefs(true);
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          transcript_copy_format: nextFormat,
          auto_captions: nextAutoCaptions,
          show_student_transcript: nextShowTranscript,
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
            onChange={(e) => void savePrefs(copyFormat, e.target.checked, showStudentTranscript)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Ativar legendas (CC) automaticamente no Player quando a aula possuir SRT ou VTT
        </label>

        <label className="flex items-center gap-2.5 text-xs font-medium text-[var(--ink)]">
          <input
            type="checkbox"
            checked={showStudentTranscript}
            onChange={(e) => void savePrefs(copyFormat, autoCaptions, e.target.checked)}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Exibir bloco de Transcrição e botão &ldquo;Baixar TXT/SRT/VTT&rdquo; abaixo do vídeo para todos os alunos
        </label>
      </div>

      {/* AI Cover Generator Config Panel */}
      <div className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <Sparkles className="h-4 w-4 text-[var(--accent)]" />
              Gerador de Capas com IA (Grátis, Offline ou API Própria)
            </h3>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Escolha entre motores gratuitos, offline (Pillow / WebUI local) ou sua chave de API paga/free-tier para gerar capas individuais ou em cadeia.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={testingCover}
              onClick={() => void testCoverGen()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] disabled:opacity-50"
            >
              <Wand2 className="h-3.5 w-3.5 text-[var(--accent)]" />
              {testingCover ? 'Gerando teste...' : 'Testar geração'}
            </button>
            <button
              type="button"
              disabled={savingPrefs}
              onClick={() => void saveImageSettings(false)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              Salvar API de Capas
            </button>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {providers.map((p) => {
            const active = imgSettings.image_provider === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  setImgSettings((prev) => ({
                    ...prev,
                    image_provider: p.id,
                    image_model: p.default_model,
                    image_base_url: p.default_base_url,
                  }))
                }
                className={`rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--line)] bg-[var(--bg)] hover:border-[var(--accent)]/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--ink)]">{p.label}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                      p.tier === 'offline'
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                        : p.tier === 'free'
                          ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                          : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    }`}
                  >
                    {p.tier === 'offline' ? 'Offline' : p.tier === 'free' ? 'Grátis' : 'BYOK'}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-[var(--muted)]">{p.note}</p>
              </button>
            );
          })}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Modelo de Imagem
            </span>
            <input
              type="text"
              value={imgSettings.image_model}
              onChange={(e) => setImgSettings((s) => ({ ...s, image_model: e.target.value }))}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Direção Criativa Padrão
            </span>
            <select
              value={imgSettings.image_style}
              onChange={(e) => setImgSettings((s) => ({ ...s, image_style: e.target.value }))}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
            >
              {styles.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Chave API / Token{' '}
              {(imgSettings.image_provider === 'openrouter'
                ? imgSettings.openrouter_api_key_set
                : imgSettings.image_api_key_set) &&
                `(${imgSettings.image_provider === 'openrouter' ? imgSettings.openrouter_api_key_hint : imgSettings.image_api_key_hint})`}
            </span>
            <div className="flex gap-1.5">
              <input
                type="password"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={
                  (imgSettings.image_provider === 'openrouter'
                    ? imgSettings.openrouter_api_key_set
                    : imgSettings.image_api_key_set)
                    ? 'Chave salva — digite apenas para trocar'
                    : 'Cole sua OpenRouter Key (sk-or-...) ou API Key'
                }
                className="min-w-0 flex-1 rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
              />
              {(imgSettings.image_provider === 'openrouter'
                ? imgSettings.openrouter_api_key_set
                : imgSettings.image_api_key_set) && (
                <button
                  type="button"
                  onClick={() => void saveImageSettings(true)}
                  className="rounded-xl border border-red-500/30 px-2.5 text-[11px] font-semibold text-[var(--danger)]"
                >
                  Limpar
                </button>
              )}
            </div>
          </label>
        </div>

        {(imgSettings.image_provider === 'openrouter' || imgSettings.openrouter_api_key_set) && (
          <div className="space-y-3 rounded-xl border border-[var(--accent)]/30 bg-[var(--bg)]/60 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-bold text-[var(--ink)]">
                  Catálogo OpenRouter ({orImageModels.length} modelos de imagem • {orLlmModels.length} LLMs)
                </span>
                {orKeyInfo && (
                  <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-500">
                    {orKeyInfo.limit_remaining !== null && orKeyInfo.limit_remaining !== undefined
                      ? `Crédito restante: $${Number(orKeyInfo.limit_remaining).toFixed(2)}`
                      : `Uso: $${Number(orKeyInfo.usage || 0).toFixed(2)}`}
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={loadingOrCatalog}
                  onClick={() => void loadOpenRouterCatalog(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                >
                  <RefreshCw className={`h-3 w-3 ${loadingOrCatalog ? 'animate-spin' : ''}`} />
                  {loadingOrCatalog ? 'Atualizando...' : 'Atualizar catálogo'}
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                  Modelo de Imagem (OpenRouter)
                </span>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3 w-3 -translate-y-1/2 text-[var(--muted)]" />
                  <input
                    type="search"
                    value={orImgSearch}
                    onChange={(e) => setOrImgSearch(e.target.value)}
                    placeholder="Buscar flux, banana, seedream, gpt-image..."
                    className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] py-1 pr-2 pl-7 text-[11px] text-[var(--ink)]"
                  />
                </div>
                <select
                  value={imgSettings.image_model}
                  onChange={(e) => setImgSettings((s) => ({ ...s, image_model: e.target.value }))}
                  className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                >
                  {!filteredOrImgModels.some((m) => m.id === imgSettings.image_model) && (
                    <option value={imgSettings.image_model}>{imgSettings.image_model}</option>
                  )}
                  {filteredOrImgModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.id})
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase text-[var(--muted)]">
                    LLM p/ Ler Transcrições &amp; Criar Prompts
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-1 text-[10px] text-[var(--muted)]">
                    <input
                      type="checkbox"
                      checked={orOnlyFreeLlm}
                      onChange={(e) => setOrOnlyFreeLlm(e.target.checked)}
                      className="h-3 w-3 accent-[var(--accent)]"
                    />
                    Só grátis
                  </label>
                </div>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3 w-3 -translate-y-1/2 text-[var(--muted)]" />
                  <input
                    type="search"
                    value={orLlmSearch}
                    onChange={(e) => setOrLlmSearch(e.target.value)}
                    placeholder="Buscar deepseek, gemini, llama, qwen..."
                    className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] py-1 pr-2 pl-7 text-[11px] text-[var(--ink)]"
                  />
                </div>
                <select
                  value={imgSettings.image_llm_model || 'deepseek/deepseek-chat'}
                  onChange={(e) => setImgSettings((s) => ({ ...s, image_llm_model: e.target.value }))}
                  className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
                >
                  {!filteredOrLlmModels.some(
                    (m) => m.id === (imgSettings.image_llm_model || 'deepseek/deepseek-chat'),
                  ) && (
                    <option value={imgSettings.image_llm_model || 'deepseek/deepseek-chat'}>
                      {imgSettings.image_llm_model || 'deepseek/deepseek-chat'}
                    </option>
                  )}
                  {filteredOrLlmModels.slice(0, 120).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.is_free ? '[GRÁTIS] ' : ''}
                      {m.name}
                      {!m.is_free && m.prompt_per_1m !== null ? ` · $${m.prompt_per_1m}/1M` : ''} ({m.id})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-[var(--ink)]">
              <input
                type="checkbox"
                checked={imgSettings.image_use_llm_prompt !== false}
                onChange={(e) =>
                  setImgSettings((s) => ({ ...s, image_use_llm_prompt: e.target.checked }))
                }
                className="h-4 w-4 accent-[var(--accent)]"
              />
              Usar o LLM automaticamente para ler títulos/transcrições dos cursos e gerar prompts criativos em massa
            </label>
          </div>
        )}

        {imgSettings.image_provider === 'openai_compatible' && (
          <label className="block space-y-1">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Base URL (OpenRouter / Together / A1111 `/sdapi/v1/txt2img`)
            </span>
            <input
              type="text"
              value={imgSettings.image_base_url}
              onChange={(e) => setImgSettings((s) => ({ ...s, image_base_url: e.target.value }))}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--ink)]"
            />
          </label>
        )}

        {testPreviewUrl && (
          <div className="flex items-center gap-4 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3">
            <img
              src={testPreviewUrl}
              alt="Teste capa"
              className="aspect-video h-24 rounded-lg object-cover"
            />
            <span className="text-xs text-[var(--muted)]">
              Prévia gerada com <strong>{imgSettings.image_provider}</strong> ({imgSettings.image_model}). Se gostou, você já pode gerar nos Cursos, Trilhas, Formações e Sessões!
            </span>
          </div>
        )}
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
