import { Loader2, Search, Sparkles, X } from 'lucide-react';
import { compactText, isChoseongOnlyToken } from '@/services/search/hybridSearch';

interface HybridSearchBarProps {
  query: string;
  onQueryChange: (value: string) => void;
  onTriggerSemantic: () => void;
  semanticConfigured: boolean;
  semanticLoading: boolean;
  semanticActive: boolean;
  semanticError: string | null;
}

export function HybridSearchBar({
  query,
  onQueryChange,
  onTriggerSemantic,
  semanticConfigured,
  semanticLoading,
  semanticActive,
  semanticError,
}: HybridSearchBarProps) {
  const trimmed = query.trim();
  const isPureChoseong = trimmed.length > 0 && isChoseongOnlyToken(compactText(trimmed));

  return (
    <div className="space-y-2">
      <div className="relative flex items-center gap-2 rounded-2xl border border-subtle bg-surface px-3.5 py-2 shadow-card transition-colors focus-within:border-velvet/60">
        <Search className="h-4 w-4 shrink-0 text-secondary" />
        <input
          type="search"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && semanticConfigured && trimmed.length >= 2 && !isPureChoseong) {
              e.preventDefault();
              onTriggerSemantic();
            }
          }}
          placeholder="제목·초성(ㅈㅆㄱㅇ)·공연장·배우 또는 문장으로 맥락 검색..."
          aria-label="관극 후기 검색"
          className="w-full min-w-0 bg-transparent text-base text-primary placeholder:text-muted focus:outline-none sm:text-sm"
        />

        {query && (
          <button
            type="button"
            onClick={() => onQueryChange('')}
            className="rounded-full p-1 text-secondary hover:bg-elevated hover:text-primary"
            aria-label="검색어 지우기"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        {semanticConfigured && (
          <button
            type="button"
            disabled={semanticLoading || trimmed.length < 2 || isPureChoseong}
            onClick={onTriggerSemantic}
            className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold transition-colors disabled:opacity-45 ${
              semanticActive
                ? 'bg-spotlight/20 text-spotlight'
                : 'bg-elevated text-primary hover:bg-velvet hover:text-white'
            }`}
            title={
              isPureChoseong
                ? '초성 검색은 로컬 즉시 검색으로 처리됩니다'
                : 'Cloudflare Workers AI(bge-m3)로 맥락 유사도 검색 실행'
            }
          >
            {semanticLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">맥락으로 찾기</span>
          </button>
        )}
      </div>

      {/* 검색 상태 보조 안내 */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-secondary">
        <div className="flex items-center gap-2">
          {semanticLoading ? (
            <span className="inline-flex items-center gap-1 font-medium text-spotlight">
              <Loader2 className="h-3 w-3 animate-spin" />
              의미 맥락 벡터를 계산하는 중...
            </span>
          ) : semanticActive && query.trim().length >= 2 ? (
            <span className="inline-flex items-center gap-1 font-semibold text-spotlight">
              <Sparkles className="h-3 w-3" />
              키워드 + bge-m3 맥락 하이브리드 추천 활성
            </span>
          ) : semanticError ? (
            <span className="text-status-warn">
              맥락 검색 연결 지연 — 로컬 키워드 검색으로 표시 중 ({semanticError})
            </span>
          ) : isPureChoseong ? (
            <span>초성 검색은 로컬에서 0ms 즉시 매칭됩니다 (불필요한 AI 호출 생략)</span>
          ) : (
            <span>
              {semanticConfigured
                ? '입력 즉시 키워드(초성·띄어쓰기 무시) 매칭 · 2글자 이상 시 자동 맥락 결합'
                : '로컬 즉시 검색(초성·띄어쓰기 무시) · 설정에서 Workers AI 연결 시 맥락 추천 활성'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
