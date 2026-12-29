/**
 * JH Dress Circle — 순수 Canvas 4꼭짓점 원근 보정(Perspective Homography) & 티켓 화질 보정 엔진
 *
 * 특징:
 * - OpenCV WASM 등 무거운 외부 라이브러리 없이 순수 TypeScript + Canvas 2D로 동작.
 * - 8×8 가우스 소거법으로 역투영 행렬을 계산하고 바이리니어 보간으로 글자 윤곽을 또렷하게 복원.
 * - 어두운 로비 조명·감열지 티켓·컬러 포토티켓에 맞춘 3종 필터('original' | 'vivid' | 'scan') 지원.
 */

export interface Point2D {
  /** 정규화 X 좌표 (0..1) */
  x: number;
  /** 정규화 Y 좌표 (0..1) */
  y: number;
}

/** 시계 방향 4꼭짓점: [좌상(TL), 우상(TR), 우하(BR), 좌하(BL)] */
export type QuadPoints = [Point2D, Point2D, Point2D, Point2D];

export type TicketAspectPreset = 'auto' | 'landscape' | 'portrait' | 'photo_ticket';
export type TicketFilterMode = 'original' | 'vivid' | 'scan';

export interface TicketWarpOptions {
  aspectPreset: TicketAspectPreset;
  filter: TicketFilterMode;
  maxDim?: number;
}

export interface ProcessedTicketImage {
  blob: Blob;
  file: File;
  mimeType: 'image/webp' | 'image/jpeg';
  base64Data: string;
  dataUrl: string;
  width: number;
  height: number;
}

export const DEFAULT_TICKET_QUAD: QuadPoints = [
  { x: 0.08, y: 0.08 },
  { x: 0.92, y: 0.08 },
  { x: 0.92, y: 0.92 },
  { x: 0.08, y: 0.92 },
];

export const TICKET_OUTPUT_MAX_DIM = 1024;
export const TICKET_OUTPUT_QUALITY = 0.86;

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function clampPoint(pt: Point2D): Point2D {
  return { x: clamp01(pt.x), y: clamp01(pt.y) };
}

/**
 * 4꼭짓점이 자기 교차 없는 볼록 사각형(시계 방향)인지 검증한다.
 */
export function isConvexQuad(quad: QuadPoints): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const p0 = quad[i];
    const p1 = quad[(i + 1) % 4];
    const p2 = quad[(i + 2) % 4];
    const cross = (p1.x - p0.x) * (p2.y - p1.y) - (p1.y - p0.y) * (p2.x - p1.x);
    if (Math.abs(cross) < 1e-6) return false;
    const curSign = cross > 0 ? 1 : -1;
    if (sign === 0) sign = curSign;
    else if (sign !== curSign) return false;
  }
  return true;
}

/**
 * 이미지를 시계 방향 90도 회전할 때 정규화 4꼭짓점 좌표도 동일하게 회전·재정렬한다.
 */
export function rotateQuad90CW(quad: QuadPoints): QuadPoints {
  // (x, y) -> (1 - y, x), 새 순서: 기존 BL이 새 TL이 됨
  const rotated = quad.map((p) => ({ x: clamp01(1 - p.y), y: clamp01(p.x) }));
  return [rotated[3], rotated[0], rotated[1], rotated[2]];
}

/**
 * 부분 피벗팅 가우스 소거법으로 Ax = b (8×8 선형 방정식)를 푼다.
 */
export function solveLinearSystem8x8(matrix: number[][], rhs: number[]): number[] | null {
  const n = 8;
  const a = matrix.map((row, i) => [...row, rhs[i]]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let maxAbs = Math.abs(a[col][col]);
    for (let row = col + 1; row < n; row += 1) {
      const v = Math.abs(a[row][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = row;
      }
    }
    if (maxAbs < 1e-10) return null;

    if (pivotRow !== col) {
      [a[col], a[pivotRow]] = [a[pivotRow], a[col]];
    }

    const pivot = a[col][col];
    for (let j = col; j <= n; j += 1) {
      a[col][j] /= pivot;
    }

    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j += 1) {
        a[row][j] -= factor * a[col][j];
      }
    }
  }

  return a.map((row) => row[n]);
}

