import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Columns2,
  Eye,
  EyeOff,
  Pencil,
  RotateCcw,
  Rows3,
  Undo2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeTextDiff,
  type DiffHunk,
  type DiffSegment,
  type HunkDecision,
  type MissingDetailItem,
  type TextDiffResult,
} from '@/services/diff/textDiff';

export interface TextDiffViewerProps {
  beforeText: string;
  afterText: string;
  beforeLabel?: string;
  afterLabel?: string;
  /** 티켓 출연진·공연장 등 원본 메모에 적혀 있다가 빠졌는지 우선 점검할 고유 키워드 */
  contextKeywords?: string[];
  /** true이면 문단별 [다듬은 글 채택] / [내 원문 유지] 토글 제공 */
  interactiveHunks?: boolean;
  hunkDecisions?: Record<string, HunkDecision>;
  onChangeHunkDecision?: (hunkId: string, decision: HunkDecision) => void;
  onResetHunkDecisions?: () => void;
  /** true이면 다듬은 글 직접 수정 편집기 제공 */
  editableAfter?: boolean;
  onChangeAfterText?: (next: string) => void;
  /** 외부에서 이미 계산한 결과를 공유하고 싶을 때 선택 전달 */
  precomputedDiff?: TextDiffResult;
  emptyAfterHint?: string;
}

type DiffViewLayout = 'split' | 'unified';

function renderBeforeSegments(segments: DiffSegment[]) {
  return segments.map((seg, idx) => {
    if (seg.op === 'insert') return null;
    if (seg.op === 'delete') {
      return (
        <del
          key={idx}
          className="rounded bg-status-danger/15 px-0.5 text-status-danger line-through decoration-status-danger/70"
        >
          {seg.text}
        </del>
      );
    }
    return <span key={idx}>{seg.text}</span>;
  });
}

function renderAfterSegments(segments: DiffSegment[]) {
  return segments.map((seg, idx) => {
    if (seg.op === 'delete') return null;
    if (seg.op === 'insert') {
      return (
        <ins
          key={idx}
          className="rounded bg-status-ok/15 px-0.5 font-medium text-status-ok no-underline"
        >
          {seg.text}
        </ins>
      );
    }
    return <span key={idx}>{seg.text}</span>;
  });
}

function renderUnifiedSegments(segments: DiffSegment[]) {
  return segments.map((seg, idx) => {
    if (seg.op === 'delete') {
      return (
        <del
          key={idx}
          className="rounded bg-status-danger/15 px-0.5 text-status-danger line-through decoration-status-danger/70"
        >
          {seg.text}
        </del>
      );
    }
    if (seg.op === 'insert') {
      return (
        <ins
          key={idx}
          className="rounded bg-status-ok/15 px-0.5 font-medium text-status-ok no-underline"
        >
          {seg.text}
        </ins>
      );
    }
    return <span key={idx}>{seg.text}</span>;
  });
}

const HUNK_KIND_META: Record<
  DiffHunk['kind'],
  { label: string; badgeClass: string; borderClass: string }
> = {
  equal: {
    label: '변화 없음',
    badgeClass: 'bg-elevated text-muted',
    borderClass: 'border-subtle',
  },
  modified: {
    label: '다듬어짐',
    badgeClass: 'bg-spotlight/15 text-spotlight',
    borderClass: 'border-spotlight/35',
  },
  added: {
    label: '새로 추가',
    badgeClass: 'bg-status-ok/15 text-status-ok',
    borderClass: 'border-status-ok/35',
  },
  removed: {
    label: '원문에서 빠짐',
    badgeClass: 'bg-status-danger/15 text-status-danger',
    borderClass: 'border-status-danger/35',
  },
};

