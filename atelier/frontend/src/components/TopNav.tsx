import { useEffect, useState } from 'react';
import {
  BookOpen,
  Bot,
  Calendar,
  CheckCircle2,
  Cpu,
  Flame,
  LayoutDashboard,
  LogOut,
  Moon,
  Palette,
  Search,
  Settings,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { isDarkTheme } from '../utils/themes';
import { SearchDialog } from './SearchDialog';

export function TopNav() {
  const { user, stats, theme, toggleTheme, logout, toasts, dismissToast } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, []);

  if (!user) return null;

  const isAdmin = location.pathname.startsWith('/admin');
  const darkActive = isDarkTheme(theme);

  const navItems = [
    {
      to: '/',
      label: 'Início',
      icon: BookOpen,
      active:
        location.pathname === '/' ||
        location.pathname.startsWith('/trilha') ||
        location.pathname.startsWith('/curso') ||
        location.pathname.startsWith('/aula'),
    },
    { to: '/formacoes', label: 'Formações', icon: LayoutDashboard, active: location.pathname === '/formacoes' },
    { to: '/agenda', label: 'Agenda', icon: Calendar, active: location.pathname === '/agenda' },
    { to: '/assistente', label: 'Assistente IA', icon: Bot, active: location.pathname === '/assistente' },
    { to: '/perfil', label: 'MCP', icon: Cpu, active: location.pathname === '/perfil' },
  ];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[var(--surface)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-5">
            <Link
              to="/"
              className="flex items-center gap-2 text-lg font-bold tracking-tight text-[var(--ink)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-sm font-bold text-white">
                ◩
              </span>
              <span>Ateliê</span>
            </Link>

            <nav className="hidden items-center gap-1 md:flex">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      item.active && !isAdmin
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--muted)] transition hover:border-[var(--accent)] hover:text-[var(--ink)]"
              title="Buscar cursos e aulas (Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Buscar</span>
              <kbd className="hidden rounded border border-[var(--line)] bg-[var(--bg)] px-1 py-0.5 text-[10px] font-semibold lg:inline">
                Ctrl K
              </kbd>
            </button>

            <Link
              to="/progresso"
              className="hidden items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface-muted)]/60 px-3 py-1 text-xs font-semibold text-[var(--ink)] hover:border-[var(--accent)] sm:inline-flex"
              title="Ver progresso e XP"
            >
              <span>Nv. {stats.level}</span>
              <span className="text-[var(--muted)]">•</span>
              <span className="text-[var(--accent)]">{stats.xp} XP</span>
              {stats.streak > 0 && (
                <>
                  <span className="text-[var(--muted)]">•</span>
                  <span className="inline-flex items-center gap-0.5 text-amber-500">
                    <Flame className="h-3.5 w-3.5" />
                    {stats.streak}d
                  </span>
                </>
              )}
            </Link>

            {user.role === 'root' && (
              <Link
                to={isAdmin ? '/' : '/admin'}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-sm font-semibold transition ${
                  isAdmin
                    ? 'border border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-muted)]'
                    : 'bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]'
                }`}
              >
                <Settings className="h-4 w-4" />
                {isAdmin ? 'Área do Aluno' : 'Admin Studio'}
              </Link>
            )}

            <Link
              to="/configuracoes"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-sm font-medium transition ${
                location.pathname === '/configuracoes'
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--line)] bg-[var(--surface)] text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]'
              }`}
              title="Configurações & Temas Dark"
            >
              <Palette className="h-4 w-4" />
              <span className="hidden lg:inline">Temas</span>
            </Link>

            <Link
              to="/perfil"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]"
              title="Perfil e Conexões MCP"
            >
              <UserIcon className="h-4 w-4 text-[var(--muted)]" />
              <span className="hidden sm:inline">{user.name}</span>
            </Link>

            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2 text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
              title={darkActive ? 'Alternar para claro' : 'Voltar ao tema escuro'}
              aria-label="Alternar tema"
            >
              {darkActive ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2 text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
              title="Sair"
              aria-label="Sair"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Toast stack */}
      <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            onClick={() => dismissToast(toast.id)}
            className={`pointer-events-auto flex max-w-sm cursor-pointer items-center gap-2.5 rounded-xl border px-4 py-3 text-sm font-medium shadow-lg transition ${
              toast.tone === 'error'
                ? 'border-red-500/40 bg-red-950 text-red-100'
                : toast.tone === 'success'
                  ? 'border-emerald-500/40 bg-emerald-950 text-emerald-100'
                  : 'border-[var(--line)] bg-[var(--surface)] text-[var(--ink)]'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{toast.message}</span>
          </div>
        ))}
      </div>

      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
    </>
  );
}
