import { Capacitor } from '@capacitor/core';
import { useTheaterStore } from '@/store/useTheaterStore';

export interface PickPhotoOptions {
  /** 다중 선택 시 최대 장수 제한 (기본 10장) */
  limit?: number;
}

function extensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('heic')) return 'heic';
  return 'jpg';
}

function blobToFile(blob: Blob, index: number): File {
  const mime = blob.type || 'image/jpeg';
  const ext = extensionForMime(mime);
  const name = `theater_photo_${Date.now()}_${index + 1}.${ext}`;
  return new File([blob], name, { type: mime, lastModified: Date.now() });
}

/**
 * 웹/모바일 공용 다중 사진 선택 헬퍼 (앨범 전용)
 * - 네이티브: Capacitor Camera.chooseFromGallery()로 PHPickerViewController 다중 선택 + 1024px 1차 다운샘플링
 * - 웹: <input type="file" accept="image/*" multiple> (cancel/focus 누수 방어 포함)
 */
export async function pickImageFilesFromBrowser(
  multiple = true,
  options: PickPhotoOptions = {},
): Promise<File[]> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { Camera, MediaType, MediaTypeSelection } = await import('@capacitor/camera');
      const limit = multiple ? (options.limit ?? 10) : 1;
      const picked = await Camera.chooseFromGallery({
        mediaType: MediaTypeSelection.Photo,
        allowMultipleSelection: multiple,
        limit,
        targetWidth: 1024,
        targetHeight: 1024,
        quality: 92,
        correctOrientation: true,
      });

      const files: File[] = [];
      const items = picked.results ?? [];
      for (let i = 0; i < items.length; i += 1) {
        const item = items[i];
        if (!item) continue;
        if (item.type !== undefined && item.type !== MediaType.Photo) continue;
        const webPath = item.webPath ?? (item.uri ? Capacitor.convertFileSrc(item.uri) : undefined);
        if (!webPath) continue;
        const res = await fetch(webPath);
        if (!res.ok) continue;
        const blob = await res.blob();
        if (blob.type.startsWith('video/')) continue;
        files.push(blobToFile(blob, i));
      }
      return files;
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      const msg = err instanceof Error ? err.message : String(err ?? '');

      if (code === 'OS-PLUG-CAMR-0020' || /cancel/i.test(msg)) {
        return [];
      }

      const friendly =
        code === 'OS-PLUG-CAMR-0005' || /denied|permission/i.test(msg)
          ? '사진 라이브러리 접근 권한이 거부되었습니다. 기기 설정에서 사진 접근 권한을 허용해 주세요.'
          : `사진을 불러오지 못했습니다: ${msg || '알 수 없는 오류'}`;
      useTheaterStore.getState().showToast(friendly, 'danger');
      return [];
    }
  }

  if (typeof document === 'undefined') {
    return [];
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = multiple;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.opacity = '0';

    let settled = false;
    let focusTimerId: number | null = null;
    const supportsNativeCancel =
      'oncancel' in (input as unknown as Record<string, unknown>);

    const cleanup = (files: File[]) => {
      if (settled) return;
      settled = true;
      if (focusTimerId !== null) {
        window.clearTimeout(focusTimerId);
        focusTimerId = null;
      }
      window.removeEventListener('focus', handleWindowFocus);
      input.remove();
      resolve(files);
    };

    const handleChange = () => {
      cleanup(Array.from(input.files ?? []));
    };

    const handleCancel = () => {
      cleanup([]);
    };

    const handleWindowFocus = () => {
      if (supportsNativeCancel) return;
      if (focusTimerId !== null) window.clearTimeout(focusTimerId);
      focusTimerId = window.setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          cleanup([]);
        }
      }, 3000);
    };

    input.addEventListener('change', handleChange, { once: true });
    input.addEventListener('cancel', handleCancel, { once: true });
    if (!supportsNativeCancel) {
      window.addEventListener('focus', handleWindowFocus, { once: true });
    }

    document.body.appendChild(input);
    input.click();
  });
}

export const pickReviewPhotos = pickImageFilesFromBrowser;