export function TextDiffViewer({
  beforeText,
  afterText,
  beforeLabel = '원본 메모',
  afterLabel = '다듬은 글',
  contextKeywords,
  interactiveHunks = false,
  hunkDecisions = {},
  onChangeHunkDecision,
  onResetHunkDecisions,
  editableAfter = false,
  onChangeAfterText,
  precomputedDiff,
  emptyAfterHint = '다듬은 글을 붙여넣거나 앱 내 AI로 다듬으면 원본 메모와의 차이가 여기에 표시됩니다.',
}: TextDiffViewerProps) {
  const [layout, setLayout] = useState<DiffViewLayout>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 768 ? 'split' : 'unified',
  );
  const [changesOnly, setChangesOnly] = useState(false);
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Record<string, boolean>>({});
  const [activeChangeIdx, setActiveChangeIdx] = useState(0);
  const [editDrawerOpen, setEditDrawerOpen] = useState(false);

  const hunkRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const editorRef = useRef<HTMLTextAreaElement | null>(null);

  const diff = useMemo(
    () =>
      precomputedDiff ??
      computeTextDiff(beforeText, afterText, {
        contextKeywords,
      }),
    [precomputedDiff, beforeText, afterText, contextKeywords],
  );

  const changedHunks = useMemo(
    () => diff.hunks.filter((h) => h.kind !== 'equal'),
    [diff.hunks],
  );

  useEffect(() => {
    setActiveChangeIdx(0);
    setExpandedGroupKeys({});
  }, [beforeText, afterText]);

  const keptOriginalCount = useMemo(() => {
    if (!interactiveHunks) return 0;
    return changedHunks.filter((h) => (hunkDecisions[h.id] ?? 'after') === 'before').length;
  }, [interactiveHunks, changedHunks, hunkDecisions]);

  const jumpToChange = (delta: -1 | 1) => {
    if (changedHunks.length === 0) return;
    const nextIdx = (activeChangeIdx + delta + changedHunks.length) % changedHunks.length;
    setActiveChangeIdx(nextIdx);
    const target = changedHunks[nextIdx];
    const el = hunkRefs.current[target.id];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleRestoreMissingItem = (item: MissingDetailItem) => {
    if (!editableAfter || !onChangeAfterText) return;
    if (item.category === 'postscript') {
      const cleaned = item.snippet.replace(/…$/, '').trim();
      const base = afterText.trimEnd();
      const next = base ? `${base}\n${cleaned}` : cleaned;
      onChangeAfterText(next);
      return;
    }
    setEditDrawerOpen(true);
    window.setTimeout(() => {
      editorRef.current?.focus();
    }, 30);
  };

  // 변경만 보기 ON일 때 연속된 equal 문단 묶기
  const displayItems = useMemo(() => {
    type DisplayEntry =
      | { type: 'hunk'; hunk: DiffHunk }
      | { type: 'collapsed_equal'; key: string; hunks: DiffHunk[] };

    if (!changesOnly) {
      return diff.hunks.map<DisplayEntry>((hunk) => ({ type: 'hunk', hunk }));
    }

    const entries: DisplayEntry[] = [];
    let equalBuf: DiffHunk[] = [];
    const flushEqual = () => {
      if (equalBuf.length === 0) return;
      const key = `eq-${equalBuf[0].id}-${equalBuf[equalBuf.length - 1].id}`;
      if (expandedGroupKeys[key]) {
        for (const h of equalBuf) entries.push({ type: 'hunk', hunk: h });
      } else {
        entries.push({ type: 'collapsed_equal', key, hunks: equalBuf });
      }
      equalBuf = [];
    };

    for (const hunk of diff.hunks) {
      if (hunk.kind === 'equal') {
        equalBuf.push(hunk);
      } else {
        flushEqual();
        entries.push({ type: 'hunk', hunk });
      }
    }
    flushEqual();
    return entries;
  }, [diff.hunks, changesOnly, expandedGroupKeys]);

  const retentionBadgeClass =
    diff.stats.retentionRate >= 65
      ? 'bg-status-ok/15 text-status-ok'
      : diff.stats.retentionRate >= 35
        ? 'bg-spotlight/15 text-spotlight'
        : 'bg-status-warn/15 text-status-warn';

  const hasBefore = beforeText.trim().length > 0;
  const hasAfter = afterText.trim().length > 0;

  return (
    <div className="space-y-3" data-testid="text-diff-viewer">
      {/* 상단 통계 · 뷰 전환 · 변경 탐색 툴바 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-subtle bg-canvas/60 px-3 py-2">
        {/* 변화 요약 지표 */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
          <span
            className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 font-bold ${retentionBadgeClass}`}
          >
            원문 유지율 {diff.stats.retentionRate}%
          </span>
          <span className="inline-flex items-center whitespace-nowrap rounded-full bg-status-ok/10 px-2 py-0.5 font-semibold text-status-ok">
            +{diff.stats.addedChars.toLocaleString('ko-KR')}자
          </span>
          <span className="inline-flex items-center whitespace-nowrap rounded-full bg-status-danger/10 px-2 py-0.5 font-semibold text-status-danger">
            -{diff.stats.removedChars.toLocaleString('ko-KR')}자
          </span>
          <span className="whitespace-nowrap font-medium text-secondary">
            변경 {diff.stats.changedHunkCount}곳
          </span>
          {keptOriginalCount > 0 && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-velvet/10 px-2 py-0.5 font-bold text-velvet">
              원문 유지 {keptOriginalCount}곳
              {onResetHunkDecisions && (
                <button
                  type="button"
                  onClick={onResetHunkDecisions}
                  aria-label="문단 선택 초기화"
                  title="모두 다듬은 글로 되돌리기"
                  className="ml-0.5 rounded-full p-0.5 hover:bg-velvet/15"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                </button>
              )}
            </span>
          )}
        </div>

        {/* 보기 모드 · 필터 · 이전/다음 점프 */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="비교 보기 방식"
            className="inline-flex rounded-lg border border-subtle bg-surface p-0.5"
          >
            <button
              type="button"
              onClick={() => setLayout('split')}
              aria-pressed={layout === 'split'}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-bold transition-colors ${
                layout === 'split'
                  ? 'bg-velvet text-white'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <Columns2 className="h-3 w-3 shrink-0" />
              좌우
            </button>
            <button
              type="button"
              onClick={() => setLayout('unified')}
              aria-pressed={layout === 'unified'}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-bold transition-colors ${
                layout === 'unified'
                  ? 'bg-velvet text-white'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <Rows3 className="h-3 w-3 shrink-0" />
              통합
            </button>
          </div>

          <button
            type="button"
            onClick={() => setChangesOnly((v) => !v)}
            aria-pressed={changesOnly}
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-bold transition-colors ${
              changesOnly
                ? 'border-velvet/40 bg-velvet/10 text-velvet'
                : 'border-subtle bg-surface text-secondary hover:text-primary'
            }`}
          >
            {changesOnly ? (
              <Eye className="h-3 w-3 shrink-0" />
            ) : (
              <EyeOff className="h-3 w-3 shrink-0" />
            )}
            변경만
          </button>

          {changedHunks.length > 0 && (
            <div className="inline-flex items-center rounded-lg border border-subtle bg-surface p-0.5">
              <button
                type="button"
                onClick={() => jumpToChange(-1)}
                aria-label="이전 변경 위치로 이동"
                title="이전 변경"
                className="rounded-md p-1 text-secondary hover:bg-elevated hover:text-primary"
              >
                <ArrowUp className="h-3 w-3" />
              </button>
              <span className="px-1 text-[10px] font-bold tabular-nums text-muted">
                {Math.min(activeChangeIdx + 1, changedHunks.length)}/{changedHunks.length}
              </span>
              <button
                type="button"
                onClick={() => jumpToChange(1)}
                aria-label="다음 변경 위치로 이동"
                title="다음 변경"
                className="rounded-md p-1 text-secondary hover:bg-elevated hover:text-primary"
              >
                <ArrowDown className="h-3 w-3" />
              </button>
            </div>
          )}

          {editableAfter && onChangeAfterText && (
            <button
              type="button"
              onClick={() => setEditDrawerOpen((v) => !v)}
              aria-pressed={editDrawerOpen}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2 py-1 text-[11px] font-bold transition-colors ${
                editDrawerOpen
                  ? 'border-spotlight/50 bg-spotlight/15 text-spotlight'
                  : 'border-subtle bg-surface text-secondary hover:border-spotlight/40 hover:text-primary'
              }`}
            >
              <Pencil className="h-3 w-3 shrink-0" />
              직접 수정
            </button>
          )}
        </div>
      </div>

      {/* 누락 디테일 감지 경고 배너 */}
      {diff.missingItems.length > 0 && (
        <div
          role="status"
          className="space-y-2 rounded-xl border border-status-warn/35 bg-status-warn/10 px-3.5 py-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-1.5 font-bold text-status-warn">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              원본 메모에 있던 표현 {diff.missingItems.length}건이 다듬은 글에서 빠졌을 수 있습니다
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {diff.missingItems.map((item) => {
              const clickable = Boolean(editableAfter && onChangeAfterText);
              const content = (
                <>
                  <span className="font-bold text-status-warn">{item.label}</span>
                  <span className="text-primary">{item.snippet}</span>
                  {clickable && item.category === 'postscript' && (
                    <span className="rounded bg-status-warn/20 px-1 text-[10px] font-bold text-status-warn">
                      + 복원
                    </span>
                  )}
                </>
              );
              return clickable ? (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleRestoreMissingItem(item)}
                  title={
                    item.category === 'postscript'
                      ? '클릭해 다듬은 글 끝에 이 부록(+)을 다시 추가합니다'
                      : '클릭해 다듬은 글 직접 수정 창을 엽니다'
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-status-warn/30 bg-surface px-2 py-1 text-[11px] transition-colors hover:border-status-warn hover:bg-status-warn/5"
                >
                  {content}
                </button>
              ) : (
                <span
                  key={item.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-status-warn/30 bg-surface px-2 py-1 text-[11px]"
                >
                  {content}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {/* ③ 다듬은 글 실시간 직접 수정 편집기 */}
      {editableAfter && onChangeAfterText && editDrawerOpen && (
        <div className="space-y-1.5 rounded-xl border border-spotlight/40 bg-spotlight/5 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="diff-after-editor"
              className="text-xs font-bold text-primary"
            >
              다듬은 글 직접 수정 (수정 즉시 아래 비교 하이라이트가 실시간 갱신됩니다)
            </label>
            <button
              type="button"
              onClick={() => setEditDrawerOpen(false)}
              className="whitespace-nowrap rounded-lg border border-subtle bg-surface px-2 py-0.5 text-[11px] font-semibold text-secondary hover:text-primary"
            >
              편집기 접기
            </button>
          </div>
          <textarea
            ref={editorRef}
            id="diff-after-editor"
            aria-label="다듬은 글 직접 수정"
            rows={7}
            value={afterText}
            onChange={(e) => onChangeAfterText(e.target.value)}
            placeholder="다듬은 글을 수정하거나 붙여넣어 보세요."
            className="w-full resize-y rounded-xl border border-subtle bg-surface px-3 py-2.5 text-sm leading-[1.75] text-primary focus:border-velvet focus:outline-none"
          />
        </div>
      )}

      {/* 빈 상태 안내 */}
      {!hasAfter ? (
        <div className="rounded-xl border border-dashed border-subtle bg-canvas/50 px-4 py-8 text-center text-xs leading-relaxed text-secondary">
          {emptyAfterHint}
        </div>
      ) : !hasBefore ? (
        <div className="rounded-xl border border-subtle bg-canvas/50 px-4 py-4 text-xs text-secondary">
          <p className="font-bold text-primary">비교할 원본 메모가 비어 있습니다.</p>
          <p className="mt-1">
            다듬은 글 전체({diff.stats.afterChars.toLocaleString('ko-KR')}자)가 새 내용으로 표시됩니다.
          </p>
        </div>
      ) : null}

      {/* 동일함 안내 */}
      {hasBefore && hasAfter && diff.isIdentical && (
        <div className="flex items-center gap-2 rounded-xl border border-status-ok/35 bg-status-ok/10 px-3.5 py-2.5 text-xs font-semibold text-status-ok">
          <Check className="h-4 w-4 shrink-0" />
          원본 메모와 다듬은 글이 완전히 동일합니다.
        </div>
      )}

      {/* 본문 Diff 카드 리스트 */}
      {hasAfter && (
        <div className="space-y-2.5">
          {layout === 'split' && (
            <div className="hidden grid-cols-2 gap-3 px-1 text-[11px] font-bold text-secondary md:grid">
              <div className="flex items-center justify-between">
                <span>{beforeLabel}</span>
                <span className="font-normal tabular-nums text-muted">
                  {diff.stats.beforeChars.toLocaleString('ko-KR')}자
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>{afterLabel}</span>
                <span className="font-normal tabular-nums text-muted">
                  {diff.stats.afterChars.toLocaleString('ko-KR')}자
                </span>
              </div>
            </div>
          )}

          {displayItems.map((entry) => {
            if (entry.type === 'collapsed_equal') {
              return (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() =>
                    setExpandedGroupKeys((prev) => ({ ...prev, [entry.key]: true }))
                  }
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-subtle bg-elevated/40 px-3 py-2 text-[11px] font-semibold text-secondary transition-colors hover:border-velvet/35 hover:text-primary"
                >
                  ··· 변경 없는 {entry.hunks.length}문단 펼치기 ···
                </button>
              );
            }

            const { hunk } = entry;
            const meta = HUNK_KIND_META[hunk.kind];
            const decision: HunkDecision = hunkDecisions[hunk.id] ?? 'after';
            const isKeepingOriginal = interactiveHunks && hunk.kind !== 'equal' && decision === 'before';
            const activeHunk = changedHunks[activeChangeIdx];
            const isActiveJumpTarget = activeHunk?.id === hunk.id && changedHunks.length > 0;

            return (
              <div
                key={hunk.id}
                ref={(el) => {
                  hunkRefs.current[hunk.id] = el;
                }}
                data-hunk-id={hunk.id}
                data-hunk-kind={hunk.kind}
                className={`overflow-hidden rounded-xl border bg-surface transition-shadow ${
                  isKeepingOriginal ? 'border-velvet/45' : meta.borderClass
                } ${isActiveJumpTarget ? 'ring-2 ring-spotlight/45' : ''}`}
              >
                {/* 변경된 문단 상단 헤더 + ① 문단별 채택/원문 유지 토글 */}
                {hunk.kind !== 'equal' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-subtle/70 bg-canvas/50 px-3 py-1.5">
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <span
                        className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <span className="tabular-nums text-muted">
                        {hunk.beforeIndex !== null ? `원본 #${hunk.beforeIndex}` : '원본 없음'}
                        {' → '}
                        {hunk.afterIndex !== null ? `다듬기 #${hunk.afterIndex}` : '제외됨'}
                      </span>
                    </div>

                    {interactiveHunks && onChangeHunkDecision && (
                      <div
                        role="group"
                        aria-label={`문단 ${hunk.id} 채택 선택`}
                        className="inline-flex items-center rounded-lg border border-subtle bg-surface p-0.5"
                      >
                        <button
                          type="button"
                          onClick={() => onChangeHunkDecision(hunk.id, 'after')}
                          aria-pressed={decision === 'after'}
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold transition-colors ${
                            decision === 'after'
                              ? 'bg-status-ok/15 text-status-ok'
                              : 'text-secondary hover:text-primary'
                          }`}
                        >
                          <Check className="h-3 w-3 shrink-0" />
                          다듬은 글 채택
                        </button>
                        <button
                          type="button"
                          onClick={() => onChangeHunkDecision(hunk.id, 'before')}
                          aria-pressed={decision === 'before'}
                          className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-bold transition-colors ${
                            decision === 'before'
                              ? 'bg-velvet/15 text-velvet'
                              : 'text-secondary hover:text-primary'
                          }`}
                        >
                          <Undo2 className="h-3 w-3 shrink-0" />
                          내 원문 유지
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* 본문 렌더링: 좌우 나란히(split) vs 통합(unified) */}
                {layout === 'split' ? (
                  <div className="grid grid-cols-1 divide-y divide-subtle/70 md:grid-cols-2 md:divide-x md:divide-y-0">
                    {/* 왼쪽: 원본 메모 */}
                    <div
                      className={`px-3.5 py-2.5 text-sm leading-[1.75] transition-opacity ${
                        isKeepingOriginal
                          ? 'bg-velvet/5 text-primary'
                          : hunk.kind === 'added'
                            ? 'bg-elevated/35 text-muted'
                            : 'bg-surface text-primary'
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between text-[10px] font-bold text-muted md:hidden">
                        <span>{beforeLabel}</span>
                        {isKeepingOriginal && (
                          <span className="text-velvet">이 원문으로 반영</span>
                        )}
                      </div>
                      {hunk.before ? (
                        <p className="whitespace-pre-wrap break-words">
                          {renderBeforeSegments(hunk.segments)}
                        </p>
                      ) : (
                        <p className="text-xs italic text-muted">(원본 메모에 없던 문단)</p>
                      )}
                    </div>

                    {/* 오른쪽: 다듬은 글 */}
                    <div
                      className={`px-3.5 py-2.5 text-sm leading-[1.75] transition-opacity ${
                        isKeepingOriginal
                          ? 'bg-elevated/30 opacity-50'
                          : hunk.kind === 'removed'
                            ? 'bg-elevated/35 text-muted'
                            : 'bg-surface text-primary'
                      }`}
                    >
                      <div className="mb-1 flex items-center justify-between text-[10px] font-bold text-muted md:hidden">
                        <span>{afterLabel}</span>
                        {!isKeepingOriginal && hunk.kind !== 'equal' && (
                          <span className="text-status-ok">채택됨</span>
                        )}
                      </div>
                      {hunk.after ? (
                        <p className="whitespace-pre-wrap break-words">
                          {renderAfterSegments(hunk.segments)}
                        </p>
                      ) : (
                        <p className="text-xs italic text-muted">(다듬은 글에서 생략된 문단)</p>
                      )}
                    </div>
                  </div>
                ) : (
                  <div
                    className={`px-3.5 py-2.5 text-sm leading-[1.75] ${
                      isKeepingOriginal ? 'bg-velvet/5' : 'bg-surface'
                    }`}
                  >
                    {isKeepingOriginal ? (
                      <div className="space-y-1">
                        <p className="text-[11px] font-bold text-velvet">
                          내 원문 유지 선택됨 (반영 시 아래 원본 문장이 그대로 들어갑니다)
                        </p>
                        <p className="whitespace-pre-wrap break-words text-primary">
                          {hunk.before || '(원본 없음 — 이 추가 문단은 제외됩니다)'}
                        </p>
                      </div>
                    ) : (
                      <p className="whitespace-pre-wrap break-words text-primary">
                        {renderUnifiedSegments(hunk.segments)}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
