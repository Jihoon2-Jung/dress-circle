import { Cloud, FileUp, Sparkles, Theater, FlaskConical } from 'lucide-react';
import { useRef, useState } from 'react';
import { isAuthConfigured, isNativeAuth } from '@/services/auth/googleAuth';
import { useTheaterStore } from '@/store/useTheaterStore';
import { createEmptyTheaterDatabase, parseTheaterDatabase } from '@/types/validation';

function buildFictionalSampleDatabase() {
  const nowIso = new Date().toISOString();
  const base = createEmptyTheaterDatabase();
  return parseTheaterDatabase({
    ...base,
    reviews: [
      {
        id: 'sample-play-1',
        title: '밤의 항해자',
        watchedDate: '2026-10-18',
        personalCode: '12',
        showTime: '19:30',
        runtimeMin: 110,
        venue: '대학로극장 쿼드',
        selectionReason: '극단 시범, 가상의연출가 연출',
        oneLiner: '어둠 속에서 쏟아진 한 줄기 사광이 2막의 모든 서사를 뒤집었다.',
        critique: {
          directionAndScript:
            '1막에서는 차분한 대화극으로 인물의 균열을 쌓아 올리고, 2막 전환과 동시에 시간축을 비틀며 긴장감을 극대화한다.',
          acting:
            '두 주연 배우의 호흡과 침묵의 타이밍이 탁월했다. 특히 후반부 독백에서 발성이 객석 끝까지 또렷하게 꽂혔다.',
          stagecraft:
            '미니멀한 목재 경사 무대와 측면 사광 조명의 대비가 선명했다. 파도 소리를 절제한 음향 설계도 인상적이다.',
        },
        recommendation: '밀도 높은 2인극과 조명 연출을 즐기는 관객에게 추천한다.',
        recommendationStatus: 'recommended',
        postscripts: [
          '커튼콜 촬영이 가능해 마지막 조명 장면을 남겼다.',
          '객석 단차가 좋아 뒤쪽 열에서도 시야가 쾌적했다.',
        ],
        hashtags: ['밤의항해자', '대학로극장쿼드'],
        hideHashtagsOnCopy: false,
        internalThemes: ['조명연출', '2막전환', '2인극', '비극'],
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'sample-play-2',
        title: '밤의 항해자',
        watchedDate: '2026-11-02',
        personalCode: '14',
        showTime: '15:00',
        runtimeMin: 110,
        venue: '대학로극장 쿼드',
        selectionReason: '재관람, 다른 캐스트 비교',
        oneLiner: '두 번째 관람에서야 보였던 1막의 미세한 복선들.',
        critique: {
          directionAndScript:
            '결말을 알고 다시 보니 초반 소품 배치와 대사 리듬이 훨씬 치밀하게 읽혔다.',
          acting:
            '이번 회차는 감정을 누르는 해석이 강해 2막 폭발의 낙차가 더 크게 다가왔다.',
          stagecraft: '1열에서 보니 배우 표정과 미세한 그림자 변화까지 생생했다.',
        },
        recommendation: '초회 관람이 좋았다면 다른 자리에서 한 번 더 보길 권한다.',
        recommendationStatus: 'recommended',
        postscripts: ['재관람 할인 티켓 적용.'],
        hashtags: ['밤의항해자', '대학로극장쿼드'],
        hideHashtagsOnCopy: false,
        internalThemes: ['재관람', '조명연출', '2인극'],
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'sample-play-3',
        title: '유리 정원의 초대',
        watchedDate: '2026-08-21',
        personalCode: '8.5',
        showTime: '20:00',
        runtimeMin: 95,
        venue: '아르코예술극장 소극장',
        selectionReason: '신작 낭독 쇼케이스',
        oneLiner: '좋은 문제의식에 비해 무대 언어가 덜 여문 인상.',
        critique: {
          directionAndScript:
            '다루려는 주제는 흥미로웠지만 설명적인 대사가 반복되며 후반부 템포가 늘어졌다.',
          acting: '배우들의 에너지는 좋았으나 캐릭터 간 동선이 다소 산만했다.',
          stagecraft: '음향 밸런스가 대사를 덮는 구간이 몇 차례 아쉬웠다.',
        },
        recommendation: '본공연 각색을 거친 뒤 다시 만나보고 싶다.',
        recommendationStatus: 'not_recommended',
        postscripts: ['부정적 감상이 많아 인스타 복사 시 해시태그는 생략 처리.'],
        hashtags: ['유리정원의초대', '아르코예술극장소극장'],
        hideHashtagsOnCopy: true,
        internalThemes: ['쇼케이스', '대화극', '아쉬움'],
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
  });
}

export function OnboardingView() {
  const connectGoogleDrive = useTheaterStore((s) => s.connectGoogleDrive);
  const startLocalTestMode = useTheaterStore((s) => s.startLocalTestMode);
  const showToast = useTheaterStore((s) => s.showToast);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const googleReady = isAuthConfigured();
  const nativeAuth = isNativeAuth();

  const handleGoogleConnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await connectGoogleDrive();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Drive 연결에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const handleStartLocal = async (withSamples: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await startLocalTestMode(
        withSamples ? buildFictionalSampleDatabase() : createEmptyTheaterDatabase(),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '로컬 모드 시작에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportJsonFile = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const text = await file.text();
      const parsed = parseTheaterDatabase(JSON.parse(text));
      await startLocalTestMode(parsed);
      showToast(`${parsed.reviews.length}건의 관극 후기를 불러왔습니다.`, 'ok');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'JSON 파일 형식이 올바르지 않습니다.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 pt-[calc(2.5rem+env(safe-area-inset-top,0px))] pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))] text-primary">
      <div className="w-full max-w-lg space-y-6 rounded-3xl border border-subtle bg-surface p-6 shadow-card-hover sm:p-8">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-velvet text-white shadow-md">
            <Theater className="h-8 w-8" />
          </div>
          <h1 className="mt-4 font-serif text-2xl font-bold tracking-tight text-primary">
            JH Dress Circle
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-secondary">
            별점 없는 나만의 연극 관극 아카이브
            <br />
            9단 구조화 기록 · 1클릭 인스타 복사 · 맥락 추천 검색
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-status-danger/35 bg-status-danger/10 px-4 py-3 text-xs leading-relaxed text-status-danger">
            {error}
          </div>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={busy || !googleReady}
            onClick={() => void handleGoogleConnect()}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-velvet px-5 py-3.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-velvet-hover disabled:opacity-50"
          >
            <Cloud className="h-4 w-4" />
            Google Drive로 시작하기 (JH_Dress_Circle)
          </button>
          {!googleReady && (
            <p className="px-1 text-center text-[11px] text-muted">
              <code className="rounded bg-elevated px-1 py-0.5 font-mono text-[10px]">
                VITE_GOOGLE_CLIENT_ID
              </code>{' '}
              미설정 상태입니다. 로컬 테스트 모드로 모든 기능을 바로 체험할 수 있습니다.
            </p>
          )}

          <div className="grid gap-2.5 pt-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartLocal(true)}
              className="flex items-center justify-center gap-1.5 rounded-2xl border border-spotlight/40 bg-spotlight/10 px-4 py-3 text-xs font-bold text-spotlight transition-colors hover:bg-spotlight/20 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              샘플 3편으로 체험
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartLocal(false)}
              className="flex items-center justify-center gap-1.5 rounded-2xl border border-subtle bg-elevated px-4 py-3 text-xs font-bold text-primary transition-colors hover:bg-canvas disabled:opacity-50"
            >
              <FlaskConical className="h-4 w-4" />
              빈 로컬 DB로 시작
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-dashed border-subtle bg-canvas px-4 py-3 text-xs font-semibold text-secondary transition-colors hover:border-velvet/50 hover:text-primary disabled:opacity-50"
          >
            <FileUp className="h-4 w-4" />
            기존 theater_db.json 불러오기
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json,text/plain"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportJsonFile(file);
              e.target.value = '';
            }}
          />
        </div>

        <div className="rounded-2xl bg-elevated/60 p-3.5 text-[11px] leading-relaxed text-secondary">
          <p className="font-bold text-primary">서버 비용 0원 · 데이터 완전 소유</p>
          <p className="mt-1">
            모든 후기와 사진은 본인 Google Drive(
            <code className="rounded bg-surface px-1 py-0.5 font-mono text-[10px]">
              JH_Dress_Circle/
            </code>
            ) 및 {nativeAuth ? '기기 로컬 저장소' : '브라우저 IndexedDB'}에만 저장되며, Cloudflare Workers AI 프록시는 무상태로 벡터 계산만 수행합니다.
          </p>
        </div>
      </div>
    </div>
  );
}
