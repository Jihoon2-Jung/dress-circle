#!/usr/bin/env python3
"""
JH Dress Circle — 기존 인스타그램 관극 후기(151건) 9단 구조화 이관 · 사진 WebP 번들링 · 로컬 검수 서버

파이프라인 (API 비용 0원):
1단계 (오프라인 결정적 파싱):
  - Meta/Instagram Export(posts_*.json, archived_posts.json) 로드 및 Latin-1 Mojibake 복구
  - 2021-11-26 이후 정식 관극 후기 선별 (비관극/와인/스태프 참여 회고 자동 제외)
  - 4줄 헤더(제목 / YYYYMMDD[-개인코드] 시각[(런타임)] / 공연장 / 선택이유), '+' 부록, '#' 해시태그 분리
  - 개인코드(personalCode)는 절대 정수 변환/변조하지 않고 원형 문자열 그대로 보존
2단계 (무료 외부 채팅 AI 라운드트립):
  - 본문(도입·비평 3축·추천·내부테마) 정제용 배치 프롬프트(ai_prompts/ai_prompt_batch_XX.txt) 생성
  - 외부 AI JSON 응답을 postKey 기준으로 검증 반영 (--apply-ai-json 또는 로컬 UI 모달)
3단계 (로컬 검수 UI & theater_db.json + 1024px WebP photo_bundle/ 내보내기):
  - 127.0.0.1:8767 로컬 서버에서 인스타 원문·사진 vs 9단 구조화·재조립 Diff 검수
  - theater_db.json(스키마 v1, 별점 필드 금지) + photo_bundle/*.webp 일괄 압축 생성
  - 앱 [설정 → theater_db.json 가져오기 → photo_bundle 일괄 업로드]로 Google Drive 자동 동기화

보안:
- 인스타 Export 폴더, theater_db*.json, insta_theater_work/, ai_prompts/, photo_bundle/ 등
  개인 데이터는 반드시 프로젝트 밖(예: ~/Documents/)에서만 처리하고 Public 저장소에 커밋하지 마세요.
"""

from __future__ import annotations

import argparse
import datetime as dt
import difflib
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import unicodedata
import urllib.parse
import uuid
import webbrowser
from typing import Any, Dict, List, Optional, Sequence, Tuple

KST_TZ = dt.timezone(dt.timedelta(hours=9))
DEFAULT_MIN_DATE = "2021-11-26"
SUPPORTED_IMG_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".heic"}
FORBIDDEN_RATING_KEYS = {"rating", "score", "stars", "starRating", "grade"}
VALID_RECOMMENDATION_STATUSES = {
    "recommended",
    "mixed",
    "not_recommended",
    "unspecified",
}

# 정식 관극 헤더 2줄 패턴:
# 예) 20250412-12 19:30 / 20250412-2.9 15:00, 19:00 / 20250412-2-1 19:30 (110분) / 20250412 19:30
SCHEDULE_LINE_RE = re.compile(
    r"^(20\d{2})(\d{2})(\d{2})"
    r"(?:-([^\s]+))?"
    r"\s+"
    r"(\d{1,2}:\d{2}(?:\s*[,/~·]\s*\d{1,2}:\d{2})*)"
    r"(?:\s*\((\d{1,4})\s*분?\))?"
    r"\s*$"
)

# 구 포맷 보조 패턴: YYYYMMDD HH:MM-code (일부 초기 게시물 대응)
SCHEDULE_ALT_RE = re.compile(
    r"^(20\d{2})(\d{2})(\d{2})\s+(\d{1,2}:\d{2})-([^\s]+)(?:\s*\((\d{1,4})\s*분?\))?\s*$"
)

# 시간 생략 패턴: YYYYMMDD-code (단, YYYYMMDD-YYYYMMDD 날짜 범위는 제외)
SCHEDULE_NO_TIME_RE = re.compile(
    r"^(20\d{2})(\d{2})(\d{2})-([^\s]+)\s*$"
)

# 7자리 날짜 오타 패턴 (월 0 누락 '2025330-19 15:00' 또는 연도 1자리 누락 '2040814-1 20:00')
SCHEDULE_TYPO7_RE = re.compile(
    r"^(20\d{5})-([^\s]+)\s+(\d{1,2}:\d{2}(?:\s*[,/~·]\s*\d{1,2}:\d{2})*)(?:\s*\((\d{1,4})\s*분?\))?\s*$"
)

# 2021.11~2022.01 초기 컴팩트 패턴 (2번째 줄 이후에만 적용 — 와인 포스트 L1=YYYYMMDD와 완벽 구분)
EARLY_PURE_DATE_RE = re.compile(r"^(20\d{2})(\d{2})(\d{2})\s*$")
EARLY_DATE_SPACE_VENUE_RE = re.compile(r"^(20\d{2})(\d{2})(\d{2})\s+(.+?)\s*$")
EARLY_DOT_DATE_LEADING_RE = re.compile(r"^(20\d{2})\.(\d{1,2})\.(\d{1,2})\s+(.+?)\s*$")
EARLY_DOT_DATE_TRAILING_RE = re.compile(r"^(.+?)\s+(20\d{2})\.(\d{1,2})\.(\d{1,2})(?:\s+([^\d].*))?\s*$")

# 초기 헤더 끝부분에 붙는 동반자 이니셜(대문자 2글자 토큰 등) 정리
TRAILING_INITIALS_RE = re.compile(r"(?:\s+[A-Z]{2}(?:[,/\s]+[A-Z]{2})*)\s*$")

WINE_ONLY_RE = re.compile(
    r"#(?:와인|wine|와인스타그램|시음노트|와인테이스팅)\b|^\s*(?:시음\s*노트|테이스팅\s*노트)\b",
    re.I | re.M,
)

STAFF_RETROSPECTIVE_RE = re.compile(
    r"(?:조연출|연출부|무대감독|스태프|제작진|오퍼레이터).{0,20}(?:참여|회고|마무리|끝냈|소감|감사)"
)


# ---------------------------------------------------------------------------
# Normalization & Mojibake Recovery
# ---------------------------------------------------------------------------


def fix_instagram_mojibake(text: str) -> str:
    """Meta/Instagram Export JSON 특유의 Latin-1 인코딩 UTF-8 깨짐을 안전하게 복구합니다."""
    if not isinstance(text, str) or not text:
        return ""
    try:
        return text.encode("latin1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        pass

    out: List[str] = []
    buf = bytearray()
    for ch in text:
        cp = ord(ch)
        if cp <= 0xFF and (cp >= 0x80 or buf):
            buf.append(cp)
            continue
        if buf:
            try:
                out.append(bytes(buf).decode("utf-8"))
            except UnicodeDecodeError:
                out.append(bytes(buf).decode("latin1"))
            buf.clear()
        out.append(ch)
    if buf:
        try:
            out.append(bytes(buf).decode("utf-8"))
        except UnicodeDecodeError:
            out.append(bytes(buf).decode("latin1"))
    return "".join(out)


def normalize_text(text: str) -> str:
    return unicodedata.normalize("NFC", text).replace("\r\n", "\n").replace("\r", "\n")


def is_valid_calendar_date(date_str: str) -> bool:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_str):
        return False
    y, m, d = (int(p) for p in date_str.split("-"))
    try:
        dt.date(y, m, d)
        return 1950 <= y <= 2100
    except ValueError:
        return False


def format_timestamp_kst(ts: Optional[int]) -> Optional[str]:
    if not ts:
        return None
    try:
        return dt.datetime.fromtimestamp(int(ts), tz=KST_TZ).strftime("%Y-%m-%d")
    except (OSError, OverflowError, ValueError):
        return None


def sha256_hex(text: str) -> str:
    return hashlib.sha256(normalize_text(text).encode("utf-8")).hexdigest()


def make_post_key(account: str, ts: Optional[int], first_uri: str, caption: str) -> str:
    seed = f"{account}|{ts or 0}|{first_uri}|{normalize_text(caption)[:80]}"
    return hashlib.sha1(seed.encode("utf-8")).hexdigest()[:16]


# ---------------------------------------------------------------------------
# Instagram Export Loader
# ---------------------------------------------------------------------------


