import { useEffect, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  Bookmark,
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronsUpDown,
  Cpu,
  ExternalLink,
  Flame,
  Gift,
  HelpCircle,
  History,
  LayoutDashboard,
  Link2,
  LogOut,
  Menu,
  MessageCircle,
  Moon,
  Palette,
  Search,
  Settings,
  Sparkles,
  Sun,
  User as UserIcon,
  X,
  Zap,
} from 'lucide-react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import type { GuidedTrailSummary, PlatformResource, PortalCategory } from '../types';
import { isDarkTheme } from '../utils/themes';
import { SearchDialog } from './SearchDialog';

interface TopNavFormation {
  id: number;
  title: string;
  category: string;
  cover_url: string | null;
}

function ResourceIcon({ name, className = 'h-4 w-4' }: { name: string; className?: string }) {
  switch (name) {
    case 'book':
      return <BookOpen className={className} />;
    case 'gift':
      return <Gift className={className} />;
    case 'award':
      return <Award className={className} />;
    case 'help':
      return <HelpCircle className={className} />;
    case 'message':
      return <MessageCircle className={className} />;
    case 'link':
      return <Link2 className={className} />;
    default:
      return <Sparkles className={className} />;
  }
}

export function TopNav() {
  const { user, stats, theme, toggleTheme, logout, toasts, dismissToast } = useAuth();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [linksMenuOpen, setLinksMenuOpen] = useState(false);
  const [portalMenuOpen, setPortalMenuOpen] = useState(false);
  const [formations, setFormations] = useState<TopNavFormation[]>([]);
  const [categories, setCategories] = useState<PortalCategory[]>([]);
  const [guidedTrails, setGuidedTrails] = useState<GuidedTrailSummary[]>([]);
  const [platformItems, setPlatformItems] = useState<PlatformResource[]>([]);
  const [activeFormationId, setActiveFormationId] = useState<number | null>(null);
  const portalMenuRef = useRef<HTMLDivElement>(null);
  const linksMenuRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const loadPortals = async () => {
      try {
        const res = await apiFetch<{
          current_formation_id: number | null;
          categories?: PortalCategory[];
          formations: TopNavFormation[];
          guided_trails?: GuidedTrailSummary[];
        }>('/api/student/formations');
        if (cancelled) return;
        setFormations(res.formations);
        setCategories(res.categories || []);
        setGuidedTrails(res.guided_trails || []);
        const paramId = Number(searchParams.get('formacao')) || null;
        setActiveFormationId(paramId || res.current_formation_id || res.formations[0]?.id || null);
      } catch {
        // Ignore silent header fetch errors
      }
    };
    void loadPortals();
    const onCatalogRefresh = () => void loadPortals();
    window.addEventListener('atelie:formations-changed', onCatalogRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener('atelie:formations-changed', onCatalogRefresh);
    };
  }, [user, location.pathname, searchParams]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const loadResources = async () => {
      try {
        const res = await apiFetch<{ items: PlatformResource[] }>('/api/student/platform-resources');
        if (!cancelled) setPlatformItems(res.items);
      } catch {
        // Ignore silent header fetch errors
      }
    };
    void loadResources();
    const onRefresh = () => void loadResources();
    window.addEventListener('atelie:platform-resources-changed', onRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener('atelie:platform-resources-changed', onRefresh);
    };
  }, [user]);

  useEffect(() => {
    if (!portalMenuOpen && !linksMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (portalMenuRef.current && !portalMenuRef.current.contains(e.target as Node)) {
        setPortalMenuOpen(false);
      }
      if (linksMenuRef.current && !linksMenuRef.current.contains(e.target as Node)) {
        setLinksMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [portalMenuOpen, linksMenuOpen]);

  if (!user) return null;

  const isAdmin = location.pathname.startsWith('/admin');
  const darkActive = isDarkTheme(theme);
  const routeTrailMatch = location.pathname.match(/^\/trilha\/(\d+)/);
  const routeTrailId = routeTrailMatch ? Number(routeTrailMatch[1]) : null;
  const activeGuidedTrail = routeTrailId
    ? guidedTrails.find((t) => t.id === routeTrailId) || null
    : null;
  const currentPortal =
    formations.find((f) => f.id === activeFormationId) || formations[0] || null;
  const portalGroups =
    categories.length > 0
      ? categories
      : [
          { id: 1, slug: 'formacao', label: 'Formações', position: 1, is_system: true },
          { id: 2, slug: 'especializacao', label: 'Especializações', position: 2, is_system: true },
          { id: 3, slug: 'trilha', label: 'Trilhas', position: 3, is_system: true },
        ];

  const menuCustomItems = platformItems.filter((item) => item.show_in_menu);
  const ebooksCount = platformItems.filter((item) => item.kind === 'ebook').length;

  const navItems = [
    {
      to: '/',
      label: 'Início',
      icon: BookOpen,
      active:
        (location.pathname === '/' && !searchParams.get('ver')) ||
        location.pathname.startsWith('/trilha') ||
        location.pathname.startsWith('/grupo') ||
        location.pathname.startsWith('/curso') ||
        location.pathname.startsWith('/aula'),
    },
    { to: '/formacoes', label: 'Formações', icon: LayoutDashboard, active: location.pathname === '/formacoes' },
    { to: '/agenda', label: 'Agenda', icon: Calendar, active: location.pathname === '/agenda' },
    { to: '/ebooks', label: 'E-books', icon: BookOpen, active: location.pathname === '/ebooks' },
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
          <div className="flex items-center gap-2.5 sm:gap-3.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-2 text-[var(--ink)] transition hover:border-[var(--accent)]"
              title="Abrir Menu de Navegação e Links"
              aria-label="Abrir menu lateral"
            >
              <Menu className="h-4 w-4" />
            </button>

            <Link
              to="/"
              className="flex items-center gap-2 text-lg font-bold tracking-tight text-[var(--ink)]"
              style={{ fontFamily: 'var(--font-serif)' }}
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-sm font-bold text-white">
                ◩
              </span>
              <span className="hidden sm:inline">Ateliê</span>
            </Link>

            {/* Top-left Formações / Especializações / Trilhas Switcher (ibe.IA clone) */}
            {(formations.length > 0 || guidedTrails.length > 0) && (
              <div ref={portalMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setPortalMenuOpen((v) => !v)}
                  className="inline-flex max-w-[230px] items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)]/80 px-2.5 py-1.5 text-left text-xs font-semibold text-[var(--ink)] transition hover:border-[var(--accent)] sm:max-w-[270px]"
                  title="Alternar entre Formações, Especializações e Trilhas"
                >
                  {(activeGuidedTrail?.cover_url || (!activeGuidedTrail && currentPortal?.cover_url)) ? (
                    <img
                      src={activeGuidedTrail?.cover_url || currentPortal?.cover_url || ''}
                      alt={activeGuidedTrail?.title || currentPortal?.title || ''}
                      className="h-6 w-10 shrink-0 rounded object-cover"
                    />
                  ) : (
                    <span className="flex h-6 w-8 shrink-0 items-center justify-center rounded bg-[var(--accent-soft)] text-[11px] font-bold text-[var(--accent)]">
                      {activeGuidedTrail?.icon || '◩'}
                    </span>
                  )}
                  <span className="line-clamp-2 flex-1 leading-tight">
                    {activeGuidedTrail?.title || currentPortal?.title || 'Selecionar catálogo'}
                  </span>
                  <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                </button>

                {portalMenuOpen && (
                  <div className="absolute top-full left-0 z-50 mt-2 w-72 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-2xl">
                    <div className="max-h-80 overflow-y-auto py-2">
                      {portalGroups.map((grp, grpIdx) => {
                        if (grp.slug === 'trilha') {
                          const legacyTrailFormations = formations.filter(
                            (f) => f.category === 'trilha',
                          );
                          if (!guidedTrails.length && !legacyTrailFormations.length) return null;
                          return (
                            <div
                              key={grp.slug}
                              className={
                                grpIdx > 0 ? 'mt-1.5 border-t border-[var(--line)] pt-2' : ''
                              }
                            >
                              <p className="px-3.5 pb-1.5 text-[10px] font-bold tracking-wider text-[var(--muted)] uppercase">
                                {grp.label}
                              </p>
                              <div className="space-y-0.5 px-2">
                                {guidedTrails.map((trail) => {
                                  const isActive = routeTrailId === trail.id;
                                  return (
                                    <button
                                      key={`trail-${trail.id}`}
                                      type="button"
                                      onClick={() => {
                                        setPortalMenuOpen(false);
                                        navigate(`/trilha/${trail.id}`);
                                      }}
                                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                                        isActive
                                          ? 'bg-[var(--accent-soft)] font-bold text-[var(--ink)]'
                                          : 'font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]'
                                      }`}
                                    >
                                      <span className="flex w-4 shrink-0 justify-center text-[var(--accent)]">
                                        {isActive && <Check className="h-3.5 w-3.5" />}
                                      </span>
                                      {trail.cover_url ? (
                                        <img
                                          src={trail.cover_url}
                                          alt={trail.title}
                                          className="h-7 w-12 shrink-0 rounded-md border border-[var(--line)] object-cover"
                                        />
                                      ) : (
                                        <span className="flex h-7 w-12 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-sm text-[var(--accent)]">
                                          {trail.icon || '🧭'}
                                        </span>
                                      )}
                                      <span className="line-clamp-2 flex-1 leading-snug">
                                        {trail.title}
                                      </span>
                                    </button>
                                  );
                                })}
                                {legacyTrailFormations.map((item) => {
                                  const isActive = !routeTrailId && currentPortal?.id === item.id;
                                  return (
                                    <button
                                      key={`form-${item.id}`}
                                      type="button"
                                      onClick={() => {
                                        setActiveFormationId(item.id);
                                        setPortalMenuOpen(false);
                                        navigate(`/?formacao=${item.id}`);
                                      }}
                                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                                        isActive
                                          ? 'bg-[var(--accent-soft)] font-bold text-[var(--ink)]'
                                          : 'font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]'
                                      }`}
                                    >
                                      <span className="flex w-4 shrink-0 justify-center text-[var(--accent)]">
                                        {isActive && <Check className="h-3.5 w-3.5" />}
                                      </span>
                                      {item.cover_url ? (
                                        <img
                                          src={item.cover_url}
                                          alt={item.title}
                                          className="h-7 w-12 shrink-0 rounded-md border border-[var(--line)] object-cover"
                                        />
                                      ) : (
                                        <span className="flex h-7 w-12 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
                                          ◩
                                        </span>
                                      )}
                                      <span className="line-clamp-2 flex-1 leading-snug">
                                        {item.title}
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        }

                        const items = formations.filter(
                          (f) => (f.category || 'formacao') === grp.slug,
                        );
                        if (!items.length) return null;
                        return (
                          <div
                            key={grp.slug}
                            className={
                              grpIdx > 0 ? 'mt-1.5 border-t border-[var(--line)] pt-2' : ''
                            }
                          >
                            <p className="px-3.5 pb-1.5 text-[10px] font-bold tracking-wider text-[var(--muted)] uppercase">
                              {grp.label}
                            </p>
                            <div className="space-y-0.5 px-2">
                              {items.map((item) => {
                                const isActive = !routeTrailId && currentPortal?.id === item.id;
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => {
                                      setActiveFormationId(item.id);
                                      setPortalMenuOpen(false);
                                      navigate(`/?formacao=${item.id}`);
                                    }}
                                    className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                                      isActive
                                        ? 'bg-[var(--accent-soft)] font-bold text-[var(--ink)]'
                                        : 'font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]'
                                    }`}
                                  >
                                    <span className="flex w-4 shrink-0 justify-center text-[var(--accent)]">
                                      {isActive && <Check className="h-3.5 w-3.5" />}
                                    </span>
                                    {item.cover_url ? (
                                      <img
                                        src={item.cover_url}
                                        alt={item.title}
                                        className="h-7 w-12 shrink-0 rounded-md border border-[var(--line)] object-cover"
                                      />
                                    ) : (
                                      <span className="flex h-7 w-12 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
                                        ◩
                                      </span>
                                    )}
                                    <span className="line-clamp-2 flex-1 leading-snug">
                                      {item.title}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="border-t border-[var(--line)] bg-[var(--bg)]/60 p-1.5">
                      <Link
                        to="/formacoes"
                        onClick={() => setPortalMenuOpen(false)}
                        className="block rounded-xl px-3 py-2 text-center text-xs font-semibold text-[var(--muted)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                      >
                        Ver todos os cursos
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            )}

            <nav className="hidden items-center gap-1 lg:flex">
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

              {(menuCustomItems.length > 0 || user.role === 'root') && (
                <div ref={linksMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setLinksMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium text-[var(--muted)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                  >
                    <Link2 className="h-4 w-4" />
                    Links
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>

                  {linksMenuOpen && (
                    <div className="absolute top-full left-0 z-50 mt-2 w-64 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-1.5 shadow-2xl">
                      {menuCustomItems.map((item) => {
                        const target = item.file_url || item.url || '/ebooks';
                        const isInternal = target.startsWith('/') && !item.file_url;
                        return isInternal ? (
                          <Link
                            key={item.id}
                            to={target}
                            onClick={() => setLinksMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]"
                          >
                            <ResourceIcon name={item.icon} className="h-4 w-4 text-[var(--accent)]" />
                            <span className="flex-1 truncate">{item.title}</span>
                          </Link>
                        ) : (
                          <a
                            key={item.id}
                            href={target}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => setLinksMenuOpen(false)}
                            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]"
                          >
                            <ResourceIcon name={item.icon} className="h-4 w-4 text-[var(--accent)]" />
                            <span className="flex-1 truncate">{item.title}</span>
                            <ExternalLink className="h-3 w-3 text-[var(--muted)]" />
                          </a>
                        );
                      })}
                      <Link
                        to="/ebooks"
                        onClick={() => setLinksMenuOpen(false)}
                        className="mt-1 flex items-center justify-between gap-2 rounded-xl border-t border-[var(--line)] px-3 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--surface-muted)]"
                      >
                        <span className="flex items-center gap-2">
                          <BookOpen className="h-4 w-4" />
                          Ver todos os E-books
                        </span>
                        {ebooksCount > 0 && (
                          <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px]">
                            {ebooksCount}
                          </span>
                        )}
                      </Link>
                      {user.role === 'root' && (
                        <Link
                          to="/admin?secao=recursos"
                          onClick={() => setLinksMenuOpen(false)}
                          className="flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-[var(--muted)] hover:bg-[var(--surface-muted)] hover:text-[var(--ink)]"
                        >
                          <Settings className="h-3.5 w-3.5" />
                          Configurar Links &amp; E-books
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              )}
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

      {/* Left Navigation Drawer (ibe.IA sidebar clone with custom Links & E-books) */}
      {drawerOpen && (
        <div
          onClick={() => setDrawerOpen(false)}
          className="fixed inset-0 z-50 flex bg-black/65 backdrop-blur-xs"
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-72 flex-col justify-between border-r border-[var(--line)] bg-[var(--surface)] p-4 shadow-2xl"
          >
            <div className="space-y-4 overflow-y-auto">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold tracking-wider text-[var(--muted)] uppercase">
                  Menu de Navegação
                </span>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded-lg border border-[var(--line)] p-1 text-[var(--muted)] hover:text-[var(--ink)]"
                  aria-label="Fechar menu"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1">
                {[
                  { to: '/', label: 'Início', icon: BookOpen, active: location.pathname === '/' && !searchParams.get('ver') },
                  { to: '/agenda', label: 'Agenda', icon: Calendar, active: location.pathname === '/agenda' },
                  { to: '/?ver=favoritos', label: 'Favoritos', icon: Bookmark, active: searchParams.get('ver') === 'favoritos' },
                  { to: '/?ver=historico', label: 'Histórico', icon: History, active: searchParams.get('ver') === 'historico' },
                  { to: '/ebooks', label: 'E-books', icon: BookOpen, active: location.pathname === '/ebooks', badge: ebooksCount > 0 ? ebooksCount : undefined },
                ].map((nav) => {
                  const Icon = nav.icon;
                  return (
                    <Link
                      key={nav.to}
                      to={nav.to}
                      onClick={() => setDrawerOpen(false)}
                      className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                        nav.active
                          ? 'bg-[var(--accent)] text-white shadow-sm'
                          : 'text-[var(--ink)] hover:bg-[var(--surface-muted)]'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="h-4 w-4" />
                        {nav.label}
                      </span>
                      {nav.badge !== undefined && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                            nav.active
                              ? 'bg-white/20 text-white'
                              : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          }`}
                        >
                          {nav.badge}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>

              {(menuCustomItems.length > 0 || user.role === 'root') && (
                <div className="space-y-1 border-t border-[var(--line)] pt-3">
                  <p className="px-3 pb-1 text-[10px] font-bold tracking-wider text-[var(--muted)] uppercase">
                    Links &amp; Recursos
                  </p>
                  {menuCustomItems.map((item) => {
                    const target = item.file_url || item.url || '/ebooks';
                    const isInternal = target.startsWith('/') && !item.file_url;
                    return isInternal ? (
                      <Link
                        key={item.id}
                        to={target}
                        onClick={() => setDrawerOpen(false)}
                        className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]"
                      >
                        <ResourceIcon name={item.icon} className="h-4 w-4 text-[var(--muted)]" />
                        <span className="truncate">{item.title}</span>
                      </Link>
                    ) : (
                      <a
                        key={item.id}
                        href={target}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => setDrawerOpen(false)}
                        className="flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]"
                      >
                        <span className="flex min-w-0 items-center gap-3">
                          <ResourceIcon name={item.icon} className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                          <span className="truncate">{item.title}</span>
                        </span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                      </a>
                    );
                  })}
                  {user.role === 'root' && (
                    <Link
                      to="/admin?secao=recursos"
                      onClick={() => setDrawerOpen(false)}
                      className="flex items-center gap-3 rounded-xl px-3.5 py-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)]/60"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      Configurar links no Admin
                    </Link>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-[var(--line)] pt-3">
              <div className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-xs font-semibold">
                <span className="flex items-center gap-1.5 text-[var(--ink)]">
                  <Zap className="h-4 w-4 text-[var(--accent)]" />
                  {stats.xp} XP
                </span>
                <span className="text-[var(--muted)]">Nível {stats.level}</span>
              </div>
              <Link
                to="/perfil"
                onClick={() => setDrawerOpen(false)}
                className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-muted)]"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent)] text-xs font-bold text-white">
                  {user.name.slice(0, 1).toUpperCase()}
                </span>
                <span className="truncate">{user.name}</span>
              </Link>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