/**
 * 4쌍의 대응점(from -> to)으로부터 3×3 투영 변환(Homography) 행렬 [h0..h7, 1]을 계산한다.
 */
export function computeHomographyMatrix(
  from: [Point2D, Point2D, Point2D, Point2D],
  to: [Point2D, Point2D, Point2D, Point2D],
): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i += 1) {
    const { x, y } = from[i];
    const { x: u, y: v } = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const h = solveLinearSystem8x8(A, b);
  if (!h) return null;
  return [...h, 1];
}

export function applyHomography(H: number[], x: number, y: number): Point2D {
  const denom = H[6] * x + H[7] * y + H[8];
  if (Math.abs(denom) < 1e-10) return { x: 0, y: 0 };
  return {
    x: (H[0] * x + H[1] * y + H[2]) / denom,
    y: (H[3] * x + H[4] * y + H[5]) / denom,
  };
}

/**
 * 선택된 4꼭짓점과 비율 프리셋으로부터 반듯하게 펴진 티켓의 출력 해상도를 계산한다.
 */
export function estimateTicketOutputSize(
  quad: QuadPoints,
  srcWidth: number,
  srcHeight: number,
  aspectPreset: TicketAspectPreset,
  maxDim: number = TICKET_OUTPUT_MAX_DIM,
): { width: number; height: number } {
  let aspect: number;
  if (aspectPreset === 'landscape') {
    aspect = 2.05;
  } else if (aspectPreset === 'portrait') {
    aspect = 0.5;
  } else if (aspectPreset === 'photo_ticket') {
    aspect = 2 / 3;
  } else {
    const px = quad.map((p) => ({ x: p.x * srcWidth, y: p.y * srcHeight }));
    const topW = Math.hypot(px[1].x - px[0].x, px[1].y - px[0].y);
    const botW = Math.hypot(px[2].x - px[3].x, px[2].y - px[3].y);
    const leftH = Math.hypot(px[3].x - px[0].x, px[3].y - px[0].y);
    const rightH = Math.hypot(px[2].x - px[1].x, px[2].y - px[1].y);
    const avgW = Math.max(1, (topW + botW) / 2);
    const avgH = Math.max(1, (leftH + rightH) / 2);
    aspect = Math.max(0.28, Math.min(3.6, avgW / avgH));
  }

  if (aspect >= 1) {
    const width = Math.round(maxDim);
    const height = Math.max(64, Math.round(maxDim / aspect));
    return { width, height };
  }
  const height = Math.round(maxDim);
  const width = Math.max(64, Math.round(maxDim * aspect));
  return { width, height };
}

/**
 * 축소된 이미지 픽셀에서 외곽 대비(Sobel gradient)가 집중된 직사각형 경계를 추정해
 * 초기 티켓 4꼭짓점을 제안한다. 배경이 복잡하거나 신뢰도가 낮으면 안전한 기본 여백 사각형을 반환한다.
 */