export type TicketImageSource = 'camera' | 'gallery' | 'prompt';

/**
 * 티켓 스캔·크롭용 단일 사진 촬영 또는 앨범 선택 헬퍼
 * - 네이티브(iOS/Android): Capacitor Camera 8.1+ 정식 API(`takePhoto` / `chooseFromGallery`, 크롭 전 원본 화질 확보를 위해 2048px 수신)
 * - 웹: camera 지정 시 capture="environment" 적용, gallery는 일반 파일 선택
 */
export async function pickTicketImage(source: TicketImageSource = 'prompt'): Promise<File | null> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { Camera, CameraDirection, MediaType, MediaTypeSelection } = await import(
        '@capacitor/camera'
      );

      let webPath: string | undefined;
      if (source === 'camera') {
        const photo = await Camera.takePhoto({
          quality: 92,
          targetWidth: 2048,
          targetHeight: 2048,
          correctOrientation: true,
          saveToGallery: false,
          cameraDirection: CameraDirection.Rear,
          editable: 'no',
        });
        if (photo.type !== undefined && photo.type !== MediaType.Photo) return null;
        webPath = photo.webPath ?? (photo.uri ? Capacitor.convertFileSrc(photo.uri) : undefined);
      } else {
        const picked = await Camera.chooseFromGallery({
          mediaType: MediaTypeSelection.Photo,
          allowMultipleSelection: false,
          limit: 1,
          targetWidth: 2048,
          targetHeight: 2048,
          quality: 92,
          correctOrientation: true,
        });
        const first = picked.results?.[0];
        if (!first) return null;
        if (first.type !== undefined && first.type !== MediaType.Photo) return null;
        webPath = first.webPath ?? (first.uri ? Capacitor.convertFileSrc(first.uri) : undefined);
      }

      if (!webPath) return null;
      const res = await fetch(webPath);
      if (!res.ok) return null;
      const blob = await res.blob();
      if (blob.type.startsWith('video/')) return null;
      return blobToFile(blob, 0);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      const msg = err instanceof Error ? err.message : String(err ?? '');
      if (code === 'OS-PLUG-CAMR-0020' || /cancel/i.test(msg)) {
        return null;
      }
      const friendly =
        code === 'OS-PLUG-CAMR-0005' || /denied|permission/i.test(msg)
          ? '카메라 또는 사진 라이브러리 접근 권한이 거부되었습니다. 기기 설정에서 권한을 허용해 주세요.'
          : `티켓 사진을 불러오지 못했습니다: ${msg || '알 수 없는 오류'}`;
      useTheaterStore.getState().showToast(friendly, 'danger');
      return null;
    }
  }

  if (typeof document === 'undefined') {
    return null;
  }

  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = false;
    if (source === 'camera') {
      input.setAttribute('capture', 'environment');
    }
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.opacity = '0';

    let settled = false;
    let focusTimerId: number | null = null;
    const supportsNativeCancel =
      'oncancel' in (input as unknown as Record<string, unknown>);

    const cleanup = (file: File | null) => {
      if (settled) return;
      settled = true;
      if (focusTimerId !== null) {
        window.clearTimeout(focusTimerId);
        focusTimerId = null;
      }
      window.removeEventListener('focus', handleWindowFocus);
      input.remove();
      resolve(file);
    };

    const handleChange = () => {
      cleanup(input.files?.[0] ?? null);
    };

    const handleCancel = () => {
      cleanup(null);
    };

    const handleWindowFocus = () => {
      if (supportsNativeCancel) return;
      if (focusTimerId !== null) window.clearTimeout(focusTimerId);
      focusTimerId = window.setTimeout(() => {
        if (!settled && (!input.files || input.files.length === 0)) {
          cleanup(null);
        }
      }, 3000);
    };

    input.addEventListener('change', handleChange, { once: true });
    input.addEventListener('cancel', handleCancel, { once: true });
    if (!supportsNativeCancel) {
      window.addEventListener('focus', handleWindowFocus, { once: true });
    }

    document.body.appendChild(input);
    input.click();
  });
}