def _extract_raw_posts_from_json(raw: Any) -> List[Dict[str, Any]]:
    if isinstance(raw, list):
        return [item for item in raw if isinstance(item, dict)]
    if isinstance(raw, dict):
        for key in ("ig_archived_post_media", "ig_posts", "posts", "media"):
            val = raw.get(key)
            if isinstance(val, list):
                return [item for item in val if isinstance(item, dict)]
    return []


def _find_export_root_for_json(json_path: Path) -> Path:
    """posts_1.json이 속한 계정 export 루트 디렉터리를 찾습니다."""
    parents = [json_path.parent, *json_path.parents]
    for parent in parents:
        if (parent / "your_instagram_activity").is_dir():
            return parent
    for parent in parents:
        if (parent / "media" / "posts").is_dir():
            return parent
    return json_path.parent


def load_instagram_posts(export_dir: Path) -> List[Dict[str, Any]]:
    """
    인스타 Export 폴더(단일 계정 또는 복수 계정 상위 폴더)에서 posts_*.json 및 archived_posts.json을 로드합니다.
    """
    export_dir = export_dir.expanduser().resolve()
    json_files: List[Path] = []
    for pattern in ("**/posts_*.json", "**/archived_posts.json"):
        for path in sorted(export_dir.glob(pattern)):
            if path.is_file() and path not in json_files:
                json_files.append(path)

    loaded: List[Dict[str, Any]] = []
    seen_keys: set[str] = set()

    for json_path in json_files:
        export_root = _find_export_root_for_json(json_path)
        account = export_root.name
        is_archived = "archived" in json_path.name.lower()

        try:
            raw_data = json.loads(json_path.read_text(encoding="utf-8"))
        except Exception:
            continue

        for entry in _extract_raw_posts_from_json(raw_data):
            media_list = entry.get("media")
            if not isinstance(media_list, list):
                media_list = [entry]

            caption_raw = entry.get("title") or ""
            creation_ts = entry.get("creation_timestamp")
            media_paths: List[str] = []
            first_uri = ""

            for m in media_list:
                if not isinstance(m, dict):
                    continue
                if not caption_raw and m.get("title"):
                    caption_raw = m["title"]
                if not creation_ts and m.get("creation_timestamp"):
                    creation_ts = m["creation_timestamp"]
                uri = m.get("uri") or ""
                if isinstance(uri, str) and uri:
                    if not first_uri:
                        first_uri = uri
                    resolved = (export_root / uri).resolve()
                    if resolved.suffix.lower() in SUPPORTED_IMG_EXTS and resolved.is_file():
                        media_paths.append(str(resolved))

            caption = normalize_text(fix_instagram_mojibake(caption_raw)).strip()
            if not caption:
                continue

            post_key = make_post_key(account, creation_ts, first_uri, caption)
            if post_key in seen_keys:
                continue
            seen_keys.add(post_key)

            loaded.append(
                {
                    "postKey": post_key,
                    "account": account,
                    "sourceFile": json_path.name,
                    "archived": is_archived,
                    "creationTimestamp": creation_ts,
                    "postedDate": format_timestamp_kst(creation_ts),
                    "caption": caption,
                    "mediaPaths": media_paths,
                    "exportRoot": str(export_root),
                }
            )

    return loaded


# ---------------------------------------------------------------------------
# Stage 1: Deterministic 9-Part Theater Review Parser
# ---------------------------------------------------------------------------


def _recover_typo7_date(digits7: str, posted_date: Optional[str]) -> Optional[str]:
    """7자리 오타 날짜(예: 2025330 -> 2025-03-30, 2040814 + posted 2024 -> 2024-08-14)를 안전 복구합니다."""
    max_year = int(posted_date[:4]) if posted_date and len(posted_date) >= 4 and posted_date[:4].isdigit() else dt.date.today().year
    min_year = 2015

    def _plausible(date_str: str) -> bool:
        if not is_valid_calendar_date(date_str):
            return False
        y = int(date_str[:4])
        return min_year <= y <= max_year

    # 1) 월 앞 0 누락: YYYYMDD (예: 2025 + 3 + 30)
    cand_m = f"{digits7[0:4]}-0{digits7[4]}-{digits7[5:7]}"
    if _plausible(cand_m):
        return cand_m

    # 2) 일 앞 0 누락: YYYYMMD (예: 2025 + 11 + 5)
    cand_d = f"{digits7[0:4]}-{digits7[4:6]}-0{digits7[6]}"
    if _plausible(cand_d):
        return cand_d

    # 3) 연도 1자리 누락: 20YMMDD (게시일 연도로 보정)
    if posted_date and len(posted_date) >= 4 and posted_date[:4].isdigit():
        cand_y = f"{posted_date[:4]}-{digits7[3:5]}-{digits7[5:7]}"
        if _plausible(cand_y):
            return cand_y

    return None