export function detectInitialTicketQuad(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): QuadPoints {
  if (width < 24 || height < 24 || pixels.length < width * height * 4) {
    return DEFAULT_TICKET_QUAD.map((p) => ({ ...p })) as QuadPoints;
  }

  // 1. 그레이스케일 변환 + 테두리 평균 밝기 샘플링
  const gray = new Float32Array(width * height);
  let borderSum = 0;
  let borderCount = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const lum = 0.299 * pixels[idx] + 0.587 * pixels[idx + 1] + 0.114 * pixels[idx + 2];
      gray[y * width + x] = lum;
      if (x < 3 || x >= width - 3 || y < 3 || y >= height - 3) {
        borderSum += lum;
        borderCount += 1;
      }
    }
  }
  const borderAvg = borderCount > 0 ? borderSum / borderCount : 128;

  // 2. Sobel 에지 + 배경 대비 점수 맵으로 전경 바운딩 4극점 탐색
  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;
  let tl: Point2D = { x: width * 0.08, y: height * 0.08 };
  let br: Point2D = { x: width * 0.92, y: height * 0.92 };
  let tr: Point2D = { x: width * 0.92, y: height * 0.08 };
  let bl: Point2D = { x: width * 0.08, y: height * 0.92 };

  let strongEdgeCount = 0;
  const marginX = Math.max(2, Math.floor(width * 0.02));
  const marginY = Math.max(2, Math.floor(height * 0.02));

  for (let y = marginY; y < height - marginY; y += 1) {
    for (let x = marginX; x < width - marginX; x += 1) {
      const gx =
        -gray[(y - 1) * width + (x - 1)] +
        gray[(y - 1) * width + (x + 1)] -
        2 * gray[y * width + (x - 1)] +
        2 * gray[y * width + (x + 1)] -
        gray[(y + 1) * width + (x - 1)] +
        gray[(y + 1) * width + (x + 1)];
      const gy =
        -gray[(y - 1) * width + (x - 1)] -
        2 * gray[(y - 1) * width + x] -
        gray[(y - 1) * width + (x + 1)] +
        gray[(y + 1) * width + (x - 1)] +
        2 * gray[(y + 1) * width + x] +
        gray[(y + 1) * width + (x + 1)];
      const mag = Math.abs(gx) + Math.abs(gy);
      const contrastFromBorder = Math.abs(gray[y * width + x] - borderAvg);

      if (mag > 125 || (mag > 70 && contrastFromBorder > 32)) {
        strongEdgeCount += 1;
        const s = x + y;
        const d = x - y;
        if (s < minSum) {
          minSum = s;
          tl = { x, y };
        }
        if (s > maxSum) {
          maxSum = s;
          br = { x, y };
        }
        if (d > maxDiff) {
          maxDiff = d;
          tr = { x, y };
        }
        if (d < minDiff) {
          minDiff = d;
          bl = { x, y };
        }
      }
    }
  }

  const totalInner = (width - marginX * 2) * (height - marginY * 2);
  if (strongEdgeCount < Math.max(25, totalInner * 0.004)) {
    return DEFAULT_TICKET_QUAD.map((p) => ({ ...p })) as QuadPoints;
  }

  const cand: QuadPoints = [
    clampPoint({ x: tl.x / width, y: tl.y / height }),
    clampPoint({ x: tr.x / width, y: tr.y / height }),
    clampPoint({ x: br.x / width, y: br.y / height }),
    clampPoint({ x: bl.x / width, y: bl.y / height }),
  ];

  // 사각형 면적 검증 (Shoelace 공식): 전체의 12% 미만 또는 94% 초과면 기본 여백으로 안전 폴백
  let area2 = 0;
  for (let i = 0; i < 4; i += 1) {
    const p1 = cand[i];
    const p2 = cand[(i + 1) % 4];
    area2 += p1.x * p2.y - p2.x * p1.y;
  }
  const area = Math.abs(area2) * 0.5;
  if (!isConvexQuad(cand) || area < 0.12 || area > 0.94) {
    return DEFAULT_TICKET_QUAD.map((p) => ({ ...p })) as QuadPoints;
  }

  return cand;
}

/**
 * 티켓 화질·조명 보정 필터 (인플레이스 RGBA 처리)
 * - original: 원본 색감 유지 (포토티켓·일러스트 추천)
 * - vivid: 백분위 화이트밸런스 + 어두운 로비 조명 그림자 보정 + 은은한 대비 강화
 * - scan: 종이 배경 밝기 상향 + 글자 대비 강조 (감열지·영수증형 티켓 최적)
 */
