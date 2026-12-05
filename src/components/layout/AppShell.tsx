import {
  Archive,
  Eye,
  EyeOff,
  Moon,
  PenSquare,
  Search,
  Settings,
  Sun,
  Theater,
} from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { ConflictModal } from '@/components/common/ConflictModal';
import { SyncBadge } from '@/components/common/SyncBadge';
import { ToastBar } from '@/components/common/ToastBar';
import { initAndroidBackButton, initAppLifecycleListeners } from '@/services/native/nativeBridge';
import { useTheaterStore } from '@/store/useTheaterStore';

const NAV_ITEMS = [
  { to: '/', label: '후기 검색', icon: Search, end: true },
  { to: '/compose', label: '새 후기', icon: PenSquare, end: false },
  { to: '/archive', label: '관극 아카이브', icon: Archive, end: false },
  { to: '/settings', label: '설정', icon: Settings, end: false },
] as const;

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const reviewCount = useTheaterStore((s) => s.db?.reviews.length ?? 0);
  const theme = useTheaterStore((s) => s.theme);
  const toggleTheme = useTheaterStore((s) => s.toggleTheme);
  const maskPersonalCode = useTheaterStore((s) => s.maskPersonalCode);
  const toggleMaskPersonalCode = useTheaterStore((s) => s.toggleMaskPersonalCode);
  const syncOnForegroundResume = useTheaterStore((s) => s.syncOnForegroundResume);
  const showToast = useTheaterStore((s) => s.showToast);

  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;

  // 온라인 복귀 시 즉시 동기화(미동기화 임베딩 플러시 포함)
  useEffect(() => {
    const handleOnline = () => {
      void syncOnForegroundResume({ force: true });
    };
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('online', handleOnline);
    };
  }, [syncOnForegroundResume]);

  // 포그라운드 복귀(iOS appStateChange / 웹 visibilitychange) 및 Android 뒤로가기 선행 호환
  useEffect(() => {
    let active = true;
    let cleanupBack: (() => void) | undefined;
    let cleanupLifecycle: (() => void) | undefined;

    void initAndroidBackButton({
      getPathname: () => pathnameRef.current,
      navigateBack: () => navigate(-1),
      navigateHome: () => navigate('/', { replace: true }),
      showExitHint: () => showToast('한 번 더 누르면 앱이 종료됩니다.', 'info'),
    }).then((fn) => {
      if (active) cleanupBack = fn;
      else fn();
    });

    void initAppLifecycleListeners({
      onResume: () => {
        void syncOnForegroundResume();
      },
    }).then((fn) => {
      if (active) cleanupLifecycle = fn;
      else fn();
    });

    return () => {
      active = false;
      cleanupBack?.();
      cleanupLifecycle?.();
    };
  }, [navigate, showToast, syncOnForegroundResume]);

  const isOnCompose = location.pathname.startsWith('/compose');

  return (
    <div className="flex min-h-dvh bg-canvas text-primary">
      {/* Desktop Sidebar (>= lg, 240px) */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-[240px] lg:flex-col lg:border-r lg:border-subtle lg:bg-surface">
        <div className="flex items-center gap-3 border-b border-subtle px-5 py-5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-velvet text-white shadow-sm">
            <Theater className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate font-serif text-base font-bold tracking-tight text-primary">
              JH Dress Circle
            </h1>
            <p className="tabular-nums text-[11px] text-secondary">관극 아카이브 · {reviewCount}편</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1.5 p-3" aria-label="주요 메뉴">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors ${
                  isActive
                    ? 'bg-velvet text-white shadow-sm'
                    : 'text-secondary hover:bg-elevated hover:text-primary'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-subtle p-4 text-[11px] leading-relaxed text-muted">
          <p className="font-semibold text-secondary">별점 없는 관극 기록</p>
          <p className="mt-0.5">Google Drive 개인 소유 · 오프라인 즉시 검색</p>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[240px]">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-20 border-b border-subtle bg-surface/90 backdrop-blur-md pt-safe">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 lg:px-6">
            <div className="flex items-center gap-2.5 lg:hidden">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-velvet text-white">
                <Theater className="h-4 w-4" />
              </div>
              <span className="font-serif text-sm font-bold tracking-tight">Dress Circle</span>
            </div>

            <div className="hidden items-center gap-2 lg:flex">
              <SyncBadge />
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              <div className="lg:hidden">
                <SyncBadge />
              </div>

              <button
                type="button"
                onClick={toggleMaskPersonalCode}
                className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors ${
                  maskPersonalCode
                    ? 'border-velvet/40 bg-velvet/10 text-velvet'
                    : 'border-subtle bg-elevated/60 text-secondary hover:text-primary'
                }`}
                aria-label={maskPersonalCode ? '개인코드 표시' : '개인코드 가리기'}
                title={
                  maskPersonalCode
                    ? '개인코드 마스킹 켜짐 (복사·저장값은 원본 유지)'
                    : '개인코드 화면 마스킹 끄기 상태'
                }
              >
                {maskPersonalCode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-subtle bg-elevated/60 text-secondary transition-colors hover:text-primary"
                aria-label={theme === 'dark' ? '라이트 테마로 전환' : '다크 테마로 전환'}
                title={theme === 'dark' ? '라이트 테마' : '다크 테마'}
              >
                {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              {!isOnCompose && (
                <button
                  type="button"
                  onClick={() => navigate('/compose')}
                  className="hidden items-center gap-1.5 rounded-xl bg-velvet px-3.5 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-velvet-hover sm:inline-flex"
                >
                  <PenSquare className="h-3.5 w-3.5" />새 후기 작성
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Page Content */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-4 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] lg:px-6 lg:py-6">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Safe-Area 4-Tab Nav */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 border-t border-subtle bg-surface/95 backdrop-blur-md pb-safe lg:hidden"
        aria-label="모바일 하단 메뉴"
      >
        <div className="grid grid-cols-4">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 py-2.5 text-[11px] font-semibold transition-colors ${
                  isActive ? 'text-velvet' : 'text-secondary'
                }`
              }
            >
              <Icon className="h-5 w-5" />
              <span>{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>

      <ToastBar />
      <ConflictModal />
    </div>
  );
}