def parse_schedule_line(
    line: str,
    *,
    allow_early_compact: bool = False,
    posted_date: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """
    헤더 줄에서 관람일(YYYY-MM-DD), 개인코드(원형 문자열), 시작시간, 선택 런타임(분),
    (초기 포맷인 경우 inlineVenue)을 추출합니다.
    """
    cleaned = normalize_text(line).strip()
    m = SCHEDULE_LINE_RE.match(cleaned)
    if m:
        year, month, day, code, show_time, runtime_raw = m.groups()
        date_str = f"{year}-{month}-{day}"
        if not is_valid_calendar_date(date_str):
            return None
        runtime_min = int(runtime_raw) if runtime_raw and 1 <= int(runtime_raw) <= 1440 else None
        return {
            "watchedDate": date_str,
            "personalCode": code if code is not None else "",
            "showTime": show_time.strip(),
            "runtimeMin": runtime_min,
            "inlineVenue": "",
        }

    m2 = SCHEDULE_ALT_RE.match(cleaned)
    if m2:
        year, month, day, show_time, code, runtime_raw = m2.groups()
        date_str = f"{year}-{month}-{day}"
        if not is_valid_calendar_date(date_str):
            return None
        runtime_min = int(runtime_raw) if runtime_raw and 1 <= int(runtime_raw) <= 1440 else None
        return {
            "watchedDate": date_str,
            "personalCode": code if code is not None else "",
            "showTime": show_time.strip(),
            "runtimeMin": runtime_min,
            "inlineVenue": "",
        }

    # 시간 생략 패턴: YYYYMMDD-code (YYYYMMDD-YYYYMMDD 기간 표기는 제외)
    m_notime = SCHEDULE_NO_TIME_RE.match(cleaned)
    if m_notime:
        year, month, day, code = m_notime.groups()
        date_str = f"{year}-{month}-{day}"
        if not re.fullmatch(r"20\d{6}", code) and is_valid_calendar_date(date_str):
            return {
                "watchedDate": date_str,
                "personalCode": code,
                "showTime": "",
                "runtimeMin": None,
                "inlineVenue": "",
            }

    # 7자리 오타 날짜 패턴
    m_typo = SCHEDULE_TYPO7_RE.match(cleaned)
    if m_typo:
        digits7, code, show_time, runtime_raw = m_typo.groups()
        recovered = _recover_typo7_date(digits7, posted_date)
        if recovered:
            runtime_min = int(runtime_raw) if runtime_raw and 1 <= int(runtime_raw) <= 1440 else None
            return {
                "watchedDate": recovered,
                "personalCode": code,
                "showTime": show_time.strip(),
                "runtimeMin": runtime_min,
                "inlineVenue": "",
            }

    if not allow_early_compact:
        return None

    # 2021.11~2022.01 초기 컴팩트 포맷 (반드시 제목 다음 줄에서만 허용)
    m_pure = EARLY_PURE_DATE_RE.match(cleaned)
    if m_pure:
        year, month, day = m_pure.groups()
        date_str = f"{year}-{month}-{day}"
        if is_valid_calendar_date(date_str):
            return {
                "watchedDate": date_str,
                "personalCode": "",
                "showTime": "",
                "runtimeMin": None,
                "inlineVenue": "",
            }

    m_dv = EARLY_DATE_SPACE_VENUE_RE.match(cleaned)
    if m_dv:
        year, month, day, tail = m_dv.groups()
        date_str = f"{year}-{month}-{day}"
        if is_valid_calendar_date(date_str) and not re.match(r"^\d{1,2}:\d{2}", tail):
            venue_clean = TRAILING_INITIALS_RE.sub("", tail).strip()
            return {
                "watchedDate": date_str,
                "personalCode": "",
                "showTime": "",
                "runtimeMin": None,
                "inlineVenue": venue_clean,
            }

    m_dot1 = EARLY_DOT_DATE_LEADING_RE.match(cleaned)
    if m_dot1:
        year, month, day, tail = m_dot1.groups()
        date_str = f"{year}-{int(month):02d}-{int(day):02d}"
        if is_valid_calendar_date(date_str):
            venue_clean = TRAILING_INITIALS_RE.sub("", tail).strip()
            return {
                "watchedDate": date_str,
                "personalCode": "",
                "showTime": "",
                "runtimeMin": None,
                "inlineVenue": venue_clean,
            }

    m_dot2 = EARLY_DOT_DATE_TRAILING_RE.match(cleaned)
    if m_dot2:
        head_venue, year, month, day, _tail = m_dot2.groups()
        date_str = f"{year}-{int(month):02d}-{int(day):02d}"
        if is_valid_calendar_date(date_str):
            return {
                "watchedDate": date_str,
                "personalCode": "",
                "showTime": "",
                "runtimeMin": None,
                "inlineVenue": head_venue.strip(),
            }

    return None


def is_hashtag_only_line(line: str) -> bool:
    stripped = line.strip()
    if not stripped or not stripped.startswith("#"):
        return False
    tokens = stripped.split()
    return all(tok.startswith("#") and len(tok) > 1 for tok in tokens)


def classify_theater_post(
    post: Dict[str, Any],
    min_date: str = DEFAULT_MIN_DATE,
    exclude_keys: Optional[Sequence[str]] = None,
) -> Tuple[bool, str, Optional[Dict[str, Any]]]:
    """
    정식 관극 후기 여부를 판정합니다.
    반환: (is_included, reason, parsed_schedule_info)
    """
    post_key = post.get("postKey", "")
    if exclude_keys and post_key in exclude_keys:
        return False, "explicit_excluded", None

    caption = normalize_text(post.get("caption", "")).strip()
    if not caption:
        return False, "empty_caption", None

    posted_date = post.get("postedDate")
    lines = caption.split("\n")
    schedule_idx = -1
    schedule_info: Optional[Dict[str, Any]] = None
    for idx in range(min(5, len(lines))):
        parsed = parse_schedule_line(
            lines[idx],
            allow_early_compact=(idx >= 1),
            posted_date=posted_date,
        )
        if parsed:
            schedule_idx = idx
            schedule_info = parsed
            break

    if schedule_info is None:
        if STAFF_RETROSPECTIVE_RE.search(caption):
            return False, "staff_retrospective", None
        return False, "no_theater_schedule_header", None

    if WINE_ONLY_RE.search(caption):
        return False, "wine_post", None

    # 제목 줄이 전혀 없으면 제외 (예: 1줄부터 날짜/공연장이 바로 시작하는 초기 메모 등)
    if schedule_idx == 0:
        return False, "missing_title_line", None

    # 게시일(소급 기록 포함) 또는 관람일 기준 min_date 적용
    effective_date = posted_date or schedule_info["watchedDate"]
    if effective_date < min_date:
        return False, f"before_min_date({effective_date})", None

    return True, "formal_theater_review", {**schedule_info, "scheduleLineIndex": schedule_idx}


def _looks_like_selection_reason(line: str) -> bool:
    s = line.strip()
    if not s or s.startswith("+") or s.startswith("#"):
        return False
    # 긴 문장형 비평이 4번째 줄에 바로 시작되는 초기 게시물은 selectionReason으로 오분류하지 않음
    if len(s) > 110:
        return False
    if re.search(r"(?:다\.|요\.|했다|였다|이었다|같다|싶다)\s*$", s) and len(s) > 35:
        return False
    return True


def parse_theater_caption(
    post: Dict[str, Any],
    schedule_meta: Dict[str, Any],
) -> Dict[str, Any]:
    """
    인스타 관극 후기 원문을 9단 구조 초안(TheaterReview 호환 dict)으로 결정적 파싱합니다.
    원문 문장은 절대 삭제하지 않고 보존합니다.
    """
    caption = normalize_text(post["caption"]).strip()
    lines = caption.split("\n")
    sched_idx = int(schedule_meta["scheduleLineIndex"])

    title = " ".join(l.strip() for l in lines[:sched_idx] if l.strip()).strip()
    cursor = sched_idx + 1

    venue = str(schedule_meta.get("inlineVenue") or "").strip()
    if not venue and cursor < len(lines) and lines[cursor].strip() and not is_hashtag_only_line(lines[cursor]):
        cand_venue = lines[cursor].strip()
        # 문장형 본문이 바로 시작되는 경우(공연장 줄이 생략된 게시물) 공연장으로 오분류하지 않음
        if len(cand_venue) <= 60 and not re.search(r"(?:다\.|요\.|했다|였다|이었다)\s*$", cand_venue):
            venue = TRAILING_INITIALS_RE.sub("", cand_venue).strip()
            cursor += 1

    selection_reason = ""
    if cursor < len(lines) and lines[cursor].strip():
        if _looks_like_selection_reason(lines[cursor]):
            selection_reason = lines[cursor].strip()
            cursor += 1

    # 나머지 본문에서 해시태그 블록 및 '+' 부록 분리
    rest_lines = lines[cursor:]
    while rest_lines and not rest_lines[0].strip():
        rest_lines.pop(0)
    while rest_lines and not rest_lines[-1].strip():
        rest_lines.pop()

    hashtags: List[str] = []
    while rest_lines and is_hashtag_only_line(rest_lines[-1]):
        tag_line = rest_lines.pop()
        extracted = [tok.lstrip("#").strip() for tok in tag_line.strip().split() if tok.startswith("#")]
        hashtags = extracted + hashtags
        while rest_lines and not rest_lines[-1].strip():
            rest_lines.pop()

    # 중복 제거 (순서 유지)
    dedup_tags: List[str] = []
    for t in hashtags:
        if t and t not in dedup_tags:
            dedup_tags.append(t)

    # '+' 시작 줄은 postscripts로 분리 (원문 어디에 있든 순서 유지 추출)
    postscripts: List[str] = []
    body_lines: List[str] = []
    for ln in rest_lines:
        stripped = ln.strip()
        if re.match(r"^\+\s*\S", stripped):
            cleaned_ps = re.sub(r"^\++\s*", "", stripped).strip()
            if cleaned_ps:
                postscripts.append(cleaned_ps)
        else:
            body_lines.append(ln)

    # 연속 빈 줄 정리
    body_text = re.sub(r"\n{3,}", "\n\n", "\n".join(body_lines)).strip()
    paragraphs = [p.strip() for p in re.split(r"\n\s*\n", body_text) if p.strip()] if body_text else []

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    created_iso = now_iso
    if post.get("creationTimestamp"):
        try:
            created_iso = (
                dt.datetime.fromtimestamp(int(post["creationTimestamp"]), tz=dt.timezone.utc)
                .isoformat()
                .replace("+00:00", "Z")
            )
        except Exception:
            pass

    hide_hashtags_candidate = len(dedup_tags) == 0

    return {
        "id": str(uuid.uuid5(uuid.NAMESPACE_URL, f"jh-dress-circle:{post['postKey']}")),
        "postKey": post["postKey"],
        "title": title,
        "watchedDate": schedule_meta["watchedDate"],
        "personalCode": schedule_meta["personalCode"],
        "showTime": schedule_meta["showTime"],
        "runtimeMin": schedule_meta.get("runtimeMin"),
        "venue": venue or "공연장 미상",
        "selectionReason": selection_reason,
        "oneLiner": "",
        "critique": {
            "directionAndScript": "\n\n".join(paragraphs),
            "acting": "",
            "stagecraft": "",
        },
        "recommendation": "",
        "recommendationStatus": "unspecified",
        "postscripts": postscripts,
        "hashtags": dedup_tags,
        "hideHashtagsOnCopy": hide_hashtags_candidate,
        "internalThemes": [],
        "mediaPaths": list(post.get("mediaPaths", [])),
        "photoFileIds": [],
        "rawCaption": caption,
        "rawBody": body_text,
        "aiRefined": False,
        "sourceMeta": {
            "importedFrom": "instagram",
            "postKey": post["postKey"],
            "originalCaptionHash": sha256_hex(caption),
        },
        "createdAt": created_iso,
        "updatedAt": now_iso,
    }


def format_review_for_instagram_py(review: Dict[str, Any]) -> str:
    """
    프론트엔드 instagramFormatter.ts와 100% 동일한 9단 인스타그램 포맷 직렬화기 (검수 Diff용).
    - 런타임: '(N분)'
    - 추천(recommendation)은 반드시 '+' 부록보다 먼저 배치
    - 해시태그는 hideHashtagsOnCopy=False일 때 마지막 줄 바로 다음 줄(\n, 빈 줄 없음)에 연결
    """
    title = normalize_text(review.get("title", "")).strip()
    compact_date = normalize_text(review.get("watchedDate", "")).strip().replace("-", "")
    personal_code = normalize_text(review.get("personalCode", ""))
    show_time = normalize_text(review.get("showTime", "")).strip()
    runtime_min = review.get("runtimeMin")
    runtime_suffix = (
        f" ({int(runtime_min)}분)"
        if isinstance(runtime_min, int) and runtime_min > 0
        else ""
    )

    date_code = f"{compact_date}-{personal_code}" if personal_code else compact_date
    time_part = f" {show_time}" if show_time else ""
    schedule_line = f"{date_code}{time_part}{runtime_suffix}".strip()

    venue = normalize_text(review.get("venue", "")).strip()
    selection_reason = normalize_text(review.get("selectionReason", "")).strip()

    header_lines = [l for l in [title, schedule_line, venue, selection_reason] if l]
    header_block = "\n".join(header_lines)

    body_blocks: List[str] = []
    one_liner = normalize_text(review.get("oneLiner") or "").strip()
    if one_liner:
        body_blocks.append(one_liner)

    critique = review.get("critique") or {}
    for key in ("directionAndScript", "acting", "stagecraft"):
        val = normalize_text(critique.get(key) or "").strip()
        if val:
            body_blocks.append(val)

    recommendation = normalize_text(review.get("recommendation") or "").strip()
    if recommendation:
        body_blocks.append(recommendation)

    postscripts = []
    for ps in review.get("postscripts") or []:
        cleaned = re.sub(r"^\s*\++\s*", "", normalize_text(ps)).strip()
        if cleaned:
            postscripts.append(f"+ {cleaned}")
    if postscripts:
        body_blocks.append("\n".join(postscripts))

    main_text = f"{header_block}\n\n" + "\n\n".join(body_blocks) if body_blocks else header_block

    if review.get("hideHashtagsOnCopy"):
        return main_text

    tags = []
    for tag in review.get("hashtags") or []:
        cleaned = normalize_text(tag).lstrip("#").strip()
        if cleaned:
            tags.append(f"#{cleaned}")
    if not tags:
        return main_text

    return f"{main_text}\n{' '.join(tags)}"


# ---------------------------------------------------------------------------
# Stage 2: External Chat AI Prompt Generation & JSON Application
# ---------------------------------------------------------------------------

AI_SYSTEM_INSTRUCTIONS = """당신은 연극 관극 후기 아카이브(JH Dress Circle)의 구조화 편집 도우미입니다.
아래 주어지는 각 관극 후기의 `rawBody` 원문을 **단 한 문장도 요약하거나 삭제하지 말고 원문 어조·괄호 메모 그대로** 9단 구조 필드로 분류하세요.

[절대 준수 규칙]
1. **무손실 보존:** 문장을 고쳐 쓰거나 축약하지 마세요. 원문의 문단/문장을 적절한 칸(`oneLiner`, `critique.directionAndScript`, `critique.acting`, `critique.stagecraft`, `recommendation`)으로 나누어 담으세요.
2. **별점/점수 금지:** `rating`, `score`, `stars` 같은 필드를 절대 생성하지 마세요.
3. **필드 정의:**
   - `postKey`: 입력과 동일한 키 문자열
   - `selectionReason`: 기존 값이 비어 있고 본문 맨 앞줄에 극단/연출/배우 등 선택 이유가 섞여 있을 때만 분리(아니면 기존 값 그대로 유지)
   - `oneLiner`: 본문 맨 앞에 짧은 도입 한줄평이 있으면 분리, 없으면 ""
   - `critique.directionAndScript`: 연출, 희곡, 서사, 구성, 템포, 연극 전반에 관한 문단
   - `critique.acting`: 배우와 연기에 관한 문단 (없으면 "")
   - `critique.stagecraft`: 무대, 조명, 분장, 의상, 소품, 음향에 관한 문단 (없으면 "")
   - `recommendation`: 추천 여부·추천 대상·마지막 총평 마무리 문단 (없으면 "")
   - `recommendationStatus`: "recommended" | "mixed" | "not_recommended" | "unspecified" 중 택 1
   - `hideHashtagsOnCopy`: 원글에 해시태그가 없거나 부정적 비평 위주라 인스타 검색 노출을 피하는 편이 맞으면 true, 아니면 false
   - `internalThemes`: 맥락 검색을 돕는 한국어 키워드 3~5개 배열 (예: ["비극", "2막전환", "조명연출", "앙상블"])
4. 응답은 **오직 유효한 JSON 배열(`[...]`)만** 출력하세요.
"""


def build_ai_prompt_batches(
    items: Sequence[Dict[str, Any]],
    output_dir: Path,
    batch_size: int = 30,
) -> List[Path]:
    """외부 채팅 AI(ChatGPT/Gemini/Claude 웹)에 붙여넣을 배치 프롬프트 파일들을 생성합니다."""
    output_dir.mkdir(parents=True, exist_ok=True)
    created: List[Path] = []
    batch_size = max(1, batch_size)

    for batch_idx in range(0, len(items), batch_size):
        chunk = items[batch_idx : batch_idx + batch_size]
        payload = [
            {
                "postKey": it["postKey"],
                "title": it["title"],
                "watchedDate": it["watchedDate"],
                "venue": it["venue"],
                "currentSelectionReason": it["selectionReason"],
                "hasOriginalHashtags": len(it.get("hashtags", [])) > 0,
                "rawBody": it.get("rawBody", ""),
            }
            for it in chunk
        ]
        prompt_text = (
            AI_SYSTEM_INSTRUCTIONS
            + f"\n\n[배치 #{batch_idx // batch_size + 1} — 총 {len(chunk)}건]\n"
            + "```json\n"
            + json.dumps(payload, ensure_ascii=False, indent=2)
            + "\n```\n"
        )
        out_path = output_dir / f"ai_prompt_batch_{batch_idx // batch_size + 1:02d}.txt"
        out_path.write_text(prompt_text, encoding="utf-8")
        created.append(out_path)

    return created


def _repair_unescaped_inner_quotes(text: str) -> str:
    """외부 AI JSON의 단일 라인 문자열 값 안에 이스케이프 누락된 큰따옴표(")를 보정합니다."""
    repaired_lines: List[str] = []
    for line in text.splitlines():
        m = re.match(r'^(\s*"[^"]+"\s*:\s*")(.*)(",?\s*)$', line)
        if m and re.search(r'(?<!\\)"', m.group(2)):
            fixed_val = re.sub(r'(?<!\\)"', r'\\"', m.group(2))
            repaired_lines.append(m.group(1) + fixed_val + m.group(3))
        else:
            repaired_lines.append(line)
    return "\n".join(repaired_lines)


def extract_json_array_from_ai_text(raw_text: str) -> List[Dict[str, Any]]:
    """외부 AI 응답(마크다운 코드펜스 및 인용구 따옴표 누락 포함)에서 JSON 배열을 안전하게 파싱합니다."""
    cleaned = raw_text.strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, re.I)
    if fence:
        cleaned = fence.group(1).strip()

    def _try_parse(candidate: str) -> Optional[Any]:
        try:
            return json.loads(candidate)
        except json.JSONDecodeError:
            start = candidate.find("[")
            end = candidate.rfind("]")
            if start != -1 and end != -1 and end > start:
                try:
                    return json.loads(candidate[start : end + 1])
                except json.JSONDecodeError:
                    return None
            return None

    parsed = _try_parse(cleaned)
    if parsed is None:
        parsed = _try_parse(_repair_unescaped_inner_quotes(cleaned))
    if parsed is None:
        # 원본 오류 위치를 그대로 노출하기 위해 표준 json.loads 예외 발생
        start = cleaned.find("[")
        end = cleaned.rfind("]")
        if start == -1 or end == -1 or end <= start:
            raise ValueError("AI 응답에서 유효한 JSON 배열('[...]')을 찾을 수 없습니다.")
        parsed = json.loads(cleaned[start : end + 1])

    if isinstance(parsed, dict) and isinstance(parsed.get("items"), list):
        parsed = parsed["items"]
    if not isinstance(parsed, list):
        raise ValueError("AI 응답 최상위 구조는 JSON 배열이어야 합니다.")
    return [row for row in parsed if isinstance(row, dict)]