export function applyTicketFilterPixels(
  data: Uint8ClampedArray,
  filter: TicketFilterMode,
): void {
  if (filter === 'original') return;

  const pixelCount = Math.floor(data.length / 4);
  if (pixelCount === 0) return;

  // 2% ~ 98% 백분위 밝기 샘플링 (히스토그램 기반 O(N))
  const hist = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    hist[Math.max(0, Math.min(255, lum))] += 1;
  }

  const lowTarget = Math.floor(pixelCount * (filter === 'scan' ? 0.03 : 0.015));
  const highTarget = Math.floor(pixelCount * (filter === 'scan' ? 0.92 : 0.985));

  let acc = 0;
  let lowVal = 0;
  let highVal = 255;
  for (let b = 0; b < 256; b += 1) {
    acc += hist[b];
    if (acc >= lowTarget) {
      lowVal = b;
      break;
    }
  }
  acc = 0;
  for (let b = 0; b < 256; b += 1) {
    acc += hist[b];
    if (acc >= highTarget) {
      highVal = b;
      break;
    }
  }

  const span = Math.max(32, highVal - lowVal);
  const gamma = filter === 'scan' ? 0.86 : 0.93;
  const contrast = filter === 'scan' ? 1.24 : 1.09;

  // LUT(256)로 고속 변환
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v += 1) {
    let norm = (v - lowVal) / span;
    norm = Math.max(0, Math.min(1, norm));
    norm = Math.pow(norm, gamma);
    norm = (norm - 0.5) * contrast + 0.5;
    lut[v] = Math.max(0, Math.min(255, Math.round(norm * 255)));
  }

  if (filter === 'vivid') {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = lut[data[i]];
      data[i + 1] = lut[data[i + 1]];
      data[i + 2] = lut[data[i + 2]];
    }
    return;
  }

  // 'scan': 채도를 약간 낮춰 종이 누런빛/그림자를 정리하고 글씨를 선명하게 강조
  for (let i = 0; i < data.length; i += 4) {
    const r = lut[data[i]];
    const g = lut[data[i + 1]];
    const b = lut[data[i + 2]];
    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = 0.45;
    const lift = gray > 190 ? 12 : 0;
    data[i] = Math.max(0, Math.min(255, Math.round(gray + (r - gray) * sat + lift)));
    data[i + 1] = Math.max(0, Math.min(255, Math.round(gray + (g - gray) * sat + lift)));
    data[i + 2] = Math.max(0, Math.min(255, Math.round(gray + (b - gray) * sat + lift)));
  }
}

/**
 * 이미지 파일(Blob)을 로드해 지정된 회전(0/90/180/270)이 적용된 작업용 Canvas를 생성한다.
 */
