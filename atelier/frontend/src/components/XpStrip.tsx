import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Compass, Flame } from 'lucide-react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { GuidedTrailSummary } from '../types';

const XP_PER_LEVEL = 50;

export function XpStrip() {
  const { user, stats } = useAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const [guidedTrails, setGuidedTrails] = useState<GuidedTrailSummary[]>([]);
  const [currentFormationId, setCurrentFormationId] = useState<number | null>(null);
  const [tick, setTick] = useState(0);

  const loadTrails = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{
        current_formation_id: number | null;
        guided_trails?: GuidedTrailSummary[];
      }>('/api/student/formations');
      setGuidedTrails(res.guided_trails || []);
      const paramId = Number(searchParams.get('formacao')) || null;
      setCurrentFormationId(paramId || res.current_formation_id || null);
    } catch {
      // Ignore silent strip errors
    }
  }, [user, searchParams]);

  useEffect(() => {
    void loadTrails();
  }, [loadTrails, location.pathname]);

  useEffect(() => {
    const onRefresh = () => {
      setTick((t) => t + 1);
      void loadTrails();
    };
    window.addEventListener('atelie:formations-changed', onRefresh);
    window.addEventListener('atelie:active-trail-changed', onRefresh);
    return () => {
      window.removeEventListener('atelie:formations-changed', onRefresh);
      window.removeEventListener('atelie:active-trail-changed', onRefresh);
    };
  }, [loadTrails]);

  if (!user || location.pathname.startsWith('/admin')) return null;

  void tick;

  const xpInLevel = Math.max(0, Math.min(XP_PER_LEVEL, stats.level_progress || 0));
  const xpRemaining = Math.max(0, XP_PER_LEVEL - xpInLevel);
  const nextLevel = (stats.level || 1) + 1;
  const pct = Math.round((xpInLevel / XP_PER_LEVEL) * 100);

  // Resolve active guided trail: current /trilha/:id -> saved active trail -> first linked incomplete -> first available
  const routeTrailMatch = location.pathname.match(/^\/trilha\/(\d+)/);
  const routeTrailId = routeTrailMatch ? Number(routeTrailMatch[1]) : null;
  const savedTrailId = currentFormationId
    ? Number(localStorage.getItem(`atelie-active-trail-${currentFormationId}`)) || null
    : null;

  const activeTrail =
    (routeTrailId && guidedTrails.find((t) => t.id === routeTrailId)) ||
    (savedTrailId && guidedTrails.find((t) => t.id === savedTrailId)) ||
    guidedTrails.find(
      (t) =>
        currentFormationId &&
        (t.formation_ids || []).includes(currentFormationId) &&
        (t.steps || 0) > 0 &&
        (t.completed_steps || 0) < (t.steps || 0),
    ) ||
    guidedTrails.find(
      (t) => currentFormationId && (t.formation_ids || []).includes(currentFormationId),
    ) ||
    guidedTrails[0] ||
    null;

  const trailSteps = activeTrail?.steps || 0;
  const trailDone = activeTrail?.completed_steps || 0;
  const trailPct = trailSteps > 0 ? Math.round((trailDone * 100) / trailSteps) : 0;

  const radius = 17;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference;
  const initial = (user.name || 'A').trim().slice(0, 1).toUpperCase();

  return (
    <div className="w-full shrink-0 border-b border-[var(--line)]/70 bg-[var(--surface)]/75 backdrop-blur-xl">
      <div className="mx-auto grid min-h-16 w-full max-w-5xl grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 px-4 py-2.5 sm:gap-4">
        {/* Left: Avatar inside SVG XP Progress Ring + Level badge (ibe.IA exact style) */}
        <Link
          to="/progresso"
          title={`Nível ${stats.level} · ${stats.xp} XP total`}
          className="relative flex h-10 w-10 shrink-0 items-center justify-center transition hover:scale-105"
        >
          <svg
            viewBox="0 0 40 40"
            className="absolute inset-0 h-10 w-10 -rotate-90"
            aria-hidden="true"
          >
            <circle
              cx="20"
              cy="20"
              r={radius}
              fill="none"
              stroke="var(--line)"
              strokeWidth="3"
            />
            <circle
              cx="20"
              cy="20"
              r={radius}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className="transition-all duration-500"
            />
          </svg>
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#7c3aed] text-xs font-bold text-white shadow-inner">
            {initial}
          </span>
          <span className="absolute -right-1 -bottom-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] leading-none font-bold text-white ring-2 ring-[var(--bg)] tabular-nums">
            {stats.level}
          </span>
        </Link>

        {/* Center: Next-level XP label + progress bar */}
        <div className="min-w-0">
          <div className="mb-1.5 flex items-baseline justify-between gap-2">
            <span className="truncate text-xs font-semibold text-[var(--ink)] sm:text-sm">
              <span className="tabular-nums text-[var(--accent)]">{xpRemaining} XP</span>
              <span className="mx-1 text-[var(--muted)]">→</span>
              <span>Nível {nextLevel}</span>
            </span>
            <span className="shrink-0 text-[11px] font-medium text-[var(--muted)] tabular-nums sm:text-xs">
              {xpInLevel} / {XP_PER_LEVEL} XP
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={XP_PER_LEVEL}
            aria-valuenow={xpInLevel}
            aria-label={`Progresso de XP para o nível ${nextLevel}`}
            className="h-2.5 w-full overflow-hidden rounded-full border border-[var(--line)]/80 bg-[var(--surface-muted)]"
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-[var(--accent)] to-sky-400 transition-all duration-500"
              style={{ width: `${Math.max(pct, xpInLevel > 0 ? 4 : 0)}%` }}
            />
          </div>
        </div>

        {/* Right: Streak pill + Active Trail card (ibe.IA "Trilha ativa" widget) */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          <div
            title={`Sequência atual: ${stats.streak} ${stats.streak === 1 ? 'dia' : 'dias'}`}
            className="inline-flex h-8 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 px-2.5 text-xs font-bold text-amber-400 tabular-nums"
          >
            <Flame className="h-3.5 w-3.5 fill-amber-400/80" />
            <span>{stats.streak}</span>
          </div>

          {activeTrail ? (
            <Link
              to={`/trilha/${activeTrail.id}`}
              title={`Abrir trilha ativa: ${activeTrail.title}`}
              className="ibe-glass-card hidden max-w-[230px] items-center gap-2.5 rounded-lg border border-[var(--line)] bg-[var(--bg)]/60 px-2.5 py-1.5 text-left transition hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)] sm:inline-flex"
            >
              {activeTrail.cover_url ? (
                <img
                  src={activeTrail.cover_url}
                  alt={activeTrail.title}
                  className="h-7 w-7 shrink-0 rounded-md object-cover"
                />
              ) : (
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-sm text-[var(--accent)]">
                  {activeTrail.icon || <Compass className="h-4 w-4" />}
                </span>
              )}
              <div className="min-w-0 flex-1 leading-tight">
                <span className="block text-[9px] font-bold tracking-wider text-[var(--accent)] uppercase">
                  Trilha ativa
                </span>
                <span className="block truncate text-xs font-semibold text-[var(--ink)]">
                  {activeTrail.title}
                </span>
                {trailSteps > 0 && (
                  <div className="mt-1 flex items-center gap-1.5">
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--surface-muted)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent)] transition-all"
                        style={{ width: `${Math.max(trailDone > 0 ? 6 : 0, trailPct)}%` }}
                      />
                    </div>
                    <span className="shrink-0 text-[9px] font-semibold text-[var(--muted)] tabular-nums">
                      {trailDone}/{trailSteps}
                    </span>
                  </div>
                )}
              </div>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
            </Link>
          ) : (
            <Link
              to="/formacoes?categoria=trilha"
              className="ibe-glass-card hidden h-10 items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--bg)]/60 px-3 text-left transition hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)] sm:inline-flex"
            >
              <Compass className="h-4 w-4 shrink-0 text-[var(--accent)]" />
              <div className="leading-tight">
                <span className="block text-[9px] font-bold tracking-wider text-[var(--muted)] uppercase">
                  Trilhas
                </span>
                <span className="block text-xs font-semibold text-[var(--ink)]">
                  Explorar
                </span>
              </div>
              <ChevronRight className="h-3.5 w-3.5 text-[var(--muted)]" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