def apply_ai_refinements(
    items: List[Dict[str, Any]],
    ai_entries: Sequence[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    외부 AI가 반환한 정제 JSON을 postKey 기준으로 세션 항목에 검증 반영합니다.
    별점 필드가 포함되면 즉시 거부하고, 원문 대비 과도한 텍스트 유실 시 경고를 기록합니다.
    """
    by_key = {item["postKey"]: item for item in items}
    applied = 0
    unknown_keys: List[str] = []
    loss_warnings: List[Dict[str, Any]] = []

    for entry in ai_entries:
        forbidden = FORBIDDEN_RATING_KEYS.intersection(entry.keys())
        if forbidden:
            raise ValueError(f"AI 응답에 금지된 별점 필드가 포함되어 있습니다: {sorted(forbidden)}")

        post_key = str(entry.get("postKey") or "").strip()
        target = by_key.get(post_key)
        if not target:
            unknown_keys.append(post_key)
            continue

        prev_sel_len = len(re.sub(r"\s+", "", target.get("selectionReason", "")))

        if isinstance(entry.get("selectionReason"), str):
            target["selectionReason"] = normalize_text(entry["selectionReason"]).strip()
        if isinstance(entry.get("oneLiner"), str):
            target["oneLiner"] = normalize_text(entry["oneLiner"]).strip()

        crit = entry.get("critique")
        if isinstance(crit, dict):
            target["critique"] = {
                "directionAndScript": normalize_text(str(crit.get("directionAndScript") or "")).strip(),
                "acting": normalize_text(str(crit.get("acting") or "")).strip(),
                "stagecraft": normalize_text(str(crit.get("stagecraft") or "")).strip(),
            }

        if isinstance(entry.get("recommendation"), str):
            target["recommendation"] = normalize_text(entry["recommendation"]).strip()

        rec_status = entry.get("recommendationStatus")
        if isinstance(rec_status, str) and rec_status in VALID_RECOMMENDATION_STATUSES:
            target["recommendationStatus"] = rec_status

        if isinstance(entry.get("hideHashtagsOnCopy"), bool):
            target["hideHashtagsOnCopy"] = entry["hideHashtagsOnCopy"]

        themes = entry.get("internalThemes")
        if isinstance(themes, list):
            dedup_themes: List[str] = []
            for th in themes:
                s = normalize_text(str(th)).strip()
                if s and s not in dedup_themes:
                    dedup_themes.append(s)
            target["internalThemes"] = dedup_themes[:10]

        # 원문 대비 문자 보존율 점검 (rawBody에서 selectionReason으로 이동한 분량 포함)
        orig_len = len(re.sub(r"\s+", "", target.get("rawBody", "")))
        new_sel_len = len(re.sub(r"\s+", "", target.get("selectionReason", "")))
        moved_sel_len = max(0, new_sel_len - prev_sel_len)
        new_joined = "".join(
            [
                target.get("oneLiner", ""),
                target["critique"]["directionAndScript"],
                target["critique"]["acting"],
                target["critique"]["stagecraft"],
                target.get("recommendation", ""),
            ]
        )
        new_len = len(re.sub(r"\s+", "", new_joined)) + moved_sel_len
        if orig_len >= 40 and new_len < orig_len * 0.78:
            loss_warnings.append(
                {
                    "postKey": post_key,
                    "title": target["title"],
                    "origChars": orig_len,
                    "newChars": new_len,
                    "ratio": round(new_len / orig_len, 3),
                }
            )

        target["aiRefined"] = True
        target["updatedAt"] = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
        applied += 1

    return {
        "applied": applied,
        "unknownKeys": unknown_keys,
        "lossWarnings": loss_warnings,
    }


# ---------------------------------------------------------------------------
# Stage 3: 1024px WebP Photo Bundling & theater_db.json Export
# ---------------------------------------------------------------------------


def convert_image_to_1024_webp(src: Path, dst_stem: Path, max_dim: int = 1024, quality: int = 84) -> Path:
    """
    단일 이미지를 긴 변 1024px 이하의 WebP(미지원 환경 시 1024px JPEG 폴백)로 변환합니다.
    우선순위: Pillow(PIL) -> cwebp -> macOS sips -> 원본 복사
    """
    dst_stem.parent.mkdir(parents=True, exist_ok=True)
    webp_dst = dst_stem.with_suffix(".webp")

    # 1) Pillow (가장 깔끔하고 크로스플랫폼)
    try:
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

    # 2) cwebp CLI
    if shutil.which("cwebp"):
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

    # 3) macOS 기본 내장 sips (1024px JPEG 변환)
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

    # 4) 최후 폴백: 원본 복사
    fallback_dst = dst_stem.with_suffix(src.suffix.lower() or ".jpg")
    shutil.copy2(src, fallback_dst)
    return fallback_dst


def export_theater_database(
    items: Sequence[Dict[str, Any]],
    output_db_path: Path,
    photo_bundle_dir: Optional[Path] = None,
    include_photos: bool = True,
) -> Dict[str, Any]:
    """
    검수된 항목들을 JH Dress Circle 표준 theater_db.json(스키마 v1)으로 내보내고,
    include_photos=True이면 모든 첨부 사진을 1024px WebP로 photo_bundle_dir에 압축해
    'bundle:<filename>' 마커로 photoFileIds에 연결합니다.
    """
    now_iso = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    reviews_out: List[Dict[str, Any]] = []
    exported_photo_count = 0

    if include_photos and photo_bundle_dir is not None:
        photo_bundle_dir.mkdir(parents=True, exist_ok=True)

    for item in sorted(items, key=lambda x: (x["watchedDate"], x.get("createdAt", "")), reverse=True):
        photo_ids: List[str] = list(item.get("photoFileIds") or [])

        if include_photos and photo_bundle_dir is not None and not photo_ids:
            for idx, raw_path in enumerate(item.get("mediaPaths") or []):
                src = Path(raw_path)
                if not src.is_file():
                    continue
                stem_name = f"{item['watchedDate'].replace('-', '')}_{item['postKey']}_{idx + 1:02d}"
                out_file = convert_image_to_1024_webp(src, photo_bundle_dir / stem_name)
                photo_ids.append(f"bundle:{out_file.name}")
                exported_photo_count += 1

        crit = item.get("critique") or {}
        review_obj: Dict[str, Any] = {
            "id": item["id"],
            "title": normalize_text(item["title"]).strip(),
            "watchedDate": item["watchedDate"],
            "personalCode": normalize_text(item.get("personalCode", "")),
            "showTime": normalize_text(item.get("showTime", "")).strip(),
            "runtimeMin": item.get("runtimeMin"),
            "venue": normalize_text(item["venue"]).strip(),
            "selectionReason": normalize_text(item.get("selectionReason", "")).strip(),
            "oneLiner": normalize_text(item.get("oneLiner", "")).strip(),
            "critique": {
                "directionAndScript": normalize_text(crit.get("directionAndScript", "")).strip(),
                "acting": normalize_text(crit.get("acting", "")).strip(),
                "stagecraft": normalize_text(crit.get("stagecraft", "")).strip(),
            },
            "recommendation": normalize_text(item.get("recommendation", "")).strip(),
            "recommendationStatus": item.get("recommendationStatus")
            if item.get("recommendationStatus") in VALID_RECOMMENDATION_STATUSES
            else "unspecified",
            "postscripts": [
                re.sub(r"^\s*\++\s*", "", normalize_text(ps)).strip()
                for ps in (item.get("postscripts") or [])
                if normalize_text(ps).strip()
            ],
            "hashtags": [
                normalize_text(tag).lstrip("#").strip()
                for tag in (item.get("hashtags") or [])
                if normalize_text(tag).lstrip("#").strip()
            ],
            "hideHashtagsOnCopy": bool(item.get("hideHashtagsOnCopy", False)),
            "internalThemes": [
                normalize_text(th).strip()
                for th in (item.get("internalThemes") or [])
                if normalize_text(th).strip()
            ],
            "sourceMeta": item.get("sourceMeta")
            or {
                "importedFrom": "instagram",
                "postKey": item.get("postKey", ""),
                "originalCaptionHash": sha256_hex(item.get("rawCaption", "")),
            },
            "createdAt": item.get("createdAt") or now_iso,
            "updatedAt": item.get("updatedAt") or now_iso,
        }
        if photo_ids:
            review_obj["photoFileIds"] = photo_ids

        # 도메인 불변식: 별점 필드 절대 금지
        for forbidden in FORBIDDEN_RATING_KEYS:
            review_obj.pop(forbidden, None)

        reviews_out.append(review_obj)

    db_payload = {
        "metadata": {
            "schemaVersion": 1,
            "appName": "JH Dress Circle",
            "lastModifiedAt": now_iso,
            "lastBackupAt": None,
            "embeddingWorkerUrl": None,
        },
        "reviews": reviews_out,
    }

    output_db_path.parent.mkdir(parents=True, exist_ok=True)
    output_db_path.write_text(json.dumps(db_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    return {
        "reviewCount": len(reviews_out),
        "exportedPhotoCount": exported_photo_count,
        "outputDbPath": str(output_db_path),
        "photoBundleDir": str(photo_bundle_dir) if photo_bundle_dir else None,
    }


# ---------------------------------------------------------------------------
# Session Persistence & Local Review Server (127.0.0.1:8767)
# ---------------------------------------------------------------------------


def save_session(session_path: Path, session: Dict[str, Any]) -> None:
    session_path.parent.mkdir(parents=True, exist_ok=True)
    session_path.write_text(json.dumps(session, ensure_ascii=False, indent=2), encoding="utf-8")


def load_session(session_path: Path) -> Dict[str, Any]:
    return json.loads(session_path.read_text(encoding="utf-8"))


def load_existing_db_fingerprints(
    existing_db_path: Path,
) -> Tuple[set[str], set[str], set[Tuple[str, str]]]:
    """
    기존 theater_db.json에서 기등록 후기 식별자(originalCaptionHash, postKey, (watchedDate, compactTitle))를 로드합니다.
    """
    raw = json.loads(existing_db_path.expanduser().resolve().read_text(encoding="utf-8"))
    hashes: set[str] = set()
    post_keys: set[str] = set()
    date_titles: set[Tuple[str, str]] = set()

    for rev in raw.get("reviews", []):
        if not isinstance(rev, dict):
            continue
        sm = rev.get("sourceMeta")
        if isinstance(sm, dict):
            if isinstance(sm.get("originalCaptionHash"), str) and sm["originalCaptionHash"].strip():
                hashes.add(sm["originalCaptionHash"].strip())
            if isinstance(sm.get("postKey"), str) and sm["postKey"].strip():
                post_keys.add(sm["postKey"].strip())
        wdate = str(rev.get("watchedDate") or "").strip()
        title_compact = re.sub(r"\s+", "", normalize_text(str(rev.get("title") or "")).lower())
        if wdate and title_compact:
            date_titles.add((wdate, title_compact))

    return hashes, post_keys, date_titles


def build_session_from_export(
    export_dir: Path,
    min_date: str = DEFAULT_MIN_DATE,
    exclude_keys: Optional[Sequence[str]] = None,
    existing_db_path: Optional[Path] = None,
) -> Dict[str, Any]:
    posts = load_instagram_posts(export_dir)
    included: List[Dict[str, Any]] = []
    excluded: List[Dict[str, Any]] = []

    existing_hashes: set[str] = set()
    existing_post_keys: set[str] = set()
    existing_date_titles: set[Tuple[str, str]] = set()
    if existing_db_path is not None:
        existing_hashes, existing_post_keys, existing_date_titles = load_existing_db_fingerprints(
            existing_db_path
        )

    for post in posts:
        cap_hash = sha256_hex(post["caption"])
        if cap_hash in existing_hashes or post["postKey"] in existing_post_keys:
            excluded.append(
                {
                    "postKey": post["postKey"],
                    "postedDate": post.get("postedDate"),
                    "reason": "already_in_existing_db",
                    "firstLine": post["caption"].split("\n", 1)[0][:60],
                }
            )
            continue

        ok, reason, sched = classify_theater_post(post, min_date=min_date, exclude_keys=exclude_keys)
        if ok and sched:
            parsed = parse_theater_caption(post, sched)
            dt_key = (
                parsed["watchedDate"],
                re.sub(r"\s+", "", normalize_text(parsed["title"]).lower()),
            )
            if dt_key in existing_date_titles:
                excluded.append(
                    {
                        "postKey": post["postKey"],
                        "postedDate": post.get("postedDate"),
                        "reason": "already_in_existing_db",
                        "firstLine": parsed["title"][:60],
                    }
                )
                continue
            included.append(parsed)
        else:
            excluded.append(
                {
                    "postKey": post["postKey"],
                    "postedDate": post.get("postedDate"),
                    "reason": reason,
                    "firstLine": post["caption"].split("\n", 1)[0][:60],
                }
            )

    included.sort(key=lambda x: (x["watchedDate"], x.get("createdAt", "")), reverse=True)
    return {
        "schemaVersion": 1,
        "exportDir": str(export_dir.expanduser().resolve()),
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "minDate": min_date,
        "items": included,
        "excluded": excluded,
    }


REVIEW_UI_HTML = """<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>JH Dress Circle — 151건 인스타 관극 후기 검수기</title>
<style>
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,sans-serif; background:#101013; color:#f4f4f5; }
  header { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px; padding:14px 20px; background:#18181d; border-bottom:1px solid #2e2e38; position:sticky; top:0; z-index:10; }
  h1 { margin:0; font-size:16px; }
  .btn { background:#6b1d2f; color:#fff; border:none; border-radius:10px; padding:8px 14px; font-size:12px; font-weight:700; cursor:pointer; }
  .btn.sec { background:#22222a; color:#f4f4f5; border:1px solid #2e2e38; }
  .layout { display:grid; grid-template-columns:280px 1fr 1fr; height:calc(100vh - 58px); }
  .list { overflow-y:auto; border-right:1px solid #2e2e38; background:#141418; }
  .item { padding:10px 14px; border-bottom:1px solid #22222a; cursor:pointer; font-size:12px; }
  .item.active { background:#6b1d2f33; border-left:3px solid #eab308; }
  .pane { overflow-y:auto; padding:16px; border-right:1px solid #2e2e38; }
  label { display:block; font-size:11px; font-weight:700; color:#a1a1aa; margin:10px 0 4px; }
  input, textarea, select { width:100%; box-sizing:border-box; background:#22222a; color:#f4f4f5; border:1px solid #2e2e38; border-radius:8px; padding:8px; font-size:13px; font-family:inherit; }
  pre { white-space:pre-wrap; background:#18181d; padding:12px; border-radius:10px; border:1px solid #2e2e38; font-size:12px; line-height:1.6; }
  .photos { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:10px; }
  .photos img { width:84px; height:84px; object-fit:cover; border-radius:8px; border:1px solid #2e2e38; }
  .badge { display:inline-block; font-size:10px; padding:2px 6px; border-radius:99px; background:#22222a; color:#eab308; margin-left:6px; }
</style>
</head>
<body>
<header>
  <h1>JH Dress Circle — 인스타 관극 후기 검수 (<span id="count">0</span>건)</h1>
  <div style="display:flex;gap:8px;flex-wrap:wrap;">
    <button class="btn sec" onclick="openAiModal()">AI JSON 반영</button>
    <button class="btn" onclick="exportAll()">theater_db.json + WebP 사진 번들 내보내기</button>
  </div>
</header>
<div class="layout">
  <div class="list" id="list"></div>
  <div class="pane">
    <div id="photos" class="photos"></div>
    <h3 style="margin:0 0 8px;font-size:13px;color:#eab308;">인스타그램 원본 캡션</h3>
    <pre id="rawCaption"></pre>
    <h3 style="margin:14px 0 8px;font-size:13px;color:#34d399;">9단 재조립 인스타 출력 미리보기</h3>
    <pre id="reconstructed"></pre>
    <h3 style="margin:14px 0 8px;font-size:13px;color:#a1a1aa;">원문 vs 재조립 Diff</h3>
    <pre id="diffView"></pre>
  </div>
  <div class="pane" id="editor"></div>
</div>
<script>
let items = [];
let activeIdx = 0;

async function fetchSession() {
  const res = await fetch('/api/session');
  const data = await res.json();
  items = data.items || [];
  document.getElementById('count').textContent = items.length;
  renderList();
  if (items.length) selectItem(0);
}

function renderList() {
  const el = document.getElementById('list');
  el.innerHTML = items.map((it, i) => `
    <div class="item ${i === activeIdx ? 'active' : ''}" onclick="selectItem(${i})">
      <div style="font-weight:700;">${it.title || '(제목 없음)'}${it.aiRefined ? '<span class="badge">AI</span>' : ''}</div>
      <div style="color:#a1a1aa;margin-top:2px;">${it.watchedDate} · ${it.venue}</div>
    </div>
  `).join('');
}

async function selectItem(i) {
  activeIdx = i;
  renderList();
  const it = items[i];
  document.getElementById('rawCaption').textContent = it.rawCaption || '';
  document.getElementById('photos').innerHTML = (it.mediaPaths || []).map((p, idx) =>
    `<img src="/api/media?postKey=${encodeURIComponent(it.postKey)}&idx=${idx}" loading="lazy"/>`
  ).join('');

  const ed = document.getElementById('editor');
  ed.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
      <strong style="font-size:13px;">9단 구조화 편집 (${it.postKey})</strong>
      <div style="display:flex;gap:6px;">
        <button class="btn sec" style="color:#f87171;" onclick="excludeCurrent()">이 항목 제외</button>
        <button class="btn" onclick="saveCurrent()">현재 항목 저장</button>
      </div>
    </div>
    <label>1. 연극 제목</label><input id="f_title" value="${escapeAttr(it.title)}"/>
    <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
      <div><label>2-a. 관람일</label><input id="f_date" value="${escapeAttr(it.watchedDate)}"/></div>
      <div><label>2-b. 개인코드(원형)</label><input id="f_code" value="${escapeAttr(it.personalCode)}"/></div>
      <div><label>2-c. 시작시간</label><input id="f_time" value="${escapeAttr(it.showTime)}"/></div>
    </div>
    <label>3. 공연장명</label><input id="f_venue" value="${escapeAttr(it.venue)}"/>
    <label>4. 공연 선택 이유</label><input id="f_reason" value="${escapeAttr(it.selectionReason)}"/>
    <label>5. 한줄평(옵션)</label><input id="f_oneliner" value="${escapeAttr(it.oneLiner || '')}"/>
    <label>6-① 연출 · 희곡 · 연극 전반</label><textarea id="f_dir" rows="5">${escapeHtml(it.critique?.directionAndScript || '')}</textarea>
    <label>6-② 배우 · 연기</label><textarea id="f_act" rows="4">${escapeHtml(it.critique?.acting || '')}</textarea>
    <label>6-③ 무대 · 조명 · 분장 · 소품 · 음향</label><textarea id="f_stage" rows="4">${escapeHtml(it.critique?.stagecraft || '')}</textarea>
    <label>7. 추천 여부 & 대상 (부록보다 선행)</label><textarea id="f_rec" rows="2">${escapeHtml(it.recommendation || '')}</textarea>
    <label>8. '+' 부록 (줄바꿈 구분)</label><textarea id="f_ps" rows="3">${escapeHtml((it.postscripts || []).join('\\n'))}</textarea>
    <label>9. 해시태그 (공백 구분, # 제외)</label><input id="f_tags" value="${escapeAttr((it.hashtags || []).join(' '))}"/>
    <label style="display:flex;align-items:center;gap:8px;margin-top:10px;">
      <input type="checkbox" id="f_hide" style="width:auto;" ${it.hideHashtagsOnCopy ? 'checked' : ''}/>
      <span>부정적 후기 — 인스타 복사 시 해시태그 생략</span>
    </label>
    <label>내부 테마 키워드 (쉼표 구분)</label><input id="f_themes" value="${escapeAttr((it.internalThemes || []).join(', '))}"/>
  `;
  await refreshPreview(it);
}

async function refreshPreview(item) {
  const res = await fetch('/api/preview', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(item),
  });
  const data = await res.json();
  document.getElementById('reconstructed').textContent = data.formatted || '';
  document.getElementById('diffView').textContent = data.diff || '(원문과 차이 없음)';
}

async function saveCurrent() {
  const it = items[activeIdx];
  it.title = document.getElementById('f_title').value;
  it.watchedDate = document.getElementById('f_date').value;
  it.personalCode = document.getElementById('f_code').value;
  it.showTime = document.getElementById('f_time').value;
  it.venue = document.getElementById('f_venue').value;
  it.selectionReason = document.getElementById('f_reason').value;
  it.oneLiner = document.getElementById('f_oneliner').value;
  it.critique = {
    directionAndScript: document.getElementById('f_dir').value,
    acting: document.getElementById('f_act').value,
    stagecraft: document.getElementById('f_stage').value,
  };
  it.recommendation = document.getElementById('f_rec').value;
  it.postscripts = document.getElementById('f_ps').value.split('\\n').map(s => s.trim()).filter(Boolean);
  it.hashtags = document.getElementById('f_tags').value.split(/\\s+/).map(s => s.replace(/^#+/, '').trim()).filter(Boolean);
  it.hideHashtagsOnCopy = document.getElementById('f_hide').checked;
  it.internalThemes = document.getElementById('f_themes').value.split(',').map(s => s.trim()).filter(Boolean);

  await fetch('/api/item', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(it),
  });
  await refreshPreview(it);
  renderList();
  alert('저장되었습니다.');
}

async function excludeCurrent() {
  const it = items[activeIdx];
  if (!it) return;
  if (!confirm(`'${it.title}' 항목을 이관 대상에서 제외할까요?`)) return;
  const res = await fetch('/api/exclude', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ postKey: it.postKey }),
  });
  if (!res.ok) { alert('제외 처리에 실패했습니다.'); return; }
  await fetchSession();
}

async function openAiModal() {
  const raw = prompt('외부 채팅 AI가 반환한 JSON 배열을 붙여넣어 주세요:');
  if (!raw) return;
  const res = await fetch('/api/apply-ai', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({ rawText: raw }),
  });
  const data = await res.json();
  if (!res.ok) { alert('오류: ' + (data.error || '실패')); return; }
  alert(`AI 정제 반영 완료: ${data.applied}건 (유실 경고 ${data.lossWarnings.length}건)`);
  await fetchSession();
}

async function exportAll() {
  const res = await fetch('/api/export', { method: 'POST' });
  const data = await res.json();
  if (!res.ok) { alert('내보내기 오류: ' + (data.error || '실패')); return; }
  alert(`내보내기 완료!\\n후기: ${data.reviewCount}건\\nWebP 압축 사진: ${data.exportedPhotoCount}장\\nDB 경로: ${data.outputDbPath}`);
}

function escapeHtml(s) { return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function escapeAttr(s) { return escapeHtml(s).replace(/"/g,'&quot;'); }

fetchSession();
</script>
</body>
</html>
"""


def run_review_server(
    session_path: Path,
    output_db_path: Path,
    photo_bundle_dir: Path,
    port: int = 8767,
    open_browser: bool = True,
) -> None:
    session = load_session(session_path)
    items_by_key = {it["postKey"]: it for it in session.get("items", [])}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def _send_json(self, obj: Any, status: int = 200) -> None:
            data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path == "/":
                body = REVIEW_UI_HTML.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return

            if parsed.path == "/api/session":
                self._send_json(session)
                return

            if parsed.path == "/api/media":
                qs = urllib.parse.parse_qs(parsed.query)
                post_key = (qs.get("postKey") or [""])[0]
                idx = int((qs.get("idx") or ["0"])[0])
                item = items_by_key.get(post_key)
                if not item:
                    self.send_error(404)
                    return
                paths = item.get("mediaPaths") or []
                if idx < 0 or idx >= len(paths):
                    self.send_error(404)
                    return
                img_path = Path(paths[idx])
                if not img_path.is_file():
                    self.send_error(404)
                    return
                mime, _ = mimetypes.guess_type(str(img_path))
                data = img_path.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", mime or "application/octet-stream")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return

            self.send_error(404)

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length") or "0")
            raw_body = self.rfile.read(length) if length > 0 else b"{}"
            try:
                payload = json.loads(raw_body.decode("utf-8"))
            except Exception:
                self._send_json({"error": "Invalid JSON"}, 400)
                return

            if self.path == "/api/preview":
                formatted = format_review_for_instagram_py(payload)
                orig = normalize_text(payload.get("rawCaption") or "").splitlines()
                rec = formatted.splitlines()
                diff_lines = list(
                    difflib.unified_diff(orig, rec, fromfile="원본", tofile="9단 재조립", lineterm="")
                )
                self._send_json({"formatted": formatted, "diff": "\n".join(diff_lines)})
                return

            if self.path == "/api/item":
                key = payload.get("postKey")
                if key not in items_by_key:
                    self._send_json({"error": "Unknown postKey"}, 404)
                    return
                items_by_key[key].update(payload)
                save_session(session_path, session)
                self._send_json({"ok": True})
                return

            if self.path == "/api/exclude":
                key = payload.get("postKey")
                if key not in items_by_key:
                    self._send_json({"error": "Unknown postKey"}, 404)
                    return
                removed = items_by_key.pop(key)
                session["items"] = [it for it in session["items"] if it["postKey"] != key]
                session.setdefault("excluded", []).append(
                    {
                        "postKey": key,
                        "postedDate": removed.get("watchedDate"),
                        "reason": "manual_excluded_in_ui",
                        "firstLine": removed.get("title", "")[:60],
                    }
                )
                save_session(session_path, session)
                self._send_json({"ok": True, "remaining": len(session["items"])})
                return

            if self.path == "/api/apply-ai":
                try:
                    entries = extract_json_array_from_ai_text(payload.get("rawText", ""))
                    summary = apply_ai_refinements(session["items"], entries)
                    save_session(session_path, session)
                    self._send_json(summary)
                except Exception as exc:
                    self._send_json({"error": str(exc)}, 400)
                return

            if self.path == "/api/export":
                try:
                    res = export_theater_database(
                        session["items"],
                        output_db_path=output_db_path,
                        photo_bundle_dir=photo_bundle_dir,
                        include_photos=True,
                    )
                    self._send_json(res)
                except Exception as exc:
                    self._send_json({"error": str(exc)}, 500)
                return

            self.send_error(404)

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    url = f"http://127.0.0.1:{port}/"
    print(f"[JH Dress Circle] 로컬 검수 서버 실행 중: {url} (종료: Ctrl+C)")
    if open_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n검수 서버를 종료합니다.")
    finally:
        server.server_close()


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="JH Dress Circle — 인스타 관극 후기(151건) 9단 구조화 이관 및 사진 WebP 번들러"
    )
    parser.add_argument("--export-dir", type=Path, help="Meta/Instagram Export 폴더 경로")
    parser.add_argument(
        "--work-dir",
        type=Path,
        default=Path.home() / "Documents" / "insta_theater_work",
        help="세션·AI 프롬프트·사진 번들을 저장할 프로젝트 외부 작업 폴더",
    )
    parser.add_argument("--min-date", default=DEFAULT_MIN_DATE, help="추출 기준 시작일 (YYYY-MM-DD)")
    parser.add_argument(
        "--existing-db",
        type=Path,
        help="기존 theater_db.json 경로 (이미 등록된 후기를 자동 제외하고 신규 항목만 증분 추출)",
    )
    parser.add_argument("--batch-size", type=int, default=30, help="외부 채팅 AI 배치 프롬프트 당 건수")
    parser.add_argument("--exclude-keys", nargs="*", default=[], help="수동 제외할 postKey 목록")
    parser.add_argument("--apply-ai-json", type=Path, help="외부 AI가 반환한 JSON 파일 또는 디렉터리 적용")
    parser.add_argument("--export-db", type=Path, help="검수 없이 theater_db.json 바로 내보내기")
    parser.add_argument("--no-photos", action="store_true", help="사진 WebP 번들링 생략 (기본: 사진 포함)")
    parser.add_argument("--serve", action="store_true", help="127.0.0.1:8767 로컬 검수 서버 실행")
    parser.add_argument("--port", type=int, default=8767, help="로컬 검수 서버 포트 (기본: 8767)")
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    args = build_arg_parser().parse_args(argv)
    work_dir: Path = args.work_dir.expanduser().resolve()
    session_path = work_dir / "session.json"
    prompts_dir = work_dir / "ai_prompts"
    photo_bundle_dir = work_dir / "photo_bundle"
    default_db_out = work_dir / "theater_db.json"

    if args.export_dir:
        session = build_session_from_export(
            args.export_dir,
            min_date=args.min_date,
            exclude_keys=args.exclude_keys,
            existing_db_path=args.existing_db,
        )
        save_session(session_path, session)
        batches = build_ai_prompt_batches(session["items"], prompts_dir, batch_size=args.batch_size)
        print(
            f"[1단계 완료] 정식 관극 후기 {len(session['items'])}건 추출 "
            f"(제외 {len(session['excluded'])}건) → {session_path}"
        )
        print(f"[2단계 준비] 외부 채팅 AI 배치 프롬프트 {len(batches)}개 생성 → {prompts_dir}")
    elif session_path.is_file():
        session = load_session(session_path)
    else:
        print("오류: 최초 실행 시 --export-dir 경로를 지정해 주세요.", file=sys.stderr)
        return 1

    if args.apply_ai_json:
        target = args.apply_ai_json.expanduser().resolve()
        files = sorted(target.glob("*.json")) if target.is_dir() else [target]
        total_applied = 0
        for f in files:
            entries = extract_json_array_from_ai_text(f.read_text(encoding="utf-8"))
            summary = apply_ai_refinements(session["items"], entries)
            total_applied += summary["applied"]
            if summary["lossWarnings"]:
                print(f"[경고] {f.name}: 원문 유실 의심 {len(summary['lossWarnings'])}건 확인 필요")
        save_session(session_path, session)
        print(f"[AI 반영 완료] 총 {total_applied}건 업데이트 → {session_path}")

    if args.export_db:
        res = export_theater_database(
            session["items"],
            output_db_path=args.export_db.expanduser().resolve(),
            photo_bundle_dir=None if args.no_photos else photo_bundle_dir,
            include_photos=not args.no_photos,
        )
        print(
            f"[내보내기 완료] 후기 {res['reviewCount']}건, 사진 {res['exportedPhotoCount']}장 "
            f"→ {res['outputDbPath']}"
        )

    if args.serve:
        run_review_server(
            session_path=session_path,
            output_db_path=args.export_db.expanduser().resolve() if args.export_db else default_db_out,
            photo_bundle_dir=photo_bundle_dir,
            port=args.port,
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
