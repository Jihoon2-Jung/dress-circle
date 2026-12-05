import { X, ZoomIn, ZoomOut, ImageOff, KeyRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { usePhotoState } from '@/services/media/photoLoader';
import { registerModalLayer } from './BottomSheet';

interface PhotoLightboxProps {
  fileId: string | null;
  alt?: string;
  onClose: () => void;
}

export function PhotoLightbox({ fileId, alt = '관극 사진', onClose }: PhotoLightboxProps) {
  const { url, status } = usePhotoState(fileId);
  const latestOnCloseRef = useRef(onClose);
  latestOnCloseRef.current = onClose;
  const [scale, setScale] = useState(1);

  useEffect(() => {
    setScale(1);
  }, [fileId]);

  useEffect(() => {
    if (!fileId) return;
    return registerModalLayer(
      () => true,
      () => latestOnCloseRef.current(),
    );
  }, [fileId]);

  if (!fileId) return null;

  const toggleZoom = () => setScale((s) => (s > 1.2 ? 1 : 2.2));

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      onClick={() => onClose()}
    >
      <div
        className="absolute right-4 top-[calc(1rem+env(safe-area-inset-top,0px))] z-20 flex items-center gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={toggleZoom}
          className="rounded-full bg-black/60 p-2 text-white hover:bg-black/80"
          aria-label={scale > 1.2 ? '축소' : '확대'}
        >
          {scale > 1.2 ? <ZoomOut className="h-5 w-5" /> : <ZoomIn className="h-5 w-5" />}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="rounded-full bg-black/60 p-2 text-white hover:bg-black/80"
          aria-label="사진 닫기"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div
        className="flex max-h-[88dvh] max-w-[94vw] items-center justify-center overflow-auto"
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={toggleZoom}
      >
        {url ? (
          <img
            src={url}
            alt={alt}
            style={{ transform: `scale(${scale})`, transformOrigin: 'center center' }}
            className="max-h-[84dvh] max-w-[90vw] rounded-2xl object-contain shadow-2xl transition-transform duration-200"
          />
        ) : (
          <div className="flex max-w-xs flex-col items-center gap-2 rounded-2xl border border-subtle bg-surface px-6 py-5 text-center text-xs leading-relaxed text-secondary">
            {status === 'auth_required' ? (
              <KeyRound className="h-6 w-6 text-status-warn" />
            ) : (
              <ImageOff className="h-6 w-6 text-muted" />
            )}
            <span>
              {status === 'pending_bundle'
                ? '사진 번들이 아직 업로드되지 않았습니다. 설정에서 photo_bundle 폴더를 업로드해 주세요.'
                : status === 'auth_required'
                  ? '구글 토큰이 만료되어 Drive 원본 사진을 불러올 수 없습니다. 상단의 ‘토큰 만료 · 재인증’ 버튼을 눌러 주세요.'
                  : status === 'loading'
                    ? '사진을 불러오는 중입니다...'
                    : '사진을 불러올 수 없습니다. 네트워크 상태나 원본 파일을 확인해 주세요.'}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

interface ReviewPhotoThumbProps {
  fileId: string;
  alt?: string;
  sizeClass?: string;
  lazy?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
}

export function ReviewPhotoThumb({
  fileId,
  alt = '관극 사진',
  sizeClass = 'h-16 w-16',
  lazy = true,
  onClick,
  onRemove,
}: ReviewPhotoThumbProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(
    () => !lazy || typeof IntersectionObserver === 'undefined',
  );

  useEffect(() => {
    if (!lazy || inView || typeof IntersectionObserver === 'undefined') return;
    const node = containerRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [lazy, inView]);

  const { url, status } = usePhotoState(fileId, { enabled: inView });

  return (
    <div
      ref={containerRef}
      className={`relative shrink-0 overflow-hidden rounded-xl border border-subtle bg-elevated ${sizeClass}`}
    >
      {url ? (
        onClick ? (
          <button
            type="button"
            onClick={onClick}
            className="h-full w-full cursor-pointer overflow-hidden"
            title="클릭하여 확대"
          >
            <img src={url} alt={alt} className="h-full w-full object-cover" loading="lazy" />
          </button>
        ) : (
          <img src={url} alt={alt} className="h-full w-full object-cover" loading="lazy" />
        )
      ) : (
        <div
          className={`flex h-full w-full flex-col items-center justify-center gap-0.5 px-1 text-center text-[10px] leading-tight ${
            status === 'auth_required' ? 'font-semibold text-status-warn' : 'text-secondary'
          }`}
          title={
            status === 'auth_required'
              ? '구글 재인증 후 사진을 불러올 수 있습니다'
              : status === 'unavailable'
                ? '오프라인이거나 사진을 불러올 수 없습니다'
                : undefined
          }
        >
          {status === 'auth_required' && <KeyRound className="h-3.5 w-3.5" />}
          {status === 'unavailable' && <ImageOff className="h-3.5 w-3.5 text-muted" />}
          <span>
            {status === 'pending_bundle'
              ? '번들 대기'
              : status === 'auth_required'
                ? '재인증'
                : status === 'unavailable'
                  ? '미로드'
                  : '로딩'}
          </span>
        </div>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="absolute right-1 top-1 rounded-full bg-black/70 p-0.5 text-white hover:bg-black"
          aria-label="사진 제거"
          title="사진 제거"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