export async function loadOrientedTicketCanvas(
  file: Blob,
  maxWorkingDim = 1800,
): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('티켓 이미지 파일을 열 수 없습니다.'));
      el.src = url;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxWorkingDim / Math.max(1, natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('브라우저 캔버스를 초기화할 수 없습니다.');
    ctx.drawImage(img, 0, 0, w, h);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * 작업용 Canvas를 시계 방향 90도 회전한 새 Canvas로 반환한다.
 */
export function rotateCanvas90CW(src: HTMLCanvasElement): HTMLCanvasElement {
  const dst = document.createElement('canvas');
  dst.width = src.height;
  dst.height = src.width;
  const ctx = dst.getContext('2d');
  if (!ctx) return src;
  ctx.translate(dst.width / 2, dst.height / 2);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return dst;
}

/**
 * 작업용 Canvas에서 저해상도 썸네일을 추출해 초기 4꼭짓점 경계를 자동 추정한다.
 */
export function autoDetectQuadFromCanvas(srcCanvas: HTMLCanvasElement): QuadPoints {
  const probeMax = 240;
  const scale = Math.min(1, probeMax / Math.max(1, srcCanvas.width, srcCanvas.height));
  const w = Math.max(24, Math.round(srcCanvas.width * scale));
  const h = Math.max(24, Math.round(srcCanvas.height * scale));
  const probe = document.createElement('canvas');
  probe.width = w;
  probe.height = h;
  const ctx = probe.getContext('2d');
  if (!ctx) return DEFAULT_TICKET_QUAD.map((p) => ({ ...p })) as QuadPoints;
  ctx.drawImage(srcCanvas, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  return detectInitialTicketQuad(imgData.data, w, h);
}

/**
 * 4꼭짓점 역투영 호모그래피 + 바이리니어 보간으로 반듯하게 펴진 티켓 Canvas를 생성한다.
 */
export function warpTicketCanvas(
  srcCanvas: HTMLCanvasElement,
  quad: QuadPoints,
  options: TicketWarpOptions,
): HTMLCanvasElement {
  const srcW = srcCanvas.width;
  const srcH = srcCanvas.height;
  const maxDim = options.maxDim ?? TICKET_OUTPUT_MAX_DIM;
  const { width: outW, height: outH } = estimateTicketOutputSize(
    quad,
    srcW,
    srcH,
    options.aspectPreset,
    maxDim,
  );

  const srcCtx = srcCanvas.getContext('2d');
  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d');

  if (!srcCtx || !outCtx) return outCanvas;

  const srcPts: [Point2D, Point2D, Point2D, Point2D] = [
    { x: quad[0].x * (srcW - 1), y: quad[0].y * (srcH - 1) },
    { x: quad[1].x * (srcW - 1), y: quad[1].y * (srcH - 1) },
    { x: quad[2].x * (srcW - 1), y: quad[2].y * (srcH - 1) },
    { x: quad[3].x * (srcW - 1), y: quad[3].y * (srcH - 1) },
  ];
  const dstPts: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];

  // 역투영: 출력 좌표(dst) -> 원본 픽셀 좌표(src)
  const invH = computeHomographyMatrix(dstPts, srcPts);
  if (!invH) {
    outCtx.drawImage(srcCanvas, 0, 0, outW, outH);
    return outCanvas;
  }

  const srcData = srcCtx.getImageData(0, 0, srcW, srcH).data;
  const outImg = outCtx.createImageData(outW, outH);
  const dstData = outImg.data;

  const h0 = invH[0];
  const h1 = invH[1];
  const h2 = invH[2];
  const h3 = invH[3];
  const h4 = invH[4];
  const h5 = invH[5];
  const h6 = invH[6];
  const h7 = invH[7];
  const h8 = invH[8];

  const maxX = srcW - 1;
  const maxY = srcH - 1;

  for (let y = 0; y < outH; y += 1) {
    const rowOff = y * outW;
    const h1y = h1 * y + h2;
    const h4y = h4 * y + h5;
    const h7y = h7 * y + h8;

    for (let x = 0; x < outW; x += 1) {
      const w = h6 * x + h7y;
      const sx = (h0 * x + h1y) / w;
      const sy = (h3 * x + h4y) / w;

      const x0 = Math.max(0, Math.min(maxX, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(maxY, Math.floor(sy)));
      const x1 = Math.min(maxX, x0 + 1);
      const y1 = Math.min(maxY, y0 + 1);

      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));
      const ifx = 1 - fx;
      const ify = 1 - fy;

      const w00 = ifx * ify;
      const w10 = fx * ify;
      const w01 = ifx * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const di = (rowOff + x) * 4;
      dstData[di] =
        srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
      dstData[di + 1] =
        srcData[i00 + 1] * w00 +
        srcData[i10 + 1] * w10 +
        srcData[i01 + 1] * w01 +
        srcData[i11 + 1] * w11;
      dstData[di + 2] =
        srcData[i00 + 2] * w00 +
        srcData[i10 + 2] * w10 +
        srcData[i01 + 2] * w01 +
        srcData[i11 + 2] * w11;
      dstData[di + 3] = 255;
    }
  }

  applyTicketFilterPixels(dstData, options.filter);
  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = typeof reader.result === 'string' ? reader.result : '';
      const idx = str.indexOf(',');
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.onerror = () => reject(new Error('이미지 인코딩에 실패했습니다.'));
    reader.readAsDataURL(blob);
  });
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), mimeType, quality);
  });
}

/**
 * 보정 완료된 티켓 Canvas를 1024px WebP(미지원 시 JPEG) 파일·Base64·DataURL로 변환한다.
 */
export async function exportCroppedTicketImage(
  canvas: HTMLCanvasElement,
  quality: number = TICKET_OUTPUT_QUALITY,
): Promise<ProcessedTicketImage> {
  let blob = await canvasToBlobAsync(canvas, 'image/webp', quality);
  let mimeType: 'image/webp' | 'image/jpeg' = 'image/webp';
  let ext = 'webp';

  if (!blob || blob.type !== 'image/webp') {
    blob = await canvasToBlobAsync(canvas, 'image/jpeg', quality);
    mimeType = 'image/jpeg';
    ext = 'jpg';
  }
  if (!blob) {
    throw new Error('크롭된 티켓 이미지를 저장 형식으로 변환하지 못했습니다.');
  }

  const base64Data = await blobToBase64(blob);
  const dataUrl = `data:${mimeType};base64,${base64Data}`;
  const file = new File([blob], `ticket_scan_${Date.now()}.${ext}`, {
    type: mimeType,
    lastModified: Date.now(),
  });

  return {
    blob,
    file,
    mimeType,
    base64Data,
    dataUrl,
    width: canvas.width,
    height: canvas.height,
  };
}
