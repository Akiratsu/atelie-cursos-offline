import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Flame, MapPin } from 'lucide-react';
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

  const initial = (user.name || 'A').trim().slice(0, 1).toUpperCase();

  return (
    <div className="w-full shrink-0 border-b border-[var(--line)]/70 bg-[var(--surface)]/80 backdrop-blur-xl dark:border-white/15">
      <div className="mx-auto grid w-full max-w-5xl grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-4 py-2.5 sm:gap-4">
        {/* Left: Plain 40x40 blue avatar inside 44x44 hit target (exact ibe.IA XP strip) */}
        <Link
          to="/progresso"
          title={`Nível ${stats.level} · ${stats.xp} XP total`}
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full transition-colors duration-200 hover:bg-[var(--accent-soft)]"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-600 text-sm font-semibold text-white">
            {initial}
          </span>
        </Link>

        {/* Center: Next-level XP label + 12px solid progress bar (exact ibe.IA proportion) */}
        <Link
          to="/progresso"
          className="group flex min-h-11 min-w-0 flex-col justify-center gap-2 rounded-md"
        >
          <div className="flex w-full items-center justify-between gap-3 text-xs font-semibold sm:text-sm">
            <span className="truncate text-[var(--accent)]">
              <span className="tabular-nums">{xpRemaining} XP</span>
              <span className="hidden text-[var(--ink)] sm:inline"> → Nível {nextLevel}</span>
            </span>
            <span className="hidden shrink-0 text-[var(--muted)] tabular-nums sm:inline">
              {xpInLevel} / {XP_PER_LEVEL} XP
            </span>
          </div>
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={XP_PER_LEVEL}
            aria-valuenow={xpInLevel}
            aria-label={`Progresso de XP para o nível ${nextLevel}`}
            className="h-3 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]/80 p-0.5 shadow-inner"
          >
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-700 ease-out group-hover:brightness-105"
              style={{ width: `${xpInLevel > 0 ? Math.max(4, pct) : 0}%` }}
            />
          </div>
        </Link>

        {/* Right: Streak pill (min-h-11) + Active Trail widget (exact ibe.IA 224x44 proportions) */}
        <div className="flex shrink-0 items-center gap-2">
          <Link
            to="/progresso"
            title={`Sequência atual: ${stats.streak} ${stats.streak === 1 ? 'dia' : 'dias'}`}
            className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border border-[var(--line)]/60 bg-[var(--bg)]/50 px-2.5 text-[var(--ink)] shadow-sm transition-colors duration-200 hover:bg-[var(--bg)]/80"
          >
            <Flame className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <span className="text-sm font-bold text-[var(--ink)] tabular-nums">
              {stats.streak}
            </span>
          </Link>

          <Link
            to={activeTrail ? `/trilha/${activeTrail.id}` : '/formacoes?categoria=trilha'}
            title={
              activeTrail
                ? `Abrir trilha ativa: ${activeTrail.title}`
                : 'Explorar trilhas guiadas'
            }
            className="hidden min-h-11 min-w-0 shrink-0 items-center gap-2 rounded-xl border border-[var(--line)]/60 bg-[var(--bg)]/50 px-3 text-[var(--ink)] shadow-sm transition-colors duration-200 hover:bg-[var(--bg)]/80 md:flex"
          >
            <MapPin className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <span className="flex min-w-0 flex-col gap-0.5 leading-tight">
              <span className="text-xs font-medium text-[var(--muted)]">
                {activeTrail ? 'Trilha ativa' : 'Trilhas'}
              </span>
              <span className="max-w-[150px] truncate text-xs font-semibold">
                {activeTrail ? activeTrail.title : 'Explorar trilhas'}
              </span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted)]" />
          </Link>
        </div>
      </div>
    </div>
  );
}
