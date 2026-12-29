import {
  Archive,
  CloudOff,
  Eye,
  EyeOff,
  KeyRound,
  Moon,
  PenSquare,
  ScanLine,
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
import {
  initAndroidBackButton,
  initAppLifecycleListeners,
  initAppUrlOpenListener,
} from '@/services/native/nativeBridge';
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
  const storageMode = useTheaterStore((s) => s.storageMode);
  const syncStatus = useTheaterStore((s) => s.syncStatus);
  const hasUnsyncedChanges = useTheaterStore((s) => s.hasUnsyncedChanges);
  const reauthenticateGoogle = useTheaterStore((s) => s.reauthenticateGoogle);
  const flushPendingChanges = useTheaterStore((s) => s.flushPendingChanges);
  const pullFromRemote = useTheaterStore((s) => s.pullFromRemote);
  const syncOnForegroundResume = useTheaterStore((s) => s.syncOnForegroundResume);
  const resetSearchFilter = useTheaterStore((s) => s.resetSearchFilter);
  const showToast = useTheaterStore((s) => s.showToast);

  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;

  // 탭/페이지 전환 시 이전 스크롤 위치가 남지 않도록 최상단으로 초기화
  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }, [location.pathname]);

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

  // 포그라운드 복귀(iOS appStateChange / 웹 visibilitychange), Android 뒤로가기, iOS dresscircle:// 딥링크 수신
  useEffect(() => {
    let active = true;
    let cleanupBack: (() => void) | undefined;
    let cleanupLifecycle: (() => void) | undefined;
    let cleanupDeepLink: (() => void) | undefined;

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

    void initAppUrlOpenListener((action) => {
      if (action.action === 'scan') {
        navigate('/?scan=1');
        return;
      }
      navigate(`/compose?mode=${action.mode}`, {
        state: { importText: action.text },
      });
    }).then((fn) => {
      if (active) cleanupDeepLink = fn;
      else fn();
    });

    return () => {
      active = false;
      cleanupBack?.();
      cleanupLifecycle?.();
      cleanupDeepLink?.();
    };
  }, [navigate, showToast, syncOnForegroundResume]);

  const isOnCompose = location.pathname.startsWith('/compose');
  const showAuthBanner =
    storageMode === 'google_drive' && syncStatus === 'auth_required';
  const showUnsyncedBanner =
    storageMode === 'google_drive' &&
    syncStatus !== 'syncing' &&
    syncStatus !== 'conflict' &&
    !showAuthBanner &&
    (syncStatus === 'offline_dirty' || hasUnsyncedChanges);

  const handleBrandRefresh = () => {
    resetSearchFilter();
    navigate('/', { state: { homeRefreshNonce: Date.now() } });
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    }
    if (storageMode !== 'google_drive') return;
    if (syncStatus === 'syncing' || syncStatus === 'conflict' || syncStatus === 'auth_required') {
      return;
    }
    if (hasUnsyncedChanges || syncStatus === 'offline_dirty') {
      void flushPendingChanges();
      return;
    }
    void pullFromRemote({ skipModifiedTimeCheck: true });
  };

  return (
    <div className="flex min-h-dvh bg-canvas text-primary">
      {/* Desktop Sidebar (>= lg, 240px) */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-[240px] lg:flex-col lg:border-r lg:border-subtle lg:bg-surface">
        <button
          type="button"
          onClick={handleBrandRefresh}
          aria-label="Dress Circle 메인으로 이동 및 새로고침"
          title="메인으로 이동 및 최신 데이터 새로고침"
          className="flex w-full items-center gap-3 border-b border-subtle px-5 py-5 text-left transition-colors hover:bg-elevated/60 active:opacity-80"
        >
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-velvet text-white shadow-sm">
            <Theater className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate font-serif text-base font-bold tracking-tight text-primary">
              Dress Circle
            </h1>
            <p className="tabular-nums text-[11px] text-secondary">관극 아카이브 · {reviewCount}편</p>
          </div>
        </button>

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
          <p className="font-serif font-semibold text-secondary">Dress Circle by JH</p>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[240px]">
        {/* Top Utility Header */}
        <header className="sticky top-0 z-20 border-b border-subtle bg-surface/90 backdrop-blur-md pt-safe">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 lg:px-6">
            <button
              type="button"
              onClick={handleBrandRefresh}
              aria-label="Dress Circle 메인으로 이동 및 새로고침"
              title="메인으로 이동 및 최신 데이터 새로고침"
              className="flex items-center gap-2.5 rounded-xl py-1 pr-1.5 text-left transition-opacity hover:opacity-85 active:opacity-70 lg:hidden"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-velvet text-white">
                <Theater className="h-4 w-4" />
              </div>
              <span className="font-serif text-sm font-bold tracking-tight text-primary">
                Dress Circle
              </span>
            </button>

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

              <button
                type="button"
                onClick={() => navigate('/?scan=1')}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-spotlight/35 bg-spotlight/10 text-spotlight transition-colors hover:bg-spotlight/20"
                aria-label="실물 티켓 스캔"
                title="실물 티켓 촬영 · 원근 크롭 · OCR"
              >
                <ScanLine className="h-4 w-4" />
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

        {/* 인증 만료 / 미동기화 변경사항 상단 액션 배너 */}
        {showAuthBanner && (
          <div
            role="alert"
            className="border-b border-status-warn/35 bg-status-warn/10 px-4 py-2 lg:px-6"
          >
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-status-warn">
                <KeyRound className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  구글 인증 만료
                  <span className="hidden sm:inline">
                    {' '}
                    · 동기화 및 미캐시 사진 로드를 위해 재인증이 필요합니다.
                  </span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  void reauthenticateGoogle().catch((err) => {
                    showToast(err instanceof Error ? err.message : '재인증 실패', 'danger');
                  });
                }}
                className="shrink-0 whitespace-nowrap rounded-lg bg-status-warn px-2.5 py-1 text-[11px] font-bold text-white hover:opacity-90"
              >
                구글 재인증
              </button>
            </div>
          </div>
        )}

        {showUnsyncedBanner && (
          <div
            role="status"
            className="border-b border-status-warn/30 bg-status-warn/10 px-4 py-2 lg:px-6"
          >
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-status-warn">
                <CloudOff className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  미동기화 변경사항 있음
                  <span className="hidden sm:inline">
                    {' '}
                    · 기기에 안전하게 저장되었으며 온라인 시 자동 반영됩니다.
                  </span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => void flushPendingChanges()}
                className="shrink-0 whitespace-nowrap rounded-lg border border-status-warn/40 bg-surface px-2.5 py-1 text-[11px] font-bold text-status-warn hover:bg-status-warn/15"
              >
                지금 동기화
              </button>
            </div>
          </div>
        )}

        {/* Page Content */}
        <main className="mx-auto w-full min-w-0 max-w-6xl flex-1 px-4 pt-4 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] lg:px-6 lg:py-6">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Safe-Area 4-Tab Nav */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 border-t border-subtle bg-surface/95 backdrop-blur-md pb-safe lg:hidden"
        aria-label="모바일 하단 메뉴"
      >
        <div className="grid h-16 grid-cols-4">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors ${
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
