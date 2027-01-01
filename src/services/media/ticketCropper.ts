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

function medianNumber(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

function percentileNumber(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function computeOtsuThreshold(
  hist: Uint32Array,
  total: number,
): { threshold: number; meanBg: number; meanFg: number; totalVar: number } {
  if (total <= 0) {
    return { threshold: 32, meanBg: 0, meanFg: 0, totalVar: 0 };
  }
  let sumAll = 0;
  for (let i = 0; i < 256; i += 1) {
    sumAll += i * hist[i];
  }
  const meanAll = sumAll / total;
  let totalVar = 0;
  for (let i = 0; i < 256; i += 1) {
    const d = i - meanAll;
    totalVar += hist[i] * d * d;
  }
  totalVar /= total;

  let wBg = 0;
  let sumBg = 0;
  let bestVar = -1;
  let bestT = 32;
  let bestMeanBg = meanAll;
  let bestMeanFg = meanAll;

  for (let t = 0; t < 255; t += 1) {
    wBg += hist[t];
    if (wBg === 0) continue;
    const wFg = total - wBg;
    if (wFg === 0) break;
    sumBg += t * hist[t];
    const mBg = sumBg / wBg;
    const mFg = (sumAll - sumBg) / wFg;
    const diff = mBg - mFg;
    const betweenVar = wBg * wFg * diff * diff;
    if (betweenVar > bestVar) {
      bestVar = betweenVar;
      bestT = t + 1;
      bestMeanBg = mBg;
      bestMeanFg = mFg;
    }
  }

  return { threshold: bestT, meanBg: bestMeanBg, meanFg: bestMeanFg, totalVar };
}

function morphPass3x3(src: Uint8Array, width: number, height: number, mode: 'erode' | 'dilate'): Uint8Array {
  const dst = new Uint8Array(width * height);
  const want = mode === 'erode' ? 1 : 0;
  for (let y = 0; y < height; y += 1) {
    const y0 = y > 0 ? y - 1 : 0;
    const y2 = y + 1 < height ? y + 1 : height - 1;
    const rowOff = y * width;
    for (let x = 0; x < width; x += 1) {
      const x0 = x > 0 ? x - 1 : 0;
      const x2 = x + 1 < width ? x + 1 : width - 1;
      const allMatch =
        src[y0 * width + x0] === want &&
        src[y0 * width + x] === want &&
        src[y0 * width + x2] === want &&
        src[rowOff + x0] === want &&
        src[rowOff + x] === want &&
        src[rowOff + x2] === want &&
        src[y2 * width + x0] === want &&
        src[y2 * width + x] === want &&
        src[y2 * width + x2] === want;
      dst[rowOff + x] = mode === 'erode' ? (allMatch ? 1 : 0) : allMatch ? 0 : 1;
    }
  }
  return dst;
}

function fillInteriorHoles(mask: Uint8Array, width: number, height: number): void {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueue = (idx: number) => {
    if (mask[idx] === 0 && visited[idx] === 0) {
      visited[idx] = 1;
      queue[tail] = idx;
      tail += 1;
    }
  };

  for (let x = 0; x < width; x += 1) {
    enqueue(x);
    enqueue((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y += 1) {
    enqueue(y * width);
    enqueue(y * width + (width - 1));
  }

  while (head < tail) {
    const idx = queue[head];
    head += 1;
    const x = idx % width;
    const y = (idx - x) / width;
    if (x > 0) enqueue(idx - 1);
    if (x + 1 < width) enqueue(idx + 1);
    if (y > 0) enqueue(idx - width);
    if (y + 1 < height) enqueue(idx + width);
  }

  for (let i = 0; i < total; i += 1) {
    if (mask[i] === 0 && visited[i] === 0) {
      mask[i] = 1;
    }
  }
}

function polygonArea(pts: Point2D[]): number {
  if (pts.length < 3) return 0;
  let area2 = 0;
  for (let i = 0; i < pts.length; i += 1) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % pts.length];
    area2 += p1.x * p2.y - p2.x * p1.y;
  }
  return Math.abs(area2) * 0.5;
}

function computeConvexHull(points: Point2D[]): Point2D[] {
  if (points.length <= 3) return points;
  const sorted = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const cross = (o: Point2D, a: Point2D, b: Point2D) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

  const lower: Point2D[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function orderQuadClockwiseFromTopLeft(pts: [Point2D, Point2D, Point2D, Point2D]): QuadPoints {
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) * 0.25;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) * 0.25;

  // 스크린 좌표계(y 아래 방향)에서 atan2 오름차순이 시계 방향
  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );

  // 좌상단(x + y 최소)을 0번 꼭짓점으로 회전 정렬
  let tlIdx = 0;
  let bestSum = Infinity;
  for (let i = 0; i < 4; i += 1) {
    const s = sorted[i].x + sorted[i].y;
    if (s < bestSum) {
      bestSum = s;
      tlIdx = i;
    }
  }

  const ordered: QuadPoints = [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];

  // 시계 방향(signed area > 0 in y-down coords) 보장
  let signed2 = 0;
  for (let i = 0; i < 4; i += 1) {
    const p1 = ordered[i];
    const p2 = ordered[(i + 1) % 4];
    signed2 += p1.x * p2.y - p2.x * p1.y;
  }
  if (signed2 < 0) {
    return [ordered[0], ordered[3], ordered[2], ordered[1]];
  }
  return ordered;
}

function computeMinimumAreaOBB(hull: Point2D[]): { corners: QuadPoints; area: number } | null {
  if (hull.length < 3) return null;
  let bestArea = Infinity;
  let bestCorners: [Point2D, Point2D, Point2D, Point2D] | null = null;

  for (let i = 0; i < hull.length; i += 1) {
    const p1 = hull[i];
    const p2 = hull[(i + 1) % hull.length];
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;

    const ux = dx / len;
    const uy = dy / len;
    const vx = -uy;
    const vy = ux;

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (let j = 0; j < hull.length; j += 1) {
      const pt = hull[j];
      const u = pt.x * ux + pt.y * uy;
      const v = pt.x * vx + pt.y * vy;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const area = (maxU - minU) * (maxV - minV);
    if (area > 0 && area < bestArea) {
      bestArea = area;
      bestCorners = [
        { x: minU * ux + minV * vx, y: minU * uy + minV * vy },
        { x: maxU * ux + minV * vx, y: maxU * uy + minV * vy },
        { x: maxU * ux + maxV * vx, y: maxU * uy + maxV * vy },
        { x: minU * ux + maxV * vx, y: minU * uy + maxV * vy },
      ];
    }
  }

  if (!bestCorners) return null;
  return {
    corners: orderQuadClockwiseFromTopLeft(bestCorners),
    area: bestArea,
  };
}

interface Line2D {
  a: number;
  b: number;
  c: number; // a*x + b*y + c = 0, a^2 + b^2 = 1
}

function intersectLines(l1: Line2D, l2: Line2D): Point2D | null {
  const det = l1.a * l2.b - l2.a * l1.b;
  if (Math.abs(det) < 1e-6) return null;
  return {
    x: (l1.b * l2.c - l2.b * l1.c) / det,
    y: (l2.a * l1.c - l1.a * l2.c) / det,
  };
}

function fitConvexHullEnclosingQuad(
  hull: Point2D[],
  width: number,
  height: number,
): { corners: QuadPoints; area: number } | null {
  const m = hull.length;
  if (m < 4) return null;

  // 1. 볼록껍질에서 면적이 최대인 내접 사각형(4꼭짓점)을 O(m^2) 투포인터로 탐색
  const triArea2 = (a: Point2D, b: Point2D, c: Point2D) =>
    Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));

  let bestArea2 = -1;
  let bestIdx: [number, number, number, number] = [0, 1, 2, 3];

  for (let i = 0; i < m; i += 1) {
    let j = i + 1;
    let l = i + 3;
    const pi = hull[i];
    for (let k = i + 2; k <= i + m - 2; k += 1) {
      const pk = hull[k % m];
      if (j <= i) j = i + 1;
      while (j + 1 < k && triArea2(pi, hull[(j + 1) % m], pk) >= triArea2(pi, hull[j % m], pk)) {
        j += 1;
      }
      if (l <= k) l = k + 1;
      while (
        l + 1 < i + m &&
        triArea2(pk, hull[(l + 1) % m], pi) >= triArea2(pk, hull[l % m], pi)
      ) {
        l += 1;
      }
      const area2 = triArea2(pi, hull[j % m], pk) + triArea2(pk, hull[l % m], pi);
      if (area2 > bestArea2) {
        bestArea2 = area2;
        bestIdx = [i, j % m, k % m, l % m];
      }
    }
  }

  if (bestArea2 <= 0) return null;

  const inscribed = orderQuadClockwiseFromTopLeft([
    hull[bestIdx[0]],
    hull[bestIdx[1]],
    hull[bestIdx[2]],
    hull[bestIdx[3]],
  ]);
  if (!isConvexQuad(inscribed)) return null;

  // 2. 내접 4변을 각 외곽 법선 방향으로 볼록껍질 최외곽 접선까지 밀어내 모서리 잘림(라운드/다매 단차) 방지
  const lines: Line2D[] = [];
  for (let e = 0; e < 4; e += 1) {
    const p1 = inscribed[e];
    const p2 = inscribed[(e + 1) % 4];
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return null;
    // y-down 시계 방향 다각형의 외향 단위 법선 = (dy/len, -dx/len)
    const nx = dy / len;
    const ny = -dx / len;
    let maxDot = -Infinity;
    for (let hIdx = 0; hIdx < m; hIdx += 1) {
      const d = nx * hull[hIdx].x + ny * hull[hIdx].y;
      if (d > maxDot) maxDot = d;
    }
    lines.push({ a: nx, b: ny, c: -maxDot });
  }

  const cTL = intersectLines(lines[0], lines[3]);
  const cTR = intersectLines(lines[0], lines[1]);
  const cBR = intersectLines(lines[2], lines[1]);
  const cBL = intersectLines(lines[2], lines[3]);
  if (!cTL || !cTR || !cBR || !cBL) return null;

  const padX = width * 0.06;
  const padY = height * 0.06;
  for (const c of [cTL, cTR, cBR, cBL]) {
    if (
      !Number.isFinite(c.x) ||
      !Number.isFinite(c.y) ||
      c.x < -padX ||
      c.x > width - 1 + padX ||
      c.y < -padY ||
      c.y > height - 1 + padY
    ) {
      return null;
    }
  }

  const clamped: [Point2D, Point2D, Point2D, Point2D] = [
    { x: Math.max(0, Math.min(width - 1, cTL.x)), y: Math.max(0, Math.min(height - 1, cTL.y)) },
    { x: Math.max(0, Math.min(width - 1, cTR.x)), y: Math.max(0, Math.min(height - 1, cTR.y)) },
    { x: Math.max(0, Math.min(width - 1, cBR.x)), y: Math.max(0, Math.min(height - 1, cBR.y)) },
    { x: Math.max(0, Math.min(width - 1, cBL.x)), y: Math.max(0, Math.min(height - 1, cBL.y)) },
  ];
  const ordered = orderQuadClockwiseFromTopLeft(clamped);
  if (!isConvexQuad(ordered)) return null;

  return { corners: ordered, area: polygonArea(ordered) };
}

