#!/usr/bin/env python3
"""
JH Dress Circle — 실물 연극 티켓 대량 전처리 · Gemini OCR 추출 · 기존 DB 매칭 · 번들 생성기

수백 장 규모의 실물 티켓 사진을 안전하게 JH Dress Circle에 일괄 등록하기 위한 로컬 파이프라인:
1. prepare:
   - 원본 티켓 사진(HEIC/JPG/PNG/WebP)을 EXIF 회전 보정 + 1024px WebP로 압축해 photo_bundle/ 생성
   - 전역 고유 파일명(ticket_0001.webp ...)과 manifest.json 생성 (파일명 충돌 원천 차단)
   - (선택 --make-numbered-copies) 외부 Gemini 웹/Gem 배치 의뢰용 임시 번호표([#01]..[#12]) 복사본 생성
     ※ photo_bundle/ 안의 실제 업로드용 이미지는 원본 그대로 깨끗하게 유지
2. extract-api (수백 장 규모 권장):
   - 노트북에서 Gemini REST API로 티켓 사진 1장씩 개별 호출 (사진↔데이터 매칭 오차 0%)
   - responseSchema 강제 + 429/5xx 지수 백오프 + extracted_api.jsonl 체크포인트 자동 이어하기
   - (--retry-pro-model) needsCheck=true 항목만 상위 모델로 자동 2차 정밀 재판독
3. build:
   - extract-api 결과(JSONL) 또는 Gemini 웹/Gem 배치 JSON 폴더(gemini_json/*.json) 로드
   - Dress Circle Zod 스키마 동등 검증(실달력 날짜·별점 금지·PII 제거·파일 존재 확인)
   - 기존 theater_db.json과 3중 매칭(날짜 + 정규화 작품명 + 시작 시각)으로
     ① 기존 후기에 티켓 안전 병합(patch)  ② 신규 티켓 기록 추가  ③ 검수 필요 격리(needs_manual_check.json)
   - 오프라인 HTML 검수 리포트(review_report.html) + tickets_import.json 생성
4. prompt:
   - 외부 Gemini 웹/Gem에 그대로 복사해 쓸 수 있는 표준 티켓 추출 프롬프트 출력

보안:
- 티켓 사진, extracted_api.jsonl, tickets_import.json, photo_bundle/ 등 개인 데이터는
  반드시 프로젝트 밖(예: ~/Documents/ticket_work/)에서만 처리하고 Public 저장소에 커밋하지 마세요.
"""

from __future__ import annotations

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
import datetime as dt
import hashlib
import html
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import unicodedata
import urllib.error
import urllib.request
import uuid
from typing import Any, Dict, List, Optional, Sequence, Tuple

SUPPORTED_IMG_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"}
FORBIDDEN_RATING_KEYS = {"rating", "score", "stars", "starRating", "grade"}
FORBIDDEN_PII_KEYS = {
    "buyerName",
    "buyer",
    "name",
    "phone",
    "phoneNumber",
    "tel",
    "birthDate",
    "bookingNumber",
    "reservationNumber",
    "orderNumber",
    "ticketNumber",
    "serialNumber",
    "barcode",
    "qr",
    "qrCode",
    "cardNumber",
    "cardCompany",
    "approvalNumber",
    "bookingFee",
}
DEFAULT_MAX_DIM = 1024
DEFAULT_WEBP_QUALITY = 84
DEFAULT_BATCH_SIZE = 12

GEMINI_TICKET_PROMPT = """당신은 한국 연극 실물 티켓 사진에서 관극 아카이브용 정형 데이터를 추출하는 정밀 OCR 분석기입니다.
첨부된 티켓 이미지들을 순서대로 분석해, 설명이나 인사말 없이 오직 유효한 JSON 배열(`[...]`)만 출력하세요.

[핵심 원칙 — 추측 금지]
1. 이미지에서 실제로 읽히는 정보만 추출하세요. 기억이나 사전 지식으로 출연진·런타임·연도·제작사를 임의로 채우지 마세요.
2. 불명확하거나 가려지거나 빛 반사·바램으로 확신이 없으면 해당 필드는 반드시 `null`로 두고, `needsCheck: true` 및 `uncertainFields`에 해당 필드명을 넣으세요.
3. 별점·평점 필드(`rating`, `score`, `stars`)는 절대 생성하지 마세요.

[개인정보 추출 절대 금지]
예매자 성명, 전화번호, 생년월일, 예매번호, 티켓 일련번호, 바코드/QR 코드 숫자, 카드사/카드번호/승인번호, 예매수수료는 어떤 필드에도 포함하지 마세요.

[항목별 판독 규칙 — 혼동 주의]
- `photoIndex`: 첨부 이미지 순서 (1부터 시작하는 정수). 이미지 좌상단에 `[#01]` 같은 번호 표식이 있으면 그 숫자를 기재.
- `title`: 티켓에 인쇄된 공식 작품명(부제 포함 원문). 시리즈명(예: "연극열전9", "2023 두산인문극장")이 작품명과 분리돼 있으면 순수 작품명만 추출하되, 작품명의 일부면 유지.
- `watchedDate`: 반드시 **"공연 관람일"**만 `YYYY-MM-DD` 형식으로 추출.
  * 주의: 발권일/출력일/예매일, 또는 공연 전체 기간("2023.05.01~05.31")과 절대 혼동하지 말 것.
  * 연도가 티켓에 전혀 보이지 않으면 임의 추측하지 말고 `null`로 두고 `needsCheck: true`, `uncertainFields`에 `"watchedDate"`, `ocrNote`에 보이는 월/일/요일(예: "05-12(토) 연도 미표기")을 기록.
- `showTime`: 반드시 **"공연 시작 시각"**만 24시간제 `HH:MM` 형식(예: `"19:30"`, `"15:00"`). 발권 시각과 혼동 금지. 없으면 `null`.
- `venue`: 공연장명 원문. 복합공연장은 반드시 세부 홀까지 함께 표기(예: `"예술의전당 자유소극장"`, `"두산아트센터 Space111"`).
- `runtimeMin`: 러닝타임이 티켓에 표기된 경우만 정수(분)로 추출(예: `110`). 없으면 `null`.
- `ticket.seat`: 층·구역·열·번호 원문(예: `"1층 B구역 5열 12번"`, `"자유석"`, `"비지정석"`). 없으면 `null`.
- `ticket.seatGrade`: 좌석 등급만 간결히(예: `"R석"`, `"S석"`, `"전석"`, `"OP석"`). 없으면 `null`.
- `ticket.price`: 최종 실결제 티켓 금액(원 단위 정수, 쉼표/"원" 제외, 예: `45000`). 초대권·무료 표기면 `0`. 정가와 할인결제가가 함께 있으면 실결제가 우선. 예매수수료는 제외. 없거나 애매하면 `null`.
- `ticket.discountType`: 티켓에 인쇄된 권종/할인명 원문(예: `"조기예매할인 20%"`, `"재관람할인"`, `"학생할인"`, `"초대권"`, `"일반"`). 없으면 `null`.
- `ticket.bookingChannel`: 예매처/발권처 로고나 문구가 명확할 때만 정규명 기재(`"인터파크"`, `"NOL티켓"`, `"예스24"`, `"멜론티켓"`, `"티켓링크"`, `"플레이티켓"`, `"예술의전당"`, `"국립극단"`, `"두산아트센터"`, `"세종문화회관"`, `"LG아트센터"`, `"현장발권"` 등). 불명확하면 `null`.
- `ticket.cast`: 티켓 사진 안에 출연 배우 이름이 실제로 인쇄되어 있을 때만 문자열 배열(예: `["홍길동", "김철수"]`). 없으면 `[]`.
- `ticket.production`: 티켓에 명확히 인쇄된 대표 극단 또는 제작사 1~2곳(문자열). 후원/협찬사 제외, 불명확하면 `null`.
- `needsCheck`: 필수 정보(`title`, `watchedDate`, `showTime`, `venue`) 중 하나라도 누락/불확실하거나, 1장에 티켓이 2장 이상 찍혀 있거나, 연도·날짜가 애매하면 `true`, 모두 선명하면 `false`.
- `uncertainFields`: 재확인이 필요한 필드명 배열(없으면 `[]`).
- `ocrNote`: 검수자가 확인할 짧은 메모(없으면 `""`).

[출력 JSON 스키마]
```json
[
  {
    "photoIndex": 1,
    "title": "작품명",
    "watchedDate": "2024-05-12",
    "showTime": "19:30",
    "venue": "예술의전당 자유소극장",
    "runtimeMin": null,
    "ticket": {
      "seat": "1층 B구역 5열 12번",
      "seatGrade": "R석",
      "price": 40000,
      "discountType": "재관람할인",
      "bookingChannel": "인터파크",
      "cast": [],
      "production": null
    },
    "needsCheck": false,
    "uncertainFields": [],
    "ocrNote": ""
  }
]
```
"""

