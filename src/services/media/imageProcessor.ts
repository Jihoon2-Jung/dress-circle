export const REVIEW_PHOTO_MAX_DIM = 1024;
export const REVIEW_PHOTO_QUALITY = 0.84;

export interface ProcessedImageResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
}

export function computeScaledDimensions(
  width: number,
  height: number,
  maxDim: number = REVIEW_PHOTO_MAX_DIM,
): { width: number; height: number } {
  if (width <= 0 || height <= 0) {
    return { width: maxDim, height: maxDim };
  }
  const longest = Math.max(width, height);
  if (longest <= maxDim) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxDim / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function loadImageElement(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('이미지 파일을 읽을 수 없습니다.'));
    };
    img.src = url;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

/**
 * 관극 첨부 사진을 1024px WebP(미지원 브라우저는 JPEG 폴백)로 압축 변환한다.
 */
export async function compressReviewPhoto(file: Blob): Promise<ProcessedImageResult> {
  if (typeof document === 'undefined') {
    return {
      blob: file,
      mimeType: file.type || 'image/webp',
      extension: 'webp',
      width: REVIEW_PHOTO_MAX_DIM,
      height: REVIEW_PHOTO_MAX_DIM,
    };
  }

  let source: CanvasImageSource;
  let naturalWidth: number;
  let naturalHeight: number;
  let bitmapToClose: ImageBitmap | null = null;

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      bitmapToClose = bitmap;
      source = bitmap;
      naturalWidth = bitmap.width;
      naturalHeight = bitmap.height;
    } catch {
      const img = await loadImageElement(file);
      source = img;
      naturalWidth = img.naturalWidth || img.width;
      naturalHeight = img.naturalHeight || img.height;
    }
  } else {
    const img = await loadImageElement(file);
    source = img;
    naturalWidth = img.naturalWidth || img.width;
    naturalHeight = img.naturalHeight || img.height;
  }

  try {
    const scaled = computeScaledDimensions(naturalWidth, naturalHeight, REVIEW_PHOTO_MAX_DIM);
    const canvas = document.createElement('canvas');
    canvas.width = scaled.width;
    canvas.height = scaled.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('브라우저 캔버스 컨텍스트를 초기화할 수 없습니다.');
    }
    ctx.drawImage(source, 0, 0, scaled.width, scaled.height);

    let blob = await canvasToBlob(canvas, 'image/webp', REVIEW_PHOTO_QUALITY);
    let mimeType = 'image/webp';
    let extension = 'webp';

    if (!blob || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', REVIEW_PHOTO_QUALITY);
      mimeType = 'image/jpeg';
      extension = 'jpg';
    }

    if (!blob) {
      throw new Error('이미지 압축 변환에 실패했습니다.');
    }

    return {
      blob,
      mimeType,
      extension,
      width: scaled.width,
      height: scaled.height,
    };
  } finally {
    bitmapToClose?.close();
  }
}
