import { ChevronRight, Flame, Trophy } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const XP_PER_LEVEL = 50;

export function XpStrip() {
  const { user, stats } = useAuth();
  const location = useLocation();

  if (!user || location.pathname.startsWith('/admin')) return null;

  const xpInLevel = Math.max(0, Math.min(XP_PER_LEVEL, stats.level_progress || 0));
  const xpRemaining = Math.max(0, XP_PER_LEVEL - xpInLevel);
  const nextLevel = (stats.level || 1) + 1;
  const pct = Math.round((xpInLevel / XP_PER_LEVEL) * 100);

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

        {/* Right: Streak pill + Progress / Active Trail card */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          <div
            title={`Sequência atual: ${stats.streak} ${stats.streak === 1 ? 'dia' : 'dias'}`}
            className="inline-flex h-8 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/12 px-2.5 text-xs font-bold text-amber-400 tabular-nums"
          >
            <Flame className="h-3.5 w-3.5 fill-amber-400/80" />
            <span>{stats.streak}</span>
          </div>

          <Link
            to="/progresso"
            className="ibe-glass-card hidden h-10 items-center gap-2 rounded-lg border border-[var(--line)] bg-[var(--bg)]/60 px-3 text-left transition hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)] sm:inline-flex"
          >
            <Trophy className="h-4 w-4 shrink-0 text-[var(--accent)]" />
            <div className="leading-tight">
              <span className="block text-[10px] font-semibold tracking-wider text-[var(--muted)] uppercase">
                Progresso
              </span>
              <span className="block text-xs font-semibold text-[var(--ink)] tabular-nums">
                {stats.xp} XP total
              </span>
            </div>
            <ChevronRight className="ml-0.5 h-3.5 w-3.5 text-[var(--muted)]" />
          </Link>
        </div>
      </div>
    </div>
  );
}