GEMINI_SINGLE_TICKET_RESPONSE_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "title": {"type": "STRING", "nullable": True},
        "watchedDate": {"type": "STRING", "nullable": True},
        "showTime": {"type": "STRING", "nullable": True},
        "venue": {"type": "STRING", "nullable": True},
        "runtimeMin": {"type": "INTEGER", "nullable": True},
        "ticket": {
            "type": "OBJECT",
            "properties": {
                "seat": {"type": "STRING", "nullable": True},
                "seatGrade": {"type": "STRING", "nullable": True},
                "price": {"type": "INTEGER", "nullable": True},
                "discountType": {"type": "STRING", "nullable": True},
                "bookingChannel": {"type": "STRING", "nullable": True},
                "cast": {"type": "ARRAY", "items": {"type": "STRING"}},
                "production": {"type": "STRING", "nullable": True},
            },
            "required": [
                "seat",
                "seatGrade",
                "price",
                "discountType",
                "bookingChannel",
                "cast",
                "production",
            ],
        },
        "needsCheck": {"type": "BOOLEAN"},
        "uncertainFields": {"type": "ARRAY", "items": {"type": "STRING"}},
        "ocrNote": {"type": "STRING"},
    },
    "required": [
        "title",
        "watchedDate",
        "showTime",
        "venue",
        "runtimeMin",
        "ticket",
        "needsCheck",
        "uncertainFields",
        "ocrNote",
    ],
}

# ---------------------------------------------------------------------------
# Normalization & Validation Helpers (aligned with TypeScript validation.ts & venueNormalizer.ts)
# ---------------------------------------------------------------------------


def normalize_text(value: Any) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        value = str(value)
    return unicodedata.normalize("NFC", value).replace("\r\n", "\n").replace("\r", "\n")


def compact_text(value: str) -> str:
    cleaned = re.sub(r"[^\w\s가-힣ㄱ-ㅎㅏ-ㅣ]", " ", normalize_text(value).lower())
    return re.sub(r"[\s_]+", "", cleaned)


def normalize_play_title_key(title: str) -> str:
    """
    TypeScript src/services/analytics/venueNormalizer.ts의 normalizePlayTitleKey와 동일한 정규화.
    부제 구분자(: / - / — / · / ,) 앞 주제가 2글자 이상이면 주제를 기준으로 N차/중복 매칭한다.
    """
    normalized = normalize_text(title).strip()
    if not normalized:
        return ""
    m = re.split(r"\s*(?::|—|–|·|,|\s-\s)\s*", normalized, maxsplit=1)
    base = m[0].strip() if m else normalized
    base_compact = compact_text(base)
    if len(base_compact) >= 2:
        return base_compact
    return compact_text(normalized)


def is_valid_calendar_date(date_str: str) -> bool:
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", date_str.strip())
    if not m:
        return False
    y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
    if y < 1950 or y > 2100:
        return False
    try:
        dt.date(y, mo, d)
        return True
    except ValueError:
        return False


def normalize_watched_date(raw: Any) -> Optional[str]:
    text = normalize_text(raw).strip()
    if not text:
        return None
    # YYYY-MM-DD / YYYY.MM.DD / YYYY/MM/DD / YYYY년 M월 D일
    m = re.search(r"(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})", text)
    if m:
        candidate = f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
        return candidate if is_valid_calendar_date(candidate) else None
    m8 = re.match(r"^(\d{4})(\d{2})(\d{2})$", text)
    if m8:
        candidate = f"{m8.group(1)}-{m8.group(2)}-{m8.group(3)}"
        return candidate if is_valid_calendar_date(candidate) else None
    return None


def normalize_show_time(raw: Any) -> str:
    text = normalize_text(raw).strip()
    if not text:
        return ""
    # 오후 7시 30분 / PM 7:30 대응
    is_pm = bool(re.search(r"(?:오후|PM|저녁)", text, re.I))
    is_am = bool(re.search(r"(?:오전|AM)", text, re.I))

    m = re.search(r"(\d{1,2})\s*[:시]\s*(\d{1,2})?", text)
    if not m:
        return ""
    hh = int(m.group(1))
    mm = int(m.group(2)) if m.group(2) is not None else 0
    if is_pm and 1 <= hh <= 11:
        hh += 12
    elif is_am and hh == 12:
        hh = 0
    if hh < 0 or hh > 24 or mm < 0 or mm > 59:
        return ""
    return f"{hh:02d}:{mm:02d}"


def extract_primary_show_time(raw: str) -> Optional[str]:
    m = re.search(r"(\d{1,2}):(\d{2})", raw or "")
    if not m:
        return None
    hh, mm = int(m.group(1)), int(m.group(2))
    if 0 <= hh <= 24 and 0 <= mm <= 59:
        return f"{hh:02d}:{mm:02d}"
    return None


def normalize_int_in_range(raw: Any, min_val: int, max_val: int) -> Optional[int]:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        n = int(round(raw))
        return n if min_val <= n <= max_val else None
    text = normalize_text(raw).strip()
    if not text:
        return None
    if re.search(r"무료|초대", text) and min_val == 0:
        return 0
    digits = re.sub(r"[^\d]", "", text)
    if not digits:
        return None
    n = int(digits)
    return n if min_val <= n <= max_val else None


def dedupe_non_empty(items: Sequence[Any], max_items: int, max_len: int) -> List[str]:
    seen = set()
    out: List[str] = []
    for raw in items:
        cleaned = normalize_text(raw).strip()[:max_len]
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        out.append(cleaned)
        if len(out) >= max_items:
            break
    return out


