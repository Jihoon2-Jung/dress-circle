import { ChevronLeft, ChevronRight, GripVertical, Star } from 'lucide-react';
import { useState, type DragEvent } from 'react';
import { ReviewPhotoThumb } from './PhotoLightbox';

export function reorderPhotoIds(
  photoIds: string[],
  fromIndex: number,
  toIndex: number,
): string[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= photoIds.length ||
    toIndex >= photoIds.length
  ) {
    return photoIds;
  }
  const next = [...photoIds];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function promotePhotoToCover(photoIds: string[], index: number): string[] {
  return reorderPhotoIds(photoIds, index, 0);
}

interface SortablePhotoGridProps {
  photoFileIds: string[];
  altPrefix?: string;
  disabled?: boolean;
  onReorder: (nextIds: string[]) => void;
  onOpenLightbox?: (fileId: string) => void;
  onRemove?: (fileId: string) => void;
}

export function SortablePhotoGrid({
  photoFileIds,
  altPrefix = '첨부 사진',
  disabled = false,
  onReorder,
  onOpenLightbox,
  onRemove,
}: SortablePhotoGridProps) {
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const canReorder = !disabled && photoFileIds.length >= 2;

  const handleDragStart = (index: number, e: DragEvent<HTMLDivElement>) => {
    if (!canReorder) return;
    setDraggingIndex(index);
    setDragOverIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', String(index));
    } catch {
      // ignore in restricted environments
    }
  };

  const handleDragOver = (index: number, e: DragEvent<HTMLDivElement>) => {
    if (!canReorder) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  };

  const handleDrop = (targetIndex: number, e: DragEvent<HTMLDivElement>) => {
    if (!canReorder) return;
    e.preventDefault();
    let sourceIndex = draggingIndex;
    if (sourceIndex === null) {
      const raw = e.dataTransfer?.getData('text/plain');
      const parsed = raw ? Number(raw) : Number.NaN;
      if (Number.isInteger(parsed)) {
        sourceIndex = parsed;
      }
    }
    setDraggingIndex(null);
    setDragOverIndex(null);
    if (sourceIndex === null || sourceIndex === targetIndex) return;
    onReorder(reorderPhotoIds(photoFileIds, sourceIndex, targetIndex));
  };

  const handleDragEnd = () => {
    setDraggingIndex(null);
    setDragOverIndex(null);
  };

  if (photoFileIds.length === 0) return null;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap gap-2.5" data-testid="sortable-photo-grid">
        {photoFileIds.map((fid, idx) => {
          const isCover = idx === 0;
          const isDragging = draggingIndex === idx;
          const isDropTarget = dragOverIndex === idx && draggingIndex !== null && draggingIndex !== idx;

          return (
            <div
              key={fid}
              data-testid={`sortable-photo-item-${idx}`}
              data-file-id={fid}
              draggable={canReorder}
              onDragStart={(e) => handleDragStart(idx, e)}
              onDragOver={(e) => handleDragOver(idx, e)}
              onDrop={(e) => handleDrop(idx, e)}
              onDragEnd={handleDragEnd}
              className={`flex w-[114px] flex-col items-center gap-1.5 rounded-2xl border p-1.5 transition-all ${
                isDropTarget
                  ? 'scale-[1.03] border-velvet bg-velvet/10 ring-2 ring-velvet/40'
                  : isCover
                    ? 'border-velvet/35 bg-velvet/[0.04]'
                    : 'border-subtle bg-elevated/40'
              } ${isDragging ? 'opacity-45' : 'opacity-100'} ${canReorder ? 'cursor-grab active:cursor-grabbing' : ''}`}
            >
              <ReviewPhotoThumb
                fileId={fid}
                alt={`${altPrefix} ${idx + 1}`}
                sizeClass="h-[96px] w-[100px]"
                badge={isCover ? '대표' : String(idx + 1)}
                badgeTone={isCover ? 'velvet' : 'neutral'}
                onClick={onOpenLightbox ? () => onOpenLightbox(fid) : undefined}
                onRemove={onRemove ? () => onRemove(fid) : undefined}
              />

              {photoFileIds.length >= 2 && (
                <div className="flex w-full items-center justify-between gap-1">
                  <button
                    type="button"
                    disabled={disabled || idx === 0}
                    onClick={() => onReorder(reorderPhotoIds(photoFileIds, idx, idx - 1))}
                    aria-label={`사진 ${idx + 1} 이전으로 이동`}
                    title="앞으로 이동"
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-subtle bg-surface text-secondary transition-colors hover:border-velvet/40 hover:text-primary disabled:opacity-30"
                  >
                    <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
                  </button>

                  {isCover ? (
                    <span
                      className="inline-flex min-w-0 flex-1 items-center justify-center gap-0.5 whitespace-nowrap text-[10px] font-bold leading-none text-velvet"
                      title="목록 대표 이미지"
                    >
                      <GripVertical className="h-3 w-3 shrink-0 opacity-50" />
                      <span>대표</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onReorder(promotePhotoToCover(photoFileIds, idx))}
                      aria-label={`사진 ${idx + 1} 대표로 설정`}
                      title="첫 번째 대표 사진으로 지정"
                      className="inline-flex h-6 min-w-0 flex-1 items-center justify-center gap-0.5 whitespace-nowrap rounded-lg border border-subtle bg-surface px-1 text-[10px] font-bold leading-none text-secondary transition-colors hover:border-velvet/40 hover:text-velvet disabled:opacity-30"
                    >
                      <Star className="h-2.5 w-2.5 shrink-0" />
                      <span>대표</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={disabled || idx === photoFileIds.length - 1}
                    onClick={() => onReorder(reorderPhotoIds(photoFileIds, idx, idx + 1))}
                    aria-label={`사진 ${idx + 1} 다음으로 이동`}
                    title="뒤로 이동"
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-subtle bg-surface text-secondary transition-colors hover:border-velvet/40 hover:text-primary disabled:opacity-30"
                  >
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {photoFileIds.length >= 2 && (
        <p className="text-[11px] text-muted">
          첫 번째 사진이 목록 대표 이미지로 표시됩니다. 화살표·대표 버튼이나 드래그로 순서를 바꿀 수 있습니다.
        </p>
      )}
    </div>
  );
}