/**
 * 축소된 이미지 픽셀에서 외곽 배경 색·밝기 분포를 모델링해 티켓 전경(1장 또는 인접 2장)을 분리한 뒤,
 * 모폴로지 정리 + 내부 홀 채우기 + 볼록껍질 최대내접·외접 사각형(및 최소면적 OBB 비교)으로
 * 기울어진 실물 티켓의 4꼭짓점을 정밀 추정한다.
 * 배경 대비가 없거나 신뢰도가 낮으면 안전한 기본 여백 사각형(DEFAULT_TICKET_QUAD)을 반환한다.
 */
export function detectInitialTicketQuad(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): QuadPoints {
  const fallback = (): QuadPoints => DEFAULT_TICKET_QUAD.map((p) => ({ ...p })) as QuadPoints;
  if (width < 24 || height < 24 || pixels.length < width * height * 4) {
    return fallback();
  }

  const total = width * height;

  // 1. 3x3 가우시안 블러로 나무결·인쇄 미세 노이즈 완화
  const sr = new Float32Array(total);
  const sg = new Float32Array(total);
  const sb = new Float32Array(total);
  for (let y = 0; y < height; y += 1) {
    const y0 = y > 0 ? y - 1 : 0;
    const y2 = y + 1 < height ? y + 1 : height - 1;
    for (let x = 0; x < width; x += 1) {
      const x0 = x > 0 ? x - 1 : 0;
      const x2 = x + 1 < width ? x + 1 : width - 1;
      const i00 = (y0 * width + x0) * 4;
      const i01 = (y0 * width + x) * 4;
      const i02 = (y0 * width + x2) * 4;
      const i10 = (y * width + x0) * 4;
      const i11 = (y * width + x) * 4;
      const i12 = (y * width + x2) * 4;
      const i20 = (y2 * width + x0) * 4;
      const i21 = (y2 * width + x) * 4;
      const i22 = (y2 * width + x2) * 4;

      const idx = y * width + x;
      sr[idx] =
        (pixels[i00] +
          2 * pixels[i01] +
          pixels[i02] +
          2 * pixels[i10] +
          4 * pixels[i11] +
          2 * pixels[i12] +
          pixels[i20] +
          2 * pixels[i21] +
          pixels[i22]) /
        16;
      sg[idx] =
        (pixels[i00 + 1] +
          2 * pixels[i01 + 1] +
          pixels[i02 + 1] +
          2 * pixels[i10 + 1] +
          4 * pixels[i11 + 1] +
          2 * pixels[i12 + 1] +
          pixels[i20 + 1] +
          2 * pixels[i21 + 1] +
          pixels[i22 + 1]) /
        16;
      sb[idx] =
        (pixels[i00 + 2] +
          2 * pixels[i01 + 2] +
          pixels[i02 + 2] +
          2 * pixels[i10 + 2] +
          4 * pixels[i11 + 2] +
          2 * pixels[i12 + 2] +
          pixels[i20 + 2] +
          2 * pixels[i21 + 2] +
          pixels[i22 + 2]) /
        16;
    }
  }

  // 2. 외곽 테두리 링에서 배경 대표 색(채널별 중앙값) 추정 — 한쪽 변에 티켓이 닿아도 강건
  const bw = Math.max(2, Math.round(width * 0.035));
  const bh = Math.max(2, Math.round(height * 0.035));
  const borderR: number[] = [];
  const borderG: number[] = [];
  const borderB: number[] = [];
  const borderIndices: number[] = [];

  for (let y = 0; y < height; y += 1) {
    const isTopBot = y < bh || y >= height - bh;
    for (let x = 0; x < width; x += 1) {
      if (isTopBot || x < bw || x >= width - bw) {
        const idx = y * width + x;
        borderR.push(sr[idx]);
        borderG.push(sg[idx]);
        borderB.push(sb[idx]);
        borderIndices.push(idx);
      }
    }
  }

  const bgR = medianNumber(borderR);
  const bgG = medianNumber(borderG);
  const bgB = medianNumber(borderB);

  // 3. 배경 색 대비 거리 맵 + 히스토그램 생성
  const distMap = new Uint8Array(total);
  const hist = new Uint32Array(256);
  for (let i = 0; i < total; i += 1) {
    const dr = sr[i] - bgR;
    const dg = sg[i] - bgG;
    const db = sb[i] - bgB;
    const rgbDist = Math.sqrt(0.299 * dr * dr + 0.587 * dg * dg + 0.114 * db * db);
    const maxCh = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
    const d = Math.min(255, Math.round(rgbDist * 0.72 + maxCh * 0.38));
    distMap[i] = d;
    hist[d] += 1;
  }

  const borderDists = borderIndices.map((idx) => distMap[idx]);
  const borderP75 = percentileNumber(borderDists, 0.75);
  const otsu = computeOtsuThreshold(hist, total);

  // 단색 또는 극저대비 이미지는 즉시 안전 폴백
  if (otsu.totalVar < 25 || otsu.meanFg - otsu.meanBg < 18) {
    return fallback();
  }

  const threshold = Math.max(20, borderP75 + 14, Math.round(otsu.threshold * 0.85));
  if (threshold >= otsu.meanFg && otsu.threshold < otsu.meanFg) {
    return fallback();
  }

  // 4. 이진 전경 마스크 + 모폴로지(열림→닫힘) + 내부 홀 채우기
  let mask: Uint8Array = new Uint8Array(total);
  for (let i = 0; i < total; i += 1) {
    mask[i] = distMap[i] >= threshold ? 1 : 0;
  }

  if (Math.min(width, height) >= 64) {
    mask = morphPass3x3(mask, width, height, 'erode');
    mask = morphPass3x3(mask, width, height, 'dilate');
  }
  mask = morphPass3x3(mask, width, height, 'dilate');
  mask = morphPass3x3(mask, width, height, 'erode');
  fillInteriorHoles(mask, width, height);

  // 5. 연결 성분 분석 — 가장 큰 중심 티켓 + 인접한 2번째 티켓(다매 촬영) 통합
  const labels = new Int32Array(total);
  const queue = new Int32Array(total);
  interface ComponentInfo {
    id: number;
    area: number;
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    cx: number;
    cy: number;
    borderCount: number;
    touchSides: number;
  }
  const components: ComponentInfo[] = [];
  let nextId = 0;
  const perimeter = 2 * width + 2 * height;

  for (let i = 0; i < total; i += 1) {
    if (mask[i] === 0 || labels[i] !== 0) continue;
    nextId += 1;
    let head = 0;
    let tail = 0;
    queue[tail] = i;
    tail += 1;
    labels[i] = nextId;

    let area = 0;
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;
    let borderCount = 0;
    let touchMask = 0;

    while (head < tail) {
      const cur = queue[head];
      head += 1;
      const x = cur % width;
      const y = (cur - x) / width;

      area += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      sumX += x;
      sumY += y;

      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) {
        borderCount += 1;
        if (y === 0) touchMask |= 1;
        if (x === width - 1) touchMask |= 2;
        if (y === height - 1) touchMask |= 4;
        if (x === 0) touchMask |= 8;
      }

      if (x > 0 && mask[cur - 1] === 1 && labels[cur - 1] === 0) {
        labels[cur - 1] = nextId;
        queue[tail] = cur - 1;
        tail += 1;
      }
      if (x + 1 < width && mask[cur + 1] === 1 && labels[cur + 1] === 0) {
        labels[cur + 1] = nextId;
        queue[tail] = cur + 1;
        tail += 1;
      }
      if (y > 0 && mask[cur - width] === 1 && labels[cur - width] === 0) {
        labels[cur - width] = nextId;
        queue[tail] = cur - width;
        tail += 1;
      }
      if (y + 1 < height && mask[cur + width] === 1 && labels[cur + width] === 0) {
        labels[cur + width] = nextId;
        queue[tail] = cur + width;
        tail += 1;
      }
    }

    // 잡음 조각 및 외곽 프레임 전체를 둘러싸는 조명 아티팩트 제외
    if (area < total * 0.015) continue;
    if (touchMask === 15 && borderCount > perimeter * 0.6) continue;

    components.push({
      id: nextId,
      area,
      minX,
      maxX,
      minY,
      maxY,
      cx: sumX / area,
      cy: sumY / area,
      borderCount,
      touchSides:
        (touchMask & 1 ? 1 : 0) +
        (touchMask & 2 ? 1 : 0) +
        (touchMask & 4 ? 1 : 0) +
        (touchMask & 8 ? 1 : 0),
    });
  }

  if (components.length === 0) {
    return fallback();
  }

  // 중심 가중 면적 점수로 주 티켓 선택
  components.sort((a, b) => {
    const distA = Math.hypot(a.cx / width - 0.5, a.cy / height - 0.5);
    const distB = Math.hypot(b.cx / width - 0.5, b.cy / height - 0.5);
    const scoreA = a.area * (1.25 - 0.45 * distA);
    const scoreB = b.area * (1.25 - 0.45 * distB);
    return scoreB - scoreA;
  });

  const primary = components[0];
  const selectedIds = new Set<number>([primary.id]);
  let clusterMinX = primary.minX;
  let clusterMaxX = primary.maxX;
  let clusterMinY = primary.minY;
  let clusterMaxY = primary.maxY;
  const maxGap = Math.max(width, height) * 0.14;

  // 같은 사진에 나란히 놓인 동행 티켓(2장 이상)을 자연스럽게 통합
  let merged = true;
  while (merged) {
    merged = false;
    for (const comp of components) {
      if (selectedIds.has(comp.id)) continue;
      if (comp.area < primary.area * 0.22 || comp.area < total * 0.025) continue;
      const gapX = Math.max(0, Math.max(clusterMinX - comp.maxX, comp.minX - clusterMaxX));
      const gapY = Math.max(0, Math.max(clusterMinY - comp.maxY, comp.minY - clusterMaxY));
      if (Math.hypot(gapX, gapY) <= maxGap) {
        selectedIds.add(comp.id);
        clusterMinX = Math.min(clusterMinX, comp.minX);
        clusterMaxX = Math.max(clusterMaxX, comp.maxX);
        clusterMinY = Math.min(clusterMinY, comp.minY);
        clusterMaxY = Math.max(clusterMaxY, comp.maxY);
        merged = true;
      }
    }
  }

  // 6. 선택된 티켓 영역의 외곽 경계 픽셀 추출
  const boundaryPts: Point2D[] = [];
  let selectedArea = 0;
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = rowOff + x;
      if (!selectedIds.has(labels[idx])) continue;
      selectedArea += 1;
      const isEdge =
        x === 0 ||
        x === width - 1 ||
        y === 0 ||
        y === height - 1 ||
        !selectedIds.has(labels[idx - 1]) ||
        !selectedIds.has(labels[idx + 1]) ||
        !selectedIds.has(labels[idx - width]) ||
        !selectedIds.has(labels[idx + width]);
      if (isEdge) {
        boundaryPts.push({ x, y });
      }
    }
  }

  if (selectedArea < total * 0.06 || boundaryPts.length < 16) {
    return fallback();
  }

  // 7. 볼록껍질(Convex Hull) → 최대내접·외접 사각형 vs 최소면적 회전 사각형(OBB) 중 더 밀착된 4꼭짓점 선택
  const hull = computeConvexHull(boundaryPts);
  const hullArea = polygonArea(hull);
  const solidity = selectedArea / Math.max(1, hullArea);
  if (hull.length < 4 || hullArea < total * 0.06 || solidity < 0.62) {
    return fallback();
  }

  const obb = computeMinimumAreaOBB(hull);
  const enclosing = fitConvexHullEnclosingQuad(hull, width, height);

  let bestPixelQuad: QuadPoints | null = null;
  if (enclosing && (!obb || enclosing.area <= obb.area * 1.02)) {
    bestPixelQuad = enclosing.corners;
  } else if (obb && obb.area > 0) {
    bestPixelQuad = obb.corners;
  }
  if (!bestPixelQuad) {
    return fallback();
  }

  const finalQuadArea = polygonArea(bestPixelQuad);
  if (selectedArea / Math.max(1, finalQuadArea) < 0.55) {
    return fallback();
  }

  // 8. 미세 외곽 안전 여백(0.4%) 적용 후 [0..1] 정규화
  const maxX = Math.max(1, width - 1);
  const maxY = Math.max(1, height - 1);
  const cx =
    (bestPixelQuad[0].x + bestPixelQuad[1].x + bestPixelQuad[2].x + bestPixelQuad[3].x) * 0.25;
  const cy =
    (bestPixelQuad[0].y + bestPixelQuad[1].y + bestPixelQuad[2].y + bestPixelQuad[3].y) * 0.25;
  const padFactor = 1.004;

  const cand: QuadPoints = bestPixelQuad.map((p) =>
    clampPoint({
      x: (cx + (p.x - cx) * padFactor) / maxX,
      y: (cy + (p.y - cy) * padFactor) / maxY,
    }),
  ) as QuadPoints;

  const normArea = polygonArea(cand);
  const touchesAllBorders =
    Math.min(cand[0].x, cand[3].x) <= 0.015 &&
    Math.max(cand[1].x, cand[2].x) >= 0.985 &&
    Math.min(cand[0].y, cand[1].y) <= 0.015 &&
    Math.max(cand[2].y, cand[3].y) >= 0.985;

  if (!isConvexQuad(cand) || normArea < 0.06 || normArea > 0.97 || (touchesAllBorders && normArea > 0.95)) {
    return fallback();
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
  const probeMax = 280;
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