def strip_forbidden_keys(obj: Dict[str, Any]) -> Dict[str, Any]:
    cleaned: Dict[str, Any] = {}
    for k, v in obj.items():
        if k in FORBIDDEN_RATING_KEYS or k in FORBIDDEN_PII_KEYS:
            continue
        if isinstance(v, dict):
            cleaned[k] = strip_forbidden_keys(v)
        else:
            cleaned[k] = v
    return cleaned


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_json_from_llm_text(raw_text: str) -> Any:
    """마크다운 코드펜스(```json ... ```)나 앞뒤 안내 문구가 섞인 Gemini 응답에서 JSON을 안전 추출."""
    text = raw_text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", text, re.I)
    if fence:
        text = fence.group(1).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    # 배열 또는 객체 경계 스캔
    for open_ch, close_ch in (("[", "]"), ("{", "}")):
        start = text.find(open_ch)
        end = text.rfind(close_ch)
        if start >= 0 and end > start:
            try:
                return json.loads(text[start : end + 1])
            except json.JSONDecodeError:
                continue
    raise ValueError("응답에서 유효한 JSON을 파싱할 수 없습니다.")


# ---------------------------------------------------------------------------
# Image Conversion & Optional Numbered Copies
# ---------------------------------------------------------------------------


def _register_heif_if_available() -> None:
    try:
        import pillow_heif  # type: ignore

        pillow_heif.register_heif_opener()
    except Exception:
        pass


