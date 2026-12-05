import React, { useEffect, useState } from 'react';
import { Bot, Calendar, Check, Copy, Cpu, Palette, Plus, Settings, Trash2, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError, apiFetch } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import type { AccountStats } from '../../types';
import { THEME_PRESETS } from '../../utils/themes';

export function ProgressPage() {
  const [data, setData] = useState<{
    stats: AccountStats;
    completed: number;
    events: Array<{ lesson: number; title: string; activity: string; points: number }>;
  } | null>(null);

  useEffect(() => {
    void apiFetch('/api/student/progress').then((res) => setData(res as any));
  }, []);

  if (!data) return null;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
            <Trophy className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-[var(--ink)]">
              Nível {data.stats.level} · {data.stats.xp} XP
            </h1>
            <p className="text-xs text-[var(--muted)]">
              {data.completed} aulas concluídas • {data.stats.streak} dias de sequência
            </p>
          </div>
        </div>
        <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
          <div
            className="h-full bg-[var(--accent)]"
            style={{ width: `${(data.stats.level_progress / 50) * 100}%` }}
          />
        </div>
      </div>

      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6">
        <h2 className="mb-3 text-base font-bold text-[var(--ink)]">Histórico de XP</h2>
        <div className="divide-y divide-[var(--line)] text-sm">
          {data.events.map((ev, i) => (
            <div key={i} className="flex items-center justify-between py-2.5">
              <Link to={`/aula/${ev.lesson}`} className="font-medium text-[var(--accent)] hover:underline">
                {ev.title} <span className="text-xs text-[var(--muted)]">({ev.activity})</span>
              </Link>
              <span className="font-bold text-[var(--success)]">+{ev.points} XP</span>
            </div>
          ))}
          {data.events.length === 0 && (
            <p className="py-4 text-xs text-[var(--muted)]">Conclua aulas ou tarefas para ganhar XP.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export function AgendaPage() {
  const { notify } = useAuth();
  const [events, setEvents] = useState<Array<{ id: number; date: string; title: string }>>([]);
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [title, setTitle] = useState('');

  const load = () => apiFetch<{ events: typeof events }>('/api/student/agenda').then((r) => setEvents(r.events));

  useEffect(() => {
    void load();
  }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/student/agenda', {
        method: 'POST',
        body: JSON.stringify({ date, title }),
      });
      setTitle('');
      notify('Lembrete adicionado!', 'success');
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao salvar lembrete.', 'error');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6">
      <h1 className="flex items-center gap-2 text-2xl font-bold text-[var(--ink)]">
        <Calendar className="h-6 w-6 text-[var(--accent)]" />
        Agenda de Estudos
      </h1>

      <form
        onSubmit={handleAdd}
        className="grid gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 sm:grid-cols-[auto_1fr_auto]"
      >
        <input
          type="date"
          required
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--ink)]"
        />
        <input
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Lembrete de prática ou revisão..."
          className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-sm text-[var(--ink)]"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white"
        >
          <Plus className="h-4 w-4" /> Adicionar
        </button>
      </form>

      <div className="divide-y divide-[var(--line)] rounded-2xl border border-[var(--line)] bg-[var(--surface)] px-5">
        {events.map((ev) => (
          <div key={ev.id} className="flex items-center justify-between gap-3 py-3 text-sm">
            <div>
              <span className="mr-3 font-mono text-xs font-bold text-[var(--accent)]">
                {ev.date}
              </span>
              <span className="text-[var(--ink)]">{ev.title}</span>
            </div>
            <button
              type="button"
              onClick={async () => {
                await apiFetch(`/api/student/agenda/${ev.id}`, { method: 'DELETE' });
                await load();
              }}
              className="rounded p-1 text-[var(--muted)] hover:text-[var(--danger)]"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        {events.length === 0 && (
          <p className="py-8 text-center text-xs text-[var(--muted)]">Nenhum lembrete agendado.</p>
        )}
      </div>
    </div>
  );
}

export function ProfilePage() {
  const { notify } = useAuth();
  const [courses, setCourses] = useState<Array<{ id: number; title: string }>>([]);
  const [connections, setConnections] = useState<
    Array<{ id: number; name: string; today: number; last_used: string | null; revoked: boolean }>
  >([]);
  const [config, setConfig] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [mcpMeta, setMcpMeta] = useState<{
    python: string;
    script: string;
    data: string;
    port: string;
  } | null>(null);
  const [clientTab, setClientTab] = useState<'claude' | 'codex' | 'json'>('claude');
  const [name, setName] = useState('');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [copied, setCopied] = useState(false);

  const load = () =>
    apiFetch<{
      courses: typeof courses;
      connections: typeof connections;
      mcp_meta?: typeof mcpMeta;
    }>('/api/student/profile').then((res) => {
      setCourses(res.courses);
      setConnections(res.connections);
      if (res.mcp_meta) setMcpMeta(res.mcp_meta);
    });

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{
        config: string | null;
        token: string | null;
        mcp_meta?: typeof mcpMeta;
      }>('/api/student/profile', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), course_ids: selectedIds }),
      });
      setConfig(res.config);
      setToken(res.token);
      if (res.mcp_meta) setMcpMeta(res.mcp_meta);
      setName('');
      setSelectedIds([]);
      notify('Conexão MCP gerada!', 'success');
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar conexão.', 'error');
    }
  };

  const activeSnippet = (() => {
    if (!config || !token || !mcpMeta) return config || '';
    if (clientTab === 'claude') {
      return `claude mcp add atelie --scope user -e ATELIER_MCP_TOKEN="${token}" -e ATELIER_DATA="${mcpMeta.data}" -e ATELIER_PORT="${mcpMeta.port}" -- "${mcpMeta.python}" "${mcpMeta.script}"`;
    }
    if (clientTab === 'codex') {
      const esc = (s: string) => s.replace(/\\/g, '\\\\');
      return `# Cole em ~/.codex/config.toml\n[mcp_servers.atelie]\ncommand = "${esc(mcpMeta.python)}"\nargs = ["${esc(mcpMeta.script)}"]\n\n[mcp_servers.atelie.env]\nATELIER_MCP_TOKEN = "${token}"\nATELIER_DATA = "${esc(mcpMeta.data)}"\nATELIER_PORT = "${mcpMeta.port}"`;
    }
    return config;
  })();

  const allSelected = courses.length > 0 && selectedIds.length === courses.length;

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-[var(--ink)]">
          <Cpu className="h-6 w-6 text-[var(--accent)]" />
          Conexões de IA (MCP Local)
        </h1>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Conecte o <strong>Claude Code</strong>, <strong>OpenAI Codex CLI</strong>,{' '}
          <strong>Cursor</strong> ou qualquer agente MCP local às transcrições, prompts e arquivos
          das suas aulas.
        </p>
      </div>

      {config && (
        <div className="space-y-3 rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[var(--ink)]">
              Configuração MCP (credencial exibida uma única vez)
            </h2>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(activeSnippet);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-white"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copiado!' : 'Copiar'}
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'claude' as const, label: 'Claude Code (CLI)' },
              { id: 'codex' as const, label: 'Codex CLI (config.toml)' },
              { id: 'json' as const, label: 'Cursor / Antigravity (JSON)' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setClientTab(t.id)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${
                  clientTab === t.id
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <pre className="overflow-auto rounded-xl bg-[var(--surface)] p-3.5 font-mono text-xs text-[var(--ink)]">
            {activeSnippet}
          </pre>
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[var(--ink)]">Nova Conexão MCP</h2>
          {courses.length > 0 && (
            <button
              type="button"
              onClick={() =>
                setSelectedIds(allSelected ? [] : courses.map((c) => c.id))
              }
              className="text-xs font-semibold text-[var(--accent)] hover:underline"
            >
              {allSelected ? 'Desmarcar todos' : 'Selecionar todos os cursos'}
            </button>
          )}
        </div>
        <input
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nome do agente ou IDE (ex: Claude Code PC, Codex Local)"
          className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)]"
        />
        <div className="flex flex-wrap gap-2">
          {courses.map((c) => {
            const active = selectedIds.includes(c.id);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() =>
                  setSelectedIds((prev) =>
                    active ? prev.filter((id) => id !== c.id) : [...prev, c.id],
                  )
                }
                className={`rounded-xl border px-3 py-1.5 text-xs font-medium ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--line)] bg-[var(--bg)] text-[var(--muted)]'
                }`}
              >
                {active ? '✓ ' : '+ '}
                {c.title}
              </button>
            );
          })}
        </div>
        <button
          type="submit"
          disabled={!selectedIds.length}
          className="rounded-xl bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
        >
          Gerar credencial MCP
        </button>
      </form>

      <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <h2 className="mb-2 text-sm font-bold text-[var(--ink)]">
          Ferramentas disponíveis para o seu Agente IA
        </h2>
        <div className="grid gap-2 text-xs text-[var(--muted)] sm:grid-cols-2">
          <div>
            <code className="font-semibold text-[var(--accent)]">listar_cursos</code> — Formações, trilhas e cursos
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">listar_aulas</code> — Módulos e aulas com status
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">buscar_conteudo</code> — Busca em transcrições e prompts
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">ler_aula</code> — Transcrição, prompts, tarefas e links
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">ler_recurso</code> — Lê arquivos anexos (.md, código, .txt)
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">preparar_projeto</code> — Pacote do Copiloto IA do módulo
          </div>
        </div>
      </div>

      <div className="space-y-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
        <h2 className="mb-2 text-base font-bold text-[var(--ink)]">Conexões Autorizadas</h2>
        {connections.map((conn) => (
          <div
            key={conn.id}
            className="flex items-center justify-between gap-3 rounded-xl bg-[var(--bg)] px-4 py-2.5 text-xs"
          >
            <span>
              <strong>{conn.name}</strong> · {conn.today} leituras hoje ·{' '}
              {conn.last_used || 'sem uso'}
            </span>
            {conn.revoked ? (
              <span className="font-semibold text-[var(--danger)]">Revogada</span>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  await apiFetch('/api/student/profile', {
                    method: 'POST',
                    body: JSON.stringify({ action: 'revoke', id: conn.id }),
                  });
                  await load();
                }}
                className="rounded-lg border border-red-500/30 px-2.5 py-1 font-semibold text-[var(--danger)]"
              >
                Revogar
              </button>
            )}
          </div>
        ))}
        {connections.length === 0 && (
          <p className="text-xs text-[var(--muted)]">Nenhuma conexão criada.</p>
        )}
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { user, theme, setTheme, notify } = useAuth();
  const [defaultSpeed, setDefaultSpeed] = useState(
    () => localStorage.getItem('atelie-default-speed') || '1',
  );
  const [autoplay, setAutoplay] = useState(
    () => localStorage.getItem('atelie-autoplay') === '1',
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-[var(--ink)]">
          <Palette className="h-6 w-6 text-[var(--accent)]" />
          Configurações &amp; Aparência Dark
        </h1>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Escolha o tema escuro ideal para seus estudos e configure o comportamento padrão do player.
        </p>
      </div>

      <section className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6">
        <h2 className="text-base font-bold text-[var(--ink)]">Paletas de Tema</h2>
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {THEME_PRESETS.map((preset) => {
            const active = theme === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setTheme(preset.id);
                  notify(`Tema "${preset.name}" aplicado!`, 'success');
                }}
                className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]/40'
                    : 'border-[var(--line)] bg-[var(--bg)] hover:border-[var(--accent)]/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    {preset.swatches.map((hex, i) => (
                      <span
                        key={i}
                        className="h-5 w-5 rounded-full border border-white/15 shadow-xs"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                  {active && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)] px-2 py-0.5 text-[10px] font-bold text-white">
                      <Check className="h-3 w-3" /> Ativo
                    </span>
                  )}
                </div>

                <div className="mt-3">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-[var(--ink)]">{preset.name}</span>
                    <span className="rounded bg-[var(--surface-muted)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--muted)]">
                      {preset.isDark ? 'DARK' : 'LIGHT'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--muted)]">{preset.description}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-6">
        <h2 className="text-base font-bold text-[var(--ink)]">Preferências do Player</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold uppercase text-[var(--muted)]">
              Velocidade padrão de vídeo
            </span>
            <select
              value={defaultSpeed}
              onChange={(e) => {
                setDefaultSpeed(e.target.value);
                localStorage.setItem('atelie-default-speed', e.target.value);
                notify(`Velocidade padrão ${e.target.value}× salva.`, 'success');
              }}
              className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2 text-sm text-[var(--ink)]"
            >
              {['0.5', '0.75', '1', '1.25', '1.5', '1.75', '2'].map((r) => (
                <option key={r} value={r}>
                  {r}× {r === '1' ? '(Normal)' : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="flex cursor-pointer items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--bg)] px-4 py-3">
            <div>
              <span className="block text-sm font-semibold text-[var(--ink)]">
                Reprodução automática
              </span>
              <span className="text-xs text-[var(--muted)]">
                Concluir e avançar ao terminar o vídeo
              </span>
            </div>
            <input
              type="checkbox"
              checked={autoplay}
              onChange={(e) => {
                setAutoplay(e.target.checked);
                localStorage.setItem('atelie-autoplay', e.target.checked ? '1' : '0');
                notify(
                  e.target.checked
                    ? 'Reprodução automática ativada.'
                    : 'Reprodução automática desativada.',
                  'success',
                );
              }}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2">
        <Link
          to="/perfil"
          className="flex items-center justify-between rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 transition hover:border-[var(--accent)]"
        >
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
              <Cpu className="h-4 w-4 text-[var(--accent)]" />
              Conexões MCP Locais
            </h3>
            <p className="mt-1 text-xs text-[var(--muted)]">
              Integre Claude Code, Codex CLI e Cursor às aulas.
            </p>
          </div>
          <span className="text-xs font-semibold text-[var(--accent)]">Abrir →</span>
        </Link>

        {user?.role === 'root' && (
          <Link
            to="/admin?secao=contas"
            className="flex items-center justify-between rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5 transition hover:border-[var(--accent)]"
          >
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                <Settings className="h-4 w-4 text-[var(--accent)]" />
                Gerenciar Conta Admin &amp; Alunos
              </h3>
              <p className="mt-1 text-xs text-[var(--muted)]">
                Alterar usuário/senha Root e matrículas.
              </p>
            </div>
            <span className="text-xs font-semibold text-[var(--accent)]">Abrir →</span>
          </Link>
        )}
      </section>
    </div>
  );
}

export function AssistantPage() {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sources, setSources] = useState<
    Array<{ lesson: number; title: string; text: string; seconds: number | null }>
  >([]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim()) return;
    setLoading(true);
    setAnswer(null);
    setError(null);
    try {
      const res = await apiFetch<{
        answer?: string;
        error?: string;
        sources: typeof sources;
      }>('/api/student/assistant', {
        method: 'POST',
        body: JSON.stringify({ question }),
      });
      setAnswer(res.answer || null);
      setError(res.error || null);
      setSources(res.sources || []);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-[var(--ink)]">
          <Bot className="h-6 w-6 text-[var(--accent)]" />
          Assistente IA da Biblioteca (Ollama Local)
        </h1>
        <p className="mt-1 text-sm text-[var(--muted)]">
          Pergunte sobre qualquer transcrição, prompt ou material dos seus cursos.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="space-y-3 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5"
      >
        <textarea
          rows={3}
          required
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ex: Como configuro um agente com ferramentas nesta formação?"
          className="w-full rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-sm text-[var(--ink)]"
        />
        <button
          type="submit"
          disabled={loading}
          className="rounded-xl bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-white disabled:opacity-50"
        >
          {loading ? 'Consultando Ollama...' : 'Perguntar'}
        </button>
      </form>

      {error && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-[var(--ink)]">
          {error}
        </div>
      )}

      {answer && (
        <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
          <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-[var(--accent)]">
            Resposta
          </h2>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--ink)]">{answer}</p>
        </div>
      )}

      {sources.length > 0 && (
        <div className="space-y-2 rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-5">
          <h2 className="text-sm font-bold text-[var(--ink)]">Fontes encontradas nas aulas</h2>
          {sources.map((src, idx) => (
            <Link
              key={idx}
              to={`/aula/${src.lesson}${src.seconds !== null ? `?t=${src.seconds}` : ''}`}
              className="block rounded-xl border border-[var(--line)] bg-[var(--bg)] p-3 text-xs hover:border-[var(--accent)]"
            >
              <span className="font-bold text-[var(--accent)]">{src.title}</span>
              <p className="mt-1 line-clamp-2 text-[var(--muted)]">{src.text}</p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
