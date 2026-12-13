import React, { useEffect, useState } from 'react';
import {
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  Palette,
  Plug,
  Plus,
  RefreshCw,
  Settings,
  Trash2,
  Trophy,
} from 'lucide-react';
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
    Array<{
      id: number;
      name: string;
      today: number;
      created?: string;
      last_used: string | null;
      revoked: boolean;
      all_courses?: boolean;
      course_count?: number;
    }>
  >([]);
  const [todayTotalReads, setTodayTotalReads] = useState(0);
  const [config, setConfig] = useState<string | null>(null);
  const [httpConfig, setHttpConfig] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [mcpMeta, setMcpMeta] = useState<{
    python: string;
    script: string;
    data: string;
    port: string;
    http_url?: string;
    tools_count?: number;
  } | null>(null);
  const [transportTab, setTransportTab] = useState<'http' | 'stdio'>('http');
  const [clientTab, setClientTab] = useState<'claude' | 'cursor' | 'codex'>('claude');
  const [scopeMode, setScopeMode] = useState<'all' | 'custom'>('all');
  const [customFormOpen, setCustomFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [testingMcp, setTestingMcp] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    tools?: string[];
  } | null>(null);

  const load = () =>
    apiFetch<{
      courses: typeof courses;
      connections: typeof connections;
      today_total_reads?: number;
      mcp_meta?: typeof mcpMeta;
    }>('/api/student/profile').then((res) => {
      setCourses(res.courses);
      setConnections(res.connections);
      if (typeof res.today_total_reads === 'number') setTodayTotalReads(res.today_total_reads);
      if (res.mcp_meta) setMcpMeta(res.mcp_meta);
    });

  useEffect(() => {
    void load();
  }, []);

  const copyText = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
  };

  const createConnection = async (opts: { allCourses: boolean; connName: string; ids: number[] }) => {
    setCreating(true);
    try {
      const res = await apiFetch<{
        config: string | null;
        http_config?: string | null;
        token: string | null;
        mcp_meta?: typeof mcpMeta;
      }>('/api/student/profile', {
        method: 'POST',
        body: JSON.stringify({
          name: opts.connName.trim(),
          all_courses: opts.allCourses,
          course_ids: opts.ids,
        }),
      });
      setConfig(res.config);
      setHttpConfig(res.http_config || null);
      setToken(res.token);
      if (res.mcp_meta) setMcpMeta(res.mcp_meta);
      setName('');
      setSelectedIds([]);
      setCustomFormOpen(false);
      notify('Chave MCP gerada! Copie os comandos abaixo para conectar seu agente.', 'success');
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Erro ao criar conexão.', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleTestMcp = async (connectionId?: number) => {
    setTestingMcp(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        connection_name: string;
        scope: string;
        courses_count: number;
        tools_count: number;
        tools: string[];
        http_url: string;
      }>('/api/student/profile/test-mcp', {
        method: 'POST',
        body: JSON.stringify(connectionId ? { connection_id: connectionId } : {}),
      });
      setTestResult({
        ok: res.ok,
        message: `${res.connection_name}: ${res.tools_count} tools ativas · ${res.scope} · HTTP ${res.http_url}`,
        tools: res.tools,
      });
      notify('Servidor MCP testado com sucesso!', 'success');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Falha ao testar servidor MCP.';
      setTestResult({ ok: false, message: msg });
      notify(msg, 'error');
    } finally {
      setTestingMcp(false);
    }
  };

  const httpUrl =
    mcpMeta?.http_url || `${window.location.origin.replace(/\/$/, '')}/mcp`;
  const effectiveToken = token || '<SEU_TOKEN_MCP>';
  const activeCount = connections.filter((c) => !c.revoked).length;
  const allSelected = courses.length > 0 && selectedIds.length === courses.length;

  const claudeHttpCmd = `claude mcp add --transport http atelie ${httpUrl} --header "Authorization: Bearer ${effectiveToken}"`;
  const claudeStdioCmd = mcpMeta
    ? `claude mcp add atelie --scope user -e ATELIER_MCP_TOKEN="${effectiveToken}" -e ATELIER_DATA="${mcpMeta.data}" -e ATELIER_PORT="${mcpMeta.port}" -- "${mcpMeta.python}" "${mcpMeta.script}"`
    : `claude mcp add atelie --scope user -e ATELIER_MCP_TOKEN="${effectiveToken}" -- python mcp_server.py`;

  const cursorHttpJson =
    httpConfig ||
    JSON.stringify(
      {
        mcpServers: {
          atelie: {
            url: httpUrl,
            headers: {
              Authorization: `Bearer ${effectiveToken}`,
            },
          },
        },
      },
      null,
      2,
    );

  const cursorStdioJson =
    config ||
    JSON.stringify(
      {
        mcpServers: {
          atelie: {
            command: mcpMeta?.python || 'python',
            args: [mcpMeta?.script || 'mcp_server.py'],
            env: {
              ATELIER_MCP_TOKEN: effectiveToken,
              ATELIER_DATA: mcpMeta?.data || './dados',
              ATELIER_PORT: mcpMeta?.port || '8765',
            },
          },
        },
      },
      null,
      2,
    );

  const esc = (s: string) => s.replace(/\\/g, '\\\\');
  const codexHttpToml = `# Cole em ~/.codex/config.toml\n[mcp_servers.atelie]\nurl = "${httpUrl}"\nhttp_headers = { Authorization = "Bearer ${effectiveToken}" }`;
  const codexStdioToml = `# Cole em ~/.codex/config.toml\n[mcp_servers.atelie]\ncommand = "${esc(mcpMeta?.python || 'python')}"\nargs = ["${esc(mcpMeta?.script || 'mcp_server.py')}"]\n\n[mcp_servers.atelie.env]\nATELIER_MCP_TOKEN = "${effectiveToken}"\nATELIER_DATA = "${esc(mcpMeta?.data || './dados')}"\nATELIER_PORT = "${mcpMeta?.port || '8765'}"`;

  return (
    <div className="mx-auto max-w-[1216px] space-y-6 px-4 py-8 sm:px-6">
      {/* Card 1 — Conexões de IA (ibe.IA layout + 1-click Local Conector) */}
      <section className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-semibold text-[var(--ink)]">
              <Plug className="h-5 w-5 text-[var(--accent)]" />
              Conexões de IA
            </h1>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Conecte seu assistente de IA (Claude Code, Codex, Cursor, Antigravity e outros) aos
              seus cursos offline.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTestMcp()}
              disabled={testingMcp}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3.5 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${testingMcp ? 'animate-spin' : ''}`} />
              {testingMcp ? 'Testando...' : 'Testar MCP Local'}
            </button>
            <button
              type="button"
              disabled={creating}
              onClick={() =>
                void createConnection({
                  allCourses: true,
                  connName: `Conector Geral (${new Date().toLocaleDateString('pt-BR')})`,
                  ids: [],
                })
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-white transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
            >
              <Plus className="h-3.5 w-3.5" />
              {creating ? 'Gerando...' : 'Gerar Chave (Todos os Cursos)'}
            </button>
          </div>
        </div>

        <div className="mt-5 space-y-2">
          <label className="block text-xs font-semibold text-[var(--ink)]">
            Endereço do conector (HTTP Local)
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <div className="min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3.5 py-2.5 font-mono text-xs text-[var(--ink)]">
              {httpUrl}
            </div>
            <button
              type="button"
              onClick={() => void copyText('endpoint-url', httpUrl)}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-4 text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)]"
            >
              {copiedKey === 'endpoint-url' ? (
                <Check className="h-3.5 w-3.5 text-[var(--success)]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedKey === 'endpoint-url' ? 'Copiado' : 'Copiar'}
            </button>
          </div>
          <p className="pt-1 text-xs text-[var(--muted)]">
            {activeCount} {activeCount === 1 ? 'conexão ativa' : 'conexões ativas'} ·{' '}
            {todayTotalReads} {todayTotalReads === 1 ? 'aula lida hoje' : 'aulas lidas hoje'} ·{' '}
            Sem limite artificial local (cursos novos entram automaticamente no modo{' '}
            <strong>Todos os Cursos</strong>).
          </p>
        </div>

        {testResult && (
          <div
            className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
              testResult.ok
                ? 'border-[var(--success)]/40 bg-emerald-500/10 text-[var(--success)]'
                : 'border-[var(--danger)]/40 bg-red-500/10 text-[var(--danger)]'
            }`}
          >
            <span className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {testResult.message}
            </span>
          </div>
        )}

        {token && (
          <div className="mt-4 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[var(--ink)]">
                Token gerado (exibido apenas desta vez — já preenchido nos comandos abaixo):
              </span>
              <button
                type="button"
                onClick={() => void copyText('raw-token', token)}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-white"
              >
                {copiedKey === 'raw-token' ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copiedKey === 'raw-token' ? 'Copiado' : 'Copiar Token'}
              </button>
            </div>
            <p className="mt-1.5 break-all font-mono text-xs text-[var(--ink)]">{token}</p>
          </div>
        )}

        <div className="mt-4 border-t border-[var(--line)] pt-3">
          <button
            type="button"
            onClick={() => setCustomFormOpen((v) => !v)}
            className="text-xs font-semibold text-[var(--accent)] hover:underline"
          >
            {customFormOpen
              ? '− Ocultar criação personalizada'
              : '+ Criar conexão nomeada ou restringir a cursos específicos'}
          </button>

          {customFormOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void createConnection({
                  allCourses: scopeMode === 'all',
                  connName: name,
                  ids: selectedIds,
                });
              }}
              className="mt-3 space-y-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--ink)]">Nova Conexão MCP</span>
                <div className="inline-flex rounded-lg bg-[var(--surface-muted)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setScopeMode('all')}
                    className={`rounded-md px-2.5 py-1 font-semibold ${
                      scopeMode === 'all'
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                        : 'text-[var(--muted)]'
                    }`}
                  >
                    Todos os cursos (automático)
                  </button>
                  <button
                    type="button"
                    onClick={() => setScopeMode('custom')}
                    className={`rounded-md px-2.5 py-1 font-semibold ${
                      scopeMode === 'custom'
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                        : 'text-[var(--muted)]'
                    }`}
                  >
                    Cursos selecionados
                  </button>
                </div>
              </div>

              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Nome do agente ou IDE (ex: Claude Code PC, Codex Local, Cursor)"
                className="w-full rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--ink)] outline-none focus:border-[var(--accent)]"
              />

              {scopeMode === 'custom' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[var(--muted)]">
                      Selecione os cursos visíveis para esta chave:
                    </span>
                    {courses.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedIds(allSelected ? [] : courses.map((c) => c.id))}
                        className="font-semibold text-[var(--accent)] hover:underline"
                      >
                        {allSelected ? 'Desmarcar todos' : 'Selecionar todos'}
                      </button>
                    )}
                  </div>
                  <div className="flex max-h-48 flex-wrap gap-2 overflow-y-auto">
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
                          className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                            active
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'border-[var(--line)] bg-[var(--surface)] text-[var(--muted)]'
                          }`}
                        >
                          {active ? '✓ ' : '+ '}
                          {c.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={creating || (scopeMode === 'custom' && !selectedIds.length)}
                className="rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                Gerar credencial MCP
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Card 2 — Como conectar (ibe.IA format: HTTP Local + stdio fallback) */}
      <section className="space-y-5 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--ink)]">Como conectar</h2>
            <p className="text-xs text-[var(--muted)]">
              {token
                ? 'Seus comandos abaixo já estão prontos com a chave recém-gerada.'
                : 'Gere uma chave acima para substituir automaticamente <SEU_TOKEN_MCP>.'}
            </p>
          </div>
          <div className="inline-flex rounded-lg bg-[var(--surface-muted)] p-1 text-xs">
            <button
              type="button"
              onClick={() => setTransportTab('http')}
              className={`rounded-md px-3 py-1 font-semibold transition ${
                transportTab === 'http'
                  ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                  : 'text-[var(--muted)] hover:text-[var(--ink)]'
              }`}
            >
              HTTP Local (estilo ibe.IA)
            </button>
            <button
              type="button"
              onClick={() => setTransportTab('stdio')}
              className={`rounded-md px-3 py-1 font-semibold transition ${
                transportTab === 'stdio'
                  ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                  : 'text-[var(--muted)] hover:text-[var(--ink)]'
              }`}
            >
              Stdio Local (offline sem servidor)
            </button>
          </div>
        </div>

        <div className="space-y-4 text-sm">
          <div>
            <h3 className="font-semibold text-[var(--ink)]">Claude Desktop (App) e Antigravity</h3>
            <p className="mt-0.5 text-xs text-[var(--muted)]">
              Cole o bloco <code>mcpServers</code> na configuração de conectores MCP (para desktop
              local use a aba <strong>Stdio Local</strong> caso o app não aceite HTTP em{' '}
              <code>127.0.0.1</code>). ChatGPT Web / claude.ai Web exigem túnel HTTPS público para
              alcançar sua máquina local.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold text-[var(--ink)]">Claude Code (CLI)</h3>
                <p className="text-xs text-[var(--muted)]">
                  Rode o comando abaixo no terminal do seu projeto ou globalmente:
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    'claude-cmd',
                    transportTab === 'http' ? claudeHttpCmd : claudeStdioCmd,
                  )
                }
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
              >
                {copiedKey === 'claude-cmd' ? (
                  <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedKey === 'claude-cmd' ? 'Copiado' : 'Copiar'}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--bg)] p-3 font-mono text-xs text-[var(--ink)]">
              {transportTab === 'http' ? claudeHttpCmd : claudeStdioCmd}
            </pre>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold text-[var(--ink)]">
                  Cursor, Codex CLI, Antigravity e outros editores
                </h3>
                <p className="text-xs text-[var(--muted)]">
                  Adicione ao <code>mcp.json</code> (Cursor/Antigravity) ou <code>config.toml</code>{' '}
                  (Codex):
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg bg-[var(--surface-muted)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setClientTab('cursor')}
                    className={`rounded-md px-2.5 py-1 font-semibold ${
                      clientTab !== 'codex'
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                        : 'text-[var(--muted)]'
                    }`}
                  >
                    mcp.json
                  </button>
                  <button
                    type="button"
                    onClick={() => setClientTab('codex')}
                    className={`rounded-md px-2.5 py-1 font-semibold ${
                      clientTab === 'codex'
                        ? 'bg-[var(--surface)] text-[var(--ink)] shadow-xs'
                        : 'text-[var(--muted)]'
                    }`}
                  >
                    Codex TOML
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const snippet =
                      clientTab === 'codex'
                        ? transportTab === 'http'
                          ? codexHttpToml
                          : codexStdioToml
                        : transportTab === 'http'
                          ? cursorHttpJson
                          : cursorStdioJson;
                    void copyText('editor-snippet', snippet);
                  }}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                >
                  {copiedKey === 'editor-snippet' ? (
                    <Check className="h-3.5 w-3.5 text-[var(--success)]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedKey === 'editor-snippet' ? 'Copiado' : 'Copiar'}
                </button>
              </div>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-[var(--line)] bg-[var(--bg)] p-3 font-mono text-xs text-[var(--ink)]">
              {clientTab === 'codex'
                ? transportTab === 'http'
                  ? codexHttpToml
                  : codexStdioToml
                : transportTab === 'http'
                  ? cursorHttpJson
                  : cursorStdioJson}
            </pre>
          </div>
        </div>
      </section>

      {/* Card 3 — Suas conexões (ibe.IA layout) */}
      <section className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-sm">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-[var(--ink)]">Suas conexões</h2>
          <span className="text-xs text-[var(--muted)]">
            {activeCount} {activeCount === 1 ? 'ativa' : 'ativas'}
          </span>
        </div>

        <ul className="space-y-2.5">
          {connections.map((conn) => (
            <li
              key={conn.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--line)] bg-[var(--bg)] px-4 py-3 text-xs"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm text-[var(--ink)]">{conn.name}</strong>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                      conn.all_courses
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'bg-[var(--surface-muted)] text-[var(--muted)]'
                    }`}
                  >
                    {conn.all_courses
                      ? 'Todos os cursos (dinâmico)'
                      : `${conn.course_count || 0} cursos`}
                  </span>
                </div>
                <p className="text-[var(--muted)]">
                  {conn.created ? `Conectada em ${conn.created} · ` : ''}
                  {conn.last_used ? `Último uso: ${conn.last_used}` : 'Ainda não usada'} ·{' '}
                  {conn.today} {conn.today === 1 ? 'leitura hoje' : 'leituras hoje'}
                </p>
              </div>
              {conn.revoked ? (
                <span className="font-semibold text-[var(--danger)]">Revogada</span>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTestMcp(conn.id)}
                    className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 font-semibold text-[var(--ink)] hover:border-[var(--accent)]"
                  >
                    Testar
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch('/api/student/profile', {
                        method: 'POST',
                        body: JSON.stringify({ action: 'revoke', id: conn.id }),
                      });
                      await load();
                    }}
                    className="rounded-lg border border-red-500/30 px-3 py-1.5 font-semibold text-[var(--danger)] hover:bg-red-500/10"
                  >
                    Revogar
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {connections.length === 0 && (
          <p className="rounded-lg border border-dashed border-[var(--line)] py-6 text-center text-xs text-[var(--muted)]">
            Nenhuma conexão criada. Clique em <strong>Gerar Chave (Todos os Cursos)</strong> acima.
          </p>
        )}
      </section>

      {/* Card 4 — Ferramentas disponíveis para o seu Agente IA */}
      <section className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-6 shadow-sm">
        <h2 className="mb-3 flex items-center gap-2 text-base font-semibold text-[var(--ink)]">
          <Cpu className="h-4 w-4 text-[var(--accent)]" />
          Ferramentas MCP disponíveis para o seu Agente IA
        </h2>
        <div className="grid gap-2.5 text-xs text-[var(--muted)] sm:grid-cols-2">
          <div>
            <code className="font-semibold text-[var(--accent)]">listar_cursos</code> — Formações,
            trilhas e cursos liberados
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">listar_aulas</code> — Módulos e
            aulas ordenadas com resumo de recursos
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">buscar_conteudo</code> — Busca em
            transcrições, prompts, OCR e arquivos
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">ler_aula</code> — Transcrição,
            prompts, tarefas, links e Copiloto
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">ler_recurso</code> — Lê arquivos
            anexos de texto/código (.md, .py, .ts, .json)
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">obter_copiloto</code> — Prompt
            completo do Copiloto IA do módulo/curso
          </div>
          <div>
            <code className="font-semibold text-[var(--accent)]">preparar_projeto</code> — Pacote do
            Copiloto IA + trechos relacionados ao objetivo
          </div>
        </div>
      </section>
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