def convert_image_to_1024_webp(
    src: Path,
    dst_stem: Path,
    max_dim: int = DEFAULT_MAX_DIM,
    quality: int = DEFAULT_WEBP_QUALITY,
) -> Path:
    """
    티켓 이미지를 EXIF 회전 보정 후 긴 변 1024px 이하의 WebP(미지원 환경은 JPEG 폴백)로 변환합니다.
    우선순위: Pillow(+pillow-heif) -> cwebp -> macOS sips -> 원본 복사
    """
    dst_stem.parent.mkdir(parents=True, exist_ok=True)
    webp_dst = dst_stem.with_suffix(".webp")

    # 1) Pillow
    try:
        _register_heif_if_available()
        from PIL import Image, ImageOps  # type: ignore

        with Image.open(src) as img:
            img = ImageOps.exif_transpose(img)
            if img.mode not in ("RGB", "RGBA"):
                img = img.convert("RGB")
            img.thumbnail((max_dim, max_dim))
            img.save(webp_dst, format="WEBP", quality=quality, method=4)
        return webp_dst
    except Exception:
        pass

    # 2) cwebp
    if shutil.which("cwebp") and src.suffix.lower() not in {".heic", ".heif"}:
        try:
            subprocess.run(
                ["cwebp", "-q", str(quality), "-resize", str(max_dim), "0", str(src), "-o", str(webp_dst)],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            if webp_dst.is_file():
                return webp_dst
        except Exception:
            pass

    # 3) macOS sips (HEIC 포함 1024px JPEG 변환)
    if shutil.which("sips"):
        jpg_dst = dst_stem.with_suffix(".jpg")
        try:
            subprocess.run(
                [
                    "sips",
                    "-Z",
                    str(max_dim),
                    "-s",
                    "format",
                    "jpeg",
                    "-s",
                    "formatOptions",
                    str(quality),
                    str(src),
                    "--out",
                    str(jpg_dst),
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            if jpg_dst.is_file():
                return jpg_dst
        except Exception:
            pass

    fallback_dst = dst_stem.with_suffix(src.suffix.lower() or ".jpg")
    shutil.copy2(src, fallback_dst)
    return fallback_dst


def create_numbered_preview_copy(src: Path, dst: Path, badge_number: int) -> Path:
    """
    외부 Gemini 웹/Gem 배치 업로드 시 순서 밀림을 방지하기 위해,
    임시 복사본 좌상단에만 빨간 번호표([#01])를 덧씌웁니다.
    (실제 Dress Circle 업로드용 photo_bundle/ 이미지는 건드리지 않습니다.)
    """
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        from PIL import Image, ImageDraw, ImageFont  # type: ignore

        with Image.open(src) as img:
            copy_img = img.convert("RGB")
            draw = ImageDraw.Draw(copy_img)
            label = f"#{badge_number:02d}"
            font = ImageFont.load_default()
            pad_x, pad_y = 14, 10
            box_w, box_h = 92, 42
            draw.rounded_rectangle(
                [(10, 10), (10 + box_w, 10 + box_h)],
                radius=8,
                fill=(185, 28, 28),
                outline=(255, 255, 255),
                width=2,
            )
            draw.text((10 + pad_x, 10 + pad_y), label, fill=(255, 255, 255), font=font)
            copy_img.save(dst, format="WEBP" if dst.suffix.lower() == ".webp" else "JPEG", quality=82)
        return dst
    except Exception:
        shutil.copy2(src, dst)
        return dst


# ---------------------------------------------------------------------------
# Step 1: prepare
# ---------------------------------------------------------------------------


def prepare_ticket_photos(
    photos_dir: Path,
    work_dir: Path,
    batch_size: int = DEFAULT_BATCH_SIZE,
    make_numbered_copies: bool = False,
) -> Dict[str, Any]:
    if not photos_dir.is_dir():
        raise FileNotFoundError(f"티켓 사진 폴더를 찾을 수 없습니다: {photos_dir}")

    raw_files = sorted(
        p
        for p in photos_dir.rglob("*")
        if p.is_file() and p.suffix.lower() in SUPPORTED_IMG_EXTS and not p.name.startswith(".")
    )
    if not raw_files:
        raise ValueError(f"지원되는 티켓 사진(.jpg/.jpeg/.png/.webp/.heic)이 없습니다: {photos_dir}")

    bundle_dir = work_dir / "photo_bundle"
    bundle_dir.mkdir(parents=True, exist_ok=True)
    gemini_json_dir = work_dir / "gemini_json"
    gemini_json_dir.mkdir(parents=True, exist_ok=True)

    seen_hashes: Dict[str, str] = {}
    duplicate_photos: List[Dict[str, str]] = []
    entries: List[Dict[str, Any]] = []

    ticket_idx = 0
    for src in raw_files:
        rel_path = str(src.relative_to(photos_dir))
        file_hash = sha256_file(src)
        if file_hash in seen_hashes:
            duplicate_photos.append({"duplicate": rel_path, "original": seen_hashes[file_hash]})
            continue
        seen_hashes[file_hash] = rel_path

        ticket_idx += 1
        batch_num = (ticket_idx - 1) // batch_size + 1
        batch_photo_index = (ticket_idx - 1) % batch_size + 1
        batch_name = f"batch_{batch_num:02d}"

        stem = f"ticket_{ticket_idx:04d}"
        out_path = convert_image_to_1024_webp(src, bundle_dir / stem)

        numbered_rel: Optional[str] = None
        if make_numbered_copies:
            batch_dir = work_dir / "gemini_batches" / batch_name
            numbered_name = f"{batch_photo_index:02d}_{out_path.name}"
            numbered_path = create_numbered_preview_copy(
                out_path, batch_dir / numbered_name, batch_photo_index
            )
            numbered_rel = str(numbered_path.relative_to(work_dir))

        entries.append(
            {
                "ticketIndex": ticket_idx,
                "bundleFile": out_path.name,
                "sourceRelPath": rel_path,
                "sourceSha256": file_hash,
                "batchName": batch_name,
                "batchPhotoIndex": batch_photo_index,
                "numberedCopyRelPath": numbered_rel,
            }
        )

    manifest = {
        "schemaVersion": 1,
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "photosDir": str(photos_dir),
        "batchSize": batch_size,
        "totalPhotos": len(entries),
        "duplicateSkippedCount": len(duplicate_photos),
        "duplicatePhotos": duplicate_photos,
        "entries": entries,
    }
    manifest_path = work_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    prompt_path = work_dir / "gemini_ticket_prompt.txt"
    prompt_path.write_text(GEMINI_TICKET_PROMPT, encoding="utf-8")

    return {
        "totalPhotos": len(entries),
        "duplicateSkippedCount": len(duplicate_photos),
        "batchCount": (len(entries) + batch_size - 1) // batch_size if entries else 0,
        "manifestPath": str(manifest_path),
        "bundleDir": str(bundle_dir),
        "promptPath": str(prompt_path),
    }


# ---------------------------------------------------------------------------
# Step 2: extract-api (Laptop Gemini REST API — 1 photo per call, resumable JSONL)
# ---------------------------------------------------------------------------


def _guess_mime(path: Path) -> str:
    ext = path.suffix.lower()
    if ext == ".webp":
        return "image/webp"
    if ext in (".jpg", ".jpeg"):
        return "image/jpeg"
    if ext == ".png":
        return "image/png"
    return "application/octet-stream"


def call_gemini_single_ticket(
    image_path: Path,
    api_key: str,
    model: str = "gemini-2.5-flash",
    timeout_sec: int = 60,
    max_retries: int = 3,
) -> Dict[str, Any]:
    """
    표준 라이브러리 urllib만 사용해 Gemini REST API로 단일 티켓 이미지를 정형 JSON 추출합니다.
    429/500/503 발생 시 지수 백오프로 재시도합니다.
    """
    img_b64 = base64.b64encode(image_path.read_bytes()).decode("ascii")
    mime_type = _guess_mime(image_path)
    single_instruction = (
        GEMINI_TICKET_PROMPT
        + "\n\n[단일 이미지 API 모드]\n"
        + "첨부된 티켓 이미지 1장만 분석해, JSON 배열이 아닌 단일 JSON 객체(`{...}`)로 반환하세요."
    )

    payload = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"text": single_instruction},
                    {"inline_data": {"mime_type": mime_type, "data": img_b64}},
                ],
            }
        ],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
            "responseSchema": GEMINI_SINGLE_TICKET_RESPONSE_SCHEMA,
        },
    }

    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model}:generateContent?key={api_key}"
    )
    body = json.dumps(payload).encode("utf-8")

    last_err: Optional[Exception] = None
    for attempt in range(max_retries + 1):
        req = urllib.request.Request(
            url,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                resp_json = json.loads(resp.read().decode("utf-8"))
            candidates = resp_json.get("candidates") or []
            if not candidates:
                raise ValueError(f"Gemini 응답에 candidates가 없습니다: {resp_json}")
            parts = candidates[0].get("content", {}).get("parts") or []
            text_parts = [p.get("text", "") for p in parts if isinstance(p, dict) and p.get("text")]
            parsed = parse_json_from_llm_text("\n".join(text_parts))
            if isinstance(parsed, list) and parsed:
                parsed = parsed[0]
            if not isinstance(parsed, dict):
                raise ValueError("Gemini 단일 티켓 응답이 JSON 객체가 아닙니다.")
            return strip_forbidden_keys(parsed)
        except urllib.error.HTTPError as err:
            last_err = err
            if err.code in (429, 500, 502, 503, 504) and attempt < max_retries:
                time.sleep(1.5 * (2**attempt))
                continue
            detail = ""
            try:
                detail = err.read().decode("utf-8", errors="replace")[:300]
            except Exception:
                pass
            raise RuntimeError(f"Gemini API HTTP {err.code}: {detail}") from err
        except Exception as err:
            last_err = err
            if attempt < max_retries:
                time.sleep(1.0 * (2**attempt))
                continue
            raise

    raise RuntimeError(f"Gemini API 호출 실패: {last_err}")


def load_jsonl_records(jsonl_path: Path) -> Dict[str, Dict[str, Any]]:
    records: Dict[str, Dict[str, Any]] = {}
    if not jsonl_path.is_file():
        return records
    for line in jsonl_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            row = json.loads(line)
            key = row.get("bundleFile")
            if isinstance(key, str) and key:
                records[key] = row
        except json.JSONDecodeError:
            continue
    return records


def extract_tickets_via_api(
    work_dir: Path,
    api_key: str,
    model: str = "gemini-2.5-flash",
    retry_pro_model: Optional[str] = None,
    concurrency: int = 3,
    limit: Optional[int] = None,
) -> Dict[str, Any]:
    manifest_path = work_dir / "manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"먼저 prepare 명령을 실행해 manifest.json을 생성하세요: {manifest_path}")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    entries: List[Dict[str, Any]] = manifest.get("entries") or []
    bundle_dir = work_dir / "photo_bundle"
    jsonl_path = work_dir / "extracted_api.jsonl"

    done_map = load_jsonl_records(jsonl_path)
    pending = [e for e in entries if e["bundleFile"] not in done_map]
    if limit is not None and limit > 0:
        pending = pending[:limit]

    succeeded = 0
    failed = 0

    def _worker(entry: Dict[str, Any], target_model: str) -> Tuple[Dict[str, Any], Optional[Dict[str, Any]], Optional[str]]:
        img_path = bundle_dir / entry["bundleFile"]
        try:
            extracted = call_gemini_single_ticket(img_path, api_key=api_key, model=target_model)
            return entry, extracted, None
        except Exception as err:
            return entry, None, str(err)

    if pending:
        with jsonl_path.open("a", encoding="utf-8") as out_f:
            with ThreadPoolExecutor(max_workers=max(1, min(concurrency, 8))) as pool:
                futures = [pool.submit(_worker, entry, model) for entry in pending]
                for idx, fut in enumerate(as_completed(futures), start=1):
                    entry, extracted, err_msg = fut.result()
                    if extracted is not None:
                        row = {
                            "bundleFile": entry["bundleFile"],
                            "ticketIndex": entry["ticketIndex"],
                            "model": model,
                            "extractedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
                            "data": extracted,
                        }
                        out_f.write(json.dumps(row, ensure_ascii=False) + "\n")
                        out_f.flush()
                        done_map[entry["bundleFile"]] = row
                        succeeded += 1
                        print(
                            f"[{idx}/{len(pending)}] OK {entry['bundleFile']} -> "
                            f"{extracted.get('title') or '?'} ({extracted.get('watchedDate') or '?'})"
                        )
                    else:
                        failed += 1
                        print(f"[{idx}/{len(pending)}] FAIL {entry['bundleFile']}: {err_msg}", file=sys.stderr)

    # 선택: needsCheck=True 항목만 Pro 모델로 2차 정밀 재판독
    pro_retried = 0
    if retry_pro_model:
        to_retry = [
            e
            for e in entries
            if e["bundleFile"] in done_map
            and done_map[e["bundleFile"]].get("model") != retry_pro_model
            and bool((done_map[e["bundleFile"]].get("data") or {}).get("needsCheck"))
        ]
        if to_retry:
            print(f"\nneedsCheck=true 항목 {len(to_retry)}건을 {retry_pro_model}로 2차 정밀 판독합니다...")
            with jsonl_path.open("a", encoding="utf-8") as out_f:
                with ThreadPoolExecutor(max_workers=max(1, min(concurrency, 4))) as pool:
                    futures = [pool.submit(_worker, entry, retry_pro_model) for entry in to_retry]
                    for entry, extracted, err_msg in (f.result() for f in as_completed(futures)):
                        if extracted is not None:
                            row = {
                                "bundleFile": entry["bundleFile"],
                                "ticketIndex": entry["ticketIndex"],
                                "model": retry_pro_model,
                                "extractedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
                                "data": extracted,
                            }
                            out_f.write(json.dumps(row, ensure_ascii=False) + "\n")
                            out_f.flush()
                            done_map[entry["bundleFile"]] = row
                            pro_retried += 1
                        else:
                            print(f"2차 판독 실패 {entry['bundleFile']}: {err_msg}", file=sys.stderr)

    return {
        "totalEntries": len(entries),
        "alreadyDoneBeforeRun": len(entries) - len(pending) if limit is None else len(done_map) - succeeded,
        "newlyExtracted": succeeded,
        "failed": failed,
        "proRetried": pro_retried,
        "jsonlPath": str(jsonl_path),
    }


# ---------------------------------------------------------------------------
# Step 3: build (Validate, Match Existing DB, Generate HTML Report + tickets_import.json)
# ---------------------------------------------------------------------------


def _normalize_ticket_object(raw_ticket: Any, bundle_file: str) -> Dict[str, Any]:
    t = strip_forbidden_keys(raw_ticket) if isinstance(raw_ticket, dict) else {}
    seat = normalize_text(t.get("seat")).strip()[:120]
    seat_grade = normalize_text(t.get("seatGrade")).strip()[:60]
    price = normalize_int_in_range(t.get("price"), 0, 10_000_000)
    discount_type = normalize_text(t.get("discountType")).strip()[:100]
    booking_channel = normalize_text(t.get("bookingChannel")).strip()[:80]
    cast_raw = t.get("cast") if isinstance(t.get("cast"), list) else []
    cast = dedupe_non_empty(cast_raw, max_items=40, max_len=80)
    production = normalize_text(t.get("production")).strip()[:120]

    out: Dict[str, Any] = {
        "photoFileIds": [f"bundle:{bundle_file}"],
    }
    if seat:
        out["seat"] = seat
    if seat_grade:
        out["seatGrade"] = seat_grade
    if price is not None:
        out["price"] = price
    if discount_type:
        out["discountType"] = discount_type
    if booking_channel:
        out["bookingChannel"] = booking_channel
    if cast:
        out["cast"] = cast
    if production:
        out["production"] = production
    return out


def load_batch_gemini_jsons(
    gemini_json_dir: Path,
    manifest_entries: Sequence[Dict[str, Any]],
) -> Dict[str, Dict[str, Any]]:
    """
    외부 Gemini 웹/Gem에서 복사해 저장한 batch_XX.json 파일들을 읽어 bundleFile 기준으로 매핑합니다.
    """
    by_batch_and_idx: Dict[Tuple[str, int], str] = {}
    by_bundle_name: Dict[str, str] = {}
    for entry in manifest_entries:
        by_batch_and_idx[(entry["batchName"], int(entry["batchPhotoIndex"]))] = entry["bundleFile"]
        by_bundle_name[entry["bundleFile"]] = entry["bundleFile"]

    mapped: Dict[str, Dict[str, Any]] = {}
    if not gemini_json_dir.is_dir():
        return mapped

    for jf in sorted(gemini_json_dir.glob("*.json")):
        raw_text = jf.read_text(encoding="utf-8")
        parsed = parse_json_from_llm_text(raw_text)
        items = parsed if isinstance(parsed, list) else [parsed]
        batch_stem = jf.stem  # 예: 'batch_01'

        for fallback_idx, item in enumerate(items, start=1):
            if not isinstance(item, dict):
                continue
            cleaned = strip_forbidden_keys(item)
            bundle_file: Optional[str] = None

            explicit_file = normalize_text(cleaned.get("bundleFile") or cleaned.get("photoFile")).strip()
            if explicit_file in by_bundle_name:
                bundle_file = explicit_file
            else:
                photo_idx = normalize_int_in_range(cleaned.get("photoIndex"), 1, 10000) or fallback_idx
                bundle_file = by_batch_and_idx.get((batch_stem, photo_idx))
                if not bundle_file and len(manifest_entries) >= photo_idx and not batch_stem.startswith("batch_"):
                    bundle_file = manifest_entries[photo_idx - 1]["bundleFile"]

            if bundle_file:
                mapped[bundle_file] = cleaned

    return mapped


def match_against_existing_reviews(
    existing_reviews: Sequence[Dict[str, Any]],
    watched_date: str,
    title: str,
    show_time: str,
) -> Tuple[str, Optional[Dict[str, Any]], List[Dict[str, Any]]]:
    """
    기존 theater_db.json의 후기와 3중 매칭(날짜 + 정규화 제목 + 시작 시각)을 수행한다.
    반환: ('matched', matched_review, [matched_review])
        | ('new', None, [])
        | ('ambiguous', None, candidates)
    """
    target_key = normalize_play_title_key(title)
    if not target_key:
        return "new", None, []

    candidates = [
        r
        for r in existing_reviews
        if r.get("watchedDate") == watched_date
        and normalize_play_title_key(str(r.get("title", ""))) == target_key
    ]
    if not candidates:
        return "new", None, []

    in_time = extract_primary_show_time(show_time)
    if in_time:
        exact = [r for r in candidates if extract_primary_show_time(str(r.get("showTime", ""))) == in_time]
        if len(exact) == 1:
            return "matched", exact[0], exact
        if len(exact) > 1:
            return "ambiguous", None, exact

    if len(candidates) == 1:
        sole = candidates[0]
        sole_time = extract_primary_show_time(str(sole.get("showTime", "")))
        if not in_time or not sole_time:
            return "matched", sole, [sole]
        # 같은 날 동일 작품이지만 시작 시각이 명시적으로 다름 (예: 14:00 vs 19:00 종일반) -> 신규 공연으로 인정
        return "new", None, []

    return "ambiguous", None, candidates


def _render_review_report_html(
    report_rows: Sequence[Dict[str, Any]],
    summary: Dict[str, Any],
    unknown_venues: Sequence[str],
) -> str:
    status_badge = {
        "matched_existing": ("기존 후기 연결", "#047857", "#d1fae5"),
        "new_ticket_only": ("신규 티켓 기록", "#7c2d12", "#fef3c7"),
        "needs_manual_check": ("검수 필요 (Import 보류)", "#b91c1c", "#fee2e2"),
    }
    rows_html: List[str] = []
    for row in report_rows:
        label, fg, bg = status_badge.get(row["status"], (row["status"], "#374151", "#f3f4f6"))
        ticket = row.get("ticket") or {}
        price = ticket.get("price")
        price_str = "무료(초대)" if price == 0 else (f"{price:,}원" if isinstance(price, int) else "-")
        meta_parts = [
            x
            for x in [
                ticket.get("seatGrade"),
                ticket.get("seat"),
                price_str if price is not None else None,
                ticket.get("discountType"),
                ticket.get("bookingChannel"),
                ticket.get("production"),
            ]
            if x
        ]
        issues = ", ".join(row.get("issues") or [])
        note = row.get("ocrNote") or ""
        matched_info = ""
        if row.get("matchedReviewTitle"):
            matched_info = f"<div class='sub'>연결 대상: {html.escape(row['matchedReviewTitle'])} ({html.escape(row.get('matchedReviewId', ''))})</div>"

        rows_html.append(
            f"<tr>"
            f"<td><img src='photo_bundle/{html.escape(row['bundleFile'])}' alt='{html.escape(row['bundleFile'])}' />"
            f"<div class='mono'>{html.escape(row['bundleFile'])}</div></td>"
            f"<td><span class='badge' style='color:{fg};background:{bg}'>{html.escape(label)}</span>{matched_info}</td>"
            f"<td><strong>{html.escape(row.get('title') or '(제목 없음)')}</strong>"
            f"<div class='sub'>{html.escape(row.get('watchedDate') or '(날짜 없음)')} {html.escape(row.get('showTime') or '')}</div>"
            f"<div class='sub'>{html.escape(row.get('venue') or '(공연장 없음)')}</div></td>"
            f"<td class='meta'>{html.escape(' · '.join(meta_parts) or '-')}</td>"
            f"<td class='warn'>{html.escape(issues)}{('<br/>' + html.escape(note)) if note else ''}</td>"
            f"</tr>"
        )

    venues_html = (
        "<p class='sub'>기존 DB에 없는 신규 공연장 표기 후보 (Import 후 설정 → 공연장 일괄 정리 권장): "
        + ", ".join(f"<code>{html.escape(v)}</code>" for v in unknown_venues)
        + "</p>"
        if unknown_venues
        else ""
    )

    return f"""<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<title>JH Dress Circle 티켓 Import 사전 검수 리포트</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif; margin: 24px; background: #faf8f6; color: #1f1b1a; }}
  h1 {{ font-size: 20px; margin-bottom: 8px; }}
  .stats {{ display: flex; flex-wrap: wrap; gap: 12px; margin: 16px 0; }}
  .card {{ background: #fff; border: 1px solid #e7e2dd; border-radius: 12px; padding: 12px 16px; min-width: 140px; }}
  .card .n {{ font-size: 22px; font-weight: 700; margin-top: 4px; }}
  table {{ width: 100%; border-collapse: collapse; background: #fff; border-radius: 12px; overflow: hidden; border: 1px solid #e7e2dd; }}
  th, td {{ padding: 10px 12px; border-bottom: 1px solid #eeeae6; text-align: left; vertical-align: top; font-size: 13px; }}
  th {{ background: #f4efe9; font-size: 12px; }}
  img {{ width: 88px; height: 88px; object-fit: cover; border-radius: 8px; border: 1px solid #ddd; }}
  .badge {{ display: inline-block; padding: 3px 8px; border-radius: 999px; font-weight: 700; font-size: 11px; }}
  .mono {{ font-family: ui-monospace, monospace; font-size: 11px; color: #666; margin-top: 4px; }}
  .sub {{ font-size: 12px; color: #666; margin-top: 3px; }}
  .meta {{ font-size: 12px; color: #333; }}
  .warn {{ font-size: 12px; color: #b91c1c; }}
</style>
</head>
<body>
  <h1>JH Dress Circle 티켓 Import 사전 검수 리포트</h1>
  <div class="stats">
    <div class="card"><div>전체 대상</div><div class="n">{summary['totalProcessed']}건</div></div>
    <div class="card"><div>기존 후기 티켓 연결</div><div class="n" style="color:#047857">{summary['matchedExistingCount']}건</div></div>
    <div class="card"><div>신규 티켓 기록</div><div class="n" style="color:#7c2d12">{summary['newTicketOnlyCount']}건</div></div>
    <div class="card"><div>검수 필요 (보류)</div><div class="n" style="color:#b91c1c">{summary['needsManualCheckCount']}건</div></div>
  </div>
  {venues_html}
  <table>
    <thead>
      <tr><th>티켓 사진</th><th>분류</th><th>공연 기본 정보</th><th>추출된 티켓 정보</th><th>검수 메모</th></tr>
    </thead>
    <tbody>
      {''.join(rows_html)}
    </tbody>
  </table>
</body>
</html>
"""


def build_ticket_import_bundle(
    work_dir: Path,
    gemini_json_dir: Optional[Path] = None,
    existing_db_path: Optional[Path] = None,
    manual_fixes_path: Optional[Path] = None,
    include_needs_check: bool = False,
) -> Dict[str, Any]:
    manifest_path = work_dir / "manifest.json"
    if not manifest_path.is_file():
        raise FileNotFoundError(f"manifest.json이 없습니다: {manifest_path}")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    entries: List[Dict[str, Any]] = manifest.get("entries") or []
    bundle_dir = work_dir / "photo_bundle"

    # 1) 추출 데이터 병합 (API JSONL < 배치 JSON < 수동 보정 파일 순으로 우선)
    extracted_by_file: Dict[str, Dict[str, Any]] = {}
    api_jsonl = work_dir / "extracted_api.jsonl"
    if api_jsonl.is_file():
        for bundle_file, row in load_jsonl_records(api_jsonl).items():
            if isinstance(row.get("data"), dict):
                extracted_by_file[bundle_file] = strip_forbidden_keys(row["data"])

    json_dir = gemini_json_dir or (work_dir / "gemini_json")
    for bundle_file, item in load_batch_gemini_jsons(json_dir, entries).items():
        extracted_by_file[bundle_file] = item

    if manual_fixes_path and manual_fixes_path.is_file():
        raw_fixes = json.loads(manual_fixes_path.read_text(encoding="utf-8"))
        fix_items = raw_fixes if isinstance(raw_fixes, list) else raw_fixes.get("items", [])
        for item in fix_items:
            if isinstance(item, dict) and item.get("bundleFile"):
                extracted_by_file[str(item["bundleFile"])] = strip_forbidden_keys(item)

    # 2) 기존 theater_db.json 로드 (선택)
    existing_reviews: List[Dict[str, Any]] = []
    existing_venue_set = set()
    if existing_db_path and existing_db_path.is_file():
        existing_db = json.loads(existing_db_path.read_text(encoding="utf-8"))
        existing_reviews = list(existing_db.get("reviews") or [])
        existing_venue_set = {
            normalize_text(r.get("venue", "")).strip()
            for r in existing_reviews
            if normalize_text(r.get("venue", "")).strip()
        }

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    import_reviews: List[Dict[str, Any]] = []
    manual_check_items: List[Dict[str, Any]] = []
    report_rows: List[Dict[str, Any]] = []
    seen_post_keys: Dict[str, int] = {}
    unknown_venues_set = set()

    matched_existing_count = 0
    new_ticket_only_count = 0

    for entry in entries:
        bundle_file = entry["bundleFile"]
        raw = extracted_by_file.get(bundle_file)
        if not raw:
            continue

        issues: List[str] = []
        if not (bundle_dir / bundle_file).is_file():
            issues.append(f"photo_bundle/{bundle_file} 파일 누락")

        title = normalize_text(raw.get("title")).strip()[:200]
        watched_date = normalize_watched_date(raw.get("watchedDate"))
        show_time = normalize_show_time(raw.get("showTime"))
        venue = normalize_text(raw.get("venue")).strip()[:200]
        runtime_min = normalize_int_in_range(raw.get("runtimeMin"), 1, 1440)
        ticket_obj = _normalize_ticket_object(raw.get("ticket"), bundle_file)

        if not title:
            issues.append("제목 누락")
        if not watched_date:
            issues.append("관람일 누락 또는 달력 형식 오류")
        if not venue:
            issues.append("공연장 누락")

        ocr_needs_check = bool(raw.get("needsCheck"))
        uncertain_fields = [normalize_text(f).strip() for f in (raw.get("uncertainFields") or []) if f]
        ocr_note = normalize_text(raw.get("ocrNote")).strip()
        if ocr_needs_check and not include_needs_check:
            issues.append(
                f"Gemini 검수 플래그({', '.join(uncertain_fields) if uncertain_fields else '확인 필요'})"
            )

        # 기존 후기 매칭 확인 (필수 필드가 유효할 때)
        match_status = "new"
        matched_review: Optional[Dict[str, Any]] = None
        ambiguous_candidates: List[Dict[str, Any]] = []
        explicit_target_id = normalize_text(raw.get("targetReviewId")).strip()

        if explicit_target_id and existing_reviews:
            found = next((r for r in existing_reviews if r.get("id") == explicit_target_id), None)
            if found:
                match_status = "matched"
                matched_review = found
        elif watched_date and title and existing_reviews:
            match_status, matched_review, ambiguous_candidates = match_against_existing_reviews(
                existing_reviews, watched_date, title, show_time
            )
            if match_status == "ambiguous":
                issues.append(
                    f"동일 날짜/작품 기존 후기 {len(ambiguous_candidates)}건 중 대상 불명확 (targetReviewId 지정 필요)"
                )

        if issues:
            manual_entry = {
                "bundleFile": bundle_file,
                "ticketIndex": entry["ticketIndex"],
                "title": title,
                "watchedDate": watched_date or raw.get("watchedDate"),
                "showTime": show_time or raw.get("showTime"),
                "venue": venue,
                "runtimeMin": runtime_min,
                "ticket": {k: v for k, v in ticket_obj.items() if k != "photoFileIds"},
                "needsCheck": False,  # 사람이 수정 후 바로 manual_fixes.json으로 재투입할 수 있게 false 템플릿 제공
                "issues": issues,
                "ocrNote": ocr_note,
            }
            if ambiguous_candidates:
                manual_entry["candidateReviewIds"] = [
                    {
                        "id": c.get("id"),
                        "title": c.get("title"),
                        "watchedDate": c.get("watchedDate"),
                        "showTime": c.get("showTime"),
                    }
                    for c in ambiguous_candidates
                ]
                manual_entry["targetReviewId"] = ""
            manual_check_items.append(manual_entry)
            report_rows.append(
                {
                    "bundleFile": bundle_file,
                    "status": "needs_manual_check",
                    "title": title,
                    "watchedDate": watched_date or str(raw.get("watchedDate") or ""),
                    "showTime": show_time,
                    "venue": venue,
                    "ticket": ticket_obj,
                    "issues": issues,
                    "ocrNote": ocr_note,
                }
            )
            continue

        assert watched_date is not None
        if existing_venue_set and venue not in existing_venue_set:
            unknown_venues_set.add(venue)

        if match_status == "matched" and matched_review is not None:
            # 기존 후기 ID를 그대로 유지해 앱 merge 시 본문·커튼콜 사진은 보존하고 ticket만 패치 병합
            matched_existing_count += 1
            patch_review: Dict[str, Any] = {
                "id": matched_review["id"],
                "title": matched_review["title"],
                "watchedDate": matched_review["watchedDate"],
                "personalCode": matched_review.get("personalCode", ""),
                "showTime": show_time or matched_review.get("showTime", ""),
                "runtimeMin": runtime_min if runtime_min is not None else matched_review.get("runtimeMin"),
                "venue": matched_review["venue"],
                "selectionReason": matched_review.get("selectionReason", ""),
                "oneLiner": matched_review.get("oneLiner", ""),
                "critique": matched_review.get(
                    "critique",
                    {"directionAndScript": "", "acting": "", "stagecraft": ""},
                ),
                "recommendation": matched_review.get("recommendation", ""),
                "recommendationStatus": matched_review.get("recommendationStatus", "unspecified"),
                "postscripts": matched_review.get("postscripts", []),
                "hashtags": matched_review.get("hashtags", []),
                "hideHashtagsOnCopy": bool(matched_review.get("hideHashtagsOnCopy", False)),
                "internalThemes": matched_review.get("internalThemes", []),
                "ticket": ticket_obj,
                "sourceMeta": matched_review.get("sourceMeta")
                or {"importedFrom": "ticket", "postKey": f"ticket-patch:{matched_review['id']}"},
                "createdAt": matched_review.get("createdAt") or now_iso,
                "updatedAt": now_iso,
            }
            if matched_review.get("photoFileIds"):
                patch_review["photoFileIds"] = matched_review["photoFileIds"]

            import_reviews.append(patch_review)
            report_rows.append(
                {
                    "bundleFile": bundle_file,
                    "status": "matched_existing",
                    "matchedReviewId": matched_review["id"],
                    "matchedReviewTitle": matched_review["title"],
                    "title": title,
                    "watchedDate": watched_date,
                    "showTime": show_time,
                    "venue": venue,
                    "ticket": ticket_obj,
                    "issues": [],
                    "ocrNote": ocr_note,
                }
            )
        else:
            new_ticket_only_count += 1
            base_key = f"ticket:{watched_date.replace('-', '')}_{show_time or 'notime'}_{normalize_play_title_key(title)}"
            seq = seen_post_keys.get(base_key, 0) + 1
            seen_post_keys[base_key] = seq
            post_key = base_key if seq == 1 else f"{base_key}_{seq}"

            # 결정적 UUIDv5 생성으로 동일 파일 재빌드 시 ID 일관성 확보
            det_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"jh-dress-circle:{post_key}"))
            new_review: Dict[str, Any] = {
                "id": det_id,
                "title": title,
                "watchedDate": watched_date,
                "personalCode": "",
                "showTime": show_time,
                "runtimeMin": runtime_min,
                "venue": venue,
                "selectionReason": "",
                "oneLiner": "",
                "critique": {
                    "directionAndScript": "",
                    "acting": "",
                    "stagecraft": "",
                },
                "recommendation": "",
                "recommendationStatus": "unspecified",
                "postscripts": [],
                "hashtags": [],
                "hideHashtagsOnCopy": False,
                "internalThemes": [],
                "ticket": ticket_obj,
                "sourceMeta": {
                    "importedFrom": "ticket",
                    "postKey": post_key,
                },
                "createdAt": now_iso,
                "updatedAt": now_iso,
            }
            import_reviews.append(new_review)
            report_rows.append(
                {
                    "bundleFile": bundle_file,
                    "status": "new_ticket_only",
                    "title": title,
                    "watchedDate": watched_date,
                    "showTime": show_time,
                    "venue": venue,
                    "ticket": ticket_obj,
                    "issues": [],
                    "ocrNote": ocr_note,
                }
            )

    # 동일 기존 후기에 티켓 사진이 2장(앞·뒤 등) 매칭된 경우 ID 중복 방지 합병
    deduped_reviews: List[Dict[str, Any]] = []
    review_by_id: Dict[str, Dict[str, Any]] = {}
    for rev in import_reviews:
        rid = rev["id"]
        if rid in review_by_id:
            prev = review_by_id[rid]
            prev_t = prev.get("ticket") or {}
            next_t = rev.get("ticket") or {}
            merged_photos = dedupe_non_empty(
                list(prev_t.get("photoFileIds") or []) + list(next_t.get("photoFileIds") or []),
                max_items=5,
                max_len=300,
            )
            merged_cast = dedupe_non_empty(
                list(prev_t.get("cast") or []) + list(next_t.get("cast") or []),
                max_items=40,
                max_len=80,
            )
            merged_t = {**prev_t, **{k: v for k, v in next_t.items() if v is not None}}
            if merged_photos:
                merged_t["photoFileIds"] = merged_photos
            if merged_cast:
                merged_t["cast"] = merged_cast
            prev["ticket"] = merged_t
        else:
            review_by_id[rid] = rev
            deduped_reviews.append(rev)

    deduped_reviews.sort(key=lambda r: (r["watchedDate"], r.get("showTime", "")), reverse=True)

    db_payload = {
        "metadata": {
            "schemaVersion": 1,
            "appName": "JH Dress Circle",
            "lastModifiedAt": now_iso,
            "lastBackupAt": None,
            "embeddingWorkerUrl": None,
        },
        "reviews": deduped_reviews,
    }

    output_db_path = work_dir / "tickets_import.json"
    output_db_path.write_text(json.dumps(db_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    manual_path = work_dir / "needs_manual_check.json"
    manual_path.write_text(json.dumps(manual_check_items, ensure_ascii=False, indent=2), encoding="utf-8")

    summary = {
        "totalProcessed": len(report_rows),
        "importReadyCount": len(deduped_reviews),
        "matchedExistingCount": matched_existing_count,
        "newTicketOnlyCount": new_ticket_only_count,
        "needsManualCheckCount": len(manual_check_items),
        "unknownVenues": sorted(unknown_venues_set),
        "outputDbPath": str(output_db_path),
        "manualCheckPath": str(manual_path),
        "reportHtmlPath": str(work_dir / "review_report.html"),
    }

    report_html = _render_review_report_html(report_rows, summary, summary["unknownVenues"])
    (work_dir / "review_report.html").write_text(report_html, encoding="utf-8")

    return summary


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="JH Dress Circle 실물 연극 티켓 전처리 · Gemini 추출 · Import 번들 생성기"
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_prep = sub.add_parser("prepare", help="원본 티켓 사진을 1024px WebP로 변환하고 manifest/배치를 생성")
    p_prep.add_argument("--photos-dir", required=True, type=Path, help="원본 티켓 사진 폴더 경로")
    p_prep.add_argument("--work-dir", required=True, type=Path, help="작업 출력 폴더 (프로젝트 밖 경로 권장)")
    p_prep.add_argument("--batch-size", type=int, default=DEFAULT_BATCH_SIZE, help="배치당 사진 수 (기본 12)")
    p_prep.add_argument(
        "--make-numbered-copies",
        action="store_true",
        help="외부 Gemini 웹/Gem 수동 업로드용 번호표([#01]) 임시 복사본을 gemini_batches/에 함께 생성",
    )

    p_api = sub.add_parser("extract-api", help="Gemini REST API로 티켓 사진 1장씩 자동 추출 (JSONL 이어하기 지원)")
    p_api.add_argument("--work-dir", required=True, type=Path, help="prepare로 만든 작업 폴더")
    p_api.add_argument("--api-key", default=None, help="Gemini API 키 (미지정 시 GEMINI_API_KEY 환경변수 사용)")
    p_api.add_argument("--model", default="gemini-2.5-flash", help="1차 추출 모델 (기본 gemini-2.5-flash)")
    p_api.add_argument(
        "--retry-pro-model",
        default=None,
        help="needsCheck=true 항목만 2차 정밀 판독할 모델 (예: gemini-2.5-pro)",
    )
    p_api.add_argument("--concurrency", type=int, default=3, help="동시 호출 수 (기본 3, 최대 8)")
    p_api.add_argument("--limit", type=int, default=None, help="테스트용 최대 처리 장수 제한")

    p_build = sub.add_parser("build", help="추출 JSON 검증 · 기존 DB 매칭 · 검수 리포트 및 tickets_import.json 생성")
    p_build.add_argument("--work-dir", required=True, type=Path, help="prepare로 만든 작업 폴더")
    p_build.add_argument(
        "--gemini-json-dir",
        type=Path,
        default=None,
        help="외부 Gemini 웹/Gem 배치 JSON 저장 폴더 (기본 <work-dir>/gemini_json)",
    )
    p_build.add_argument(
        "--existing-db",
        type=Path,
        default=None,
        help="기존 Dress Circle에서 내보낸 theater_db.json (지정 시 기존 후기와 자동 티켓 연결)",
    )
    p_build.add_argument(
        "--manual-fixes",
        type=Path,
        default=None,
        help="needs_manual_check.json을 수정한 보정 파일 경로",
    )
    p_build.add_argument(
        "--include-needs-check",
        action="store_true",
        help="필수 필드가 유효하면 Gemini needsCheck=true 항목도 바로 tickets_import.json에 포함",
    )

    p_prompt = sub.add_parser("prompt", help="외부 Gemini 복사용 티켓 추출 프롬프트 출력")
    p_prompt.add_argument("--out", type=Path, default=None, help="파일로 저장할 경로 (미지정 시 stdout)")

    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.command == "prompt":
        if args.out:
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_text(GEMINI_TICKET_PROMPT, encoding="utf-8")
            print(f"프롬프트를 저장했습니다: {args.out}")
        else:
            print(GEMINI_TICKET_PROMPT)
        return 0

    if args.command == "prepare":
        res = prepare_ticket_photos(
            photos_dir=args.photos_dir.expanduser(),
            work_dir=args.work_dir.expanduser(),
            batch_size=args.batch_size,
            make_numbered_copies=args.make_numbered_copies,
        )
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0

    if args.command == "extract-api":
        api_key = args.api_key or os.environ.get("GEMINI_API_KEY", "").strip()
        if not api_key:
            print("오류: --api-key 또는 GEMINI_API_KEY 환경변수가 필요합니다.", file=sys.stderr)
            return 2
        res = extract_tickets_via_api(
            work_dir=args.work_dir.expanduser(),
            api_key=api_key,
            model=args.model,
            retry_pro_model=args.retry_pro_model,
            concurrency=args.concurrency,
            limit=args.limit,
        )
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0

    if args.command == "build":
        res = build_ticket_import_bundle(
            work_dir=args.work_dir.expanduser(),
            gemini_json_dir=args.gemini_json_dir.expanduser() if args.gemini_json_dir else None,
            existing_db_path=args.existing_db.expanduser() if args.existing_db else None,
            manual_fixes_path=args.manual_fixes.expanduser() if args.manual_fixes else None,
            include_needs_check=args.include_needs_check,
        )
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
