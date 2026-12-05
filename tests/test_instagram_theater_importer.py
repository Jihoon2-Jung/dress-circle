import json
from pathlib import Path
import struct
import sys
import tempfile
import unittest
import zlib

ROOT_DIR = Path(__file__).resolve().parents[1]
if str(ROOT_DIR / "scripts") not in sys.path:
    sys.path.insert(0, str(ROOT_DIR / "scripts"))

import instagram_theater_importer as importer  # noqa: E402


def _make_tiny_png_bytes() -> bytes:
    """외부 의존성 없이 최소 2x2 유효 PNG 바이트를 생성합니다."""
    width, height = 2, 2
    raw = bytearray()
    for _ in range(height):
        raw.append(0)
        raw.extend(b"\x6b\x1d\x2f\xff" * width)

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw)))
        + chunk(b"IEND", b"")
    )


def _encode_meta_mojibake(text: str) -> str:
    return text.encode("utf-8").decode("latin1")


class TestInstagramTheaterImporter(unittest.TestCase):
    def test_fix_instagram_mojibake_recovers_korean(self) -> None:
        original = "가상의 비극\n20250412-2.9 19:30\n대학로 예시극장"
        garbled = _encode_meta_mojibake(original)
        self.assertNotEqual(garbled, original)
        self.assertEqual(importer.fix_instagram_mojibake(garbled), original)

    def test_parse_schedule_line_preserves_opaque_personal_code(self) -> None:
        for code in ("1", "07", "2.9", "2-1"):
            parsed = importer.parse_schedule_line(f"20260412-{code} 19:30 (110분)")
            self.assertIsNotNone(parsed)
            assert parsed is not None
            self.assertEqual(parsed["watchedDate"], "2026-04-12")
            self.assertEqual(parsed["personalCode"], code)
            self.assertEqual(parsed["showTime"], "19:30")
            self.assertEqual(parsed["runtimeMin"], 110)

        no_code = importer.parse_schedule_line("20260412 15:00, 19:00")
        self.assertIsNotNone(no_code)
        assert no_code is not None
        self.assertEqual(no_code["personalCode"], "")
        self.assertEqual(no_code["showTime"], "15:00, 19:00")
        self.assertIsNone(no_code["runtimeMin"])

        # 실달력에 없는 날짜 거부
        self.assertIsNone(importer.parse_schedule_line("20260230-1 19:30"))

        # 시간 생략 패턴 (YYYYMMDD-code) 지원 및 기간 표기(YYYYMMDD-YYYYMMDD) 거부
        no_time = importer.parse_schedule_line("20240622-4")
        self.assertIsNotNone(no_time)
        assert no_time is not None
        self.assertEqual(no_time["watchedDate"], "2024-06-22")
        self.assertEqual(no_time["personalCode"], "4")
        self.assertEqual(no_time["showTime"], "")
        self.assertIsNone(importer.parse_schedule_line("20231016-20231217"))

        # 7자리 오타 날짜 자동 복구
        typo_m = importer.parse_schedule_line("2025330-19 15:00", posted_date="2025-04-01")
        self.assertIsNotNone(typo_m)
        assert typo_m is not None
        self.assertEqual(typo_m["watchedDate"], "2025-03-30")
        self.assertEqual(typo_m["personalCode"], "19")

        typo_y = importer.parse_schedule_line("2040814-1 20:00", posted_date="2024-08-15")
        self.assertIsNotNone(typo_y)
        assert typo_y is not None
        self.assertEqual(typo_y["watchedDate"], "2024-08-14")
        self.assertEqual(typo_y["personalCode"], "1")

        # 초기 컴팩트 포맷 (L2 전용)
        early_dot = importer.parse_schedule_line(
            "2021.12.10 샘플극장 소극장 AA", allow_early_compact=True
        )
        self.assertIsNotNone(early_dot)
        assert early_dot is not None
        self.assertEqual(early_dot["watchedDate"], "2021-12-10")
        self.assertEqual(early_dot["inlineVenue"], "샘플극장 소극장")

        early_trail = importer.parse_schedule_line(
            "샘플아트센터 소극장 2021.11.25 AA", allow_early_compact=True
        )
        self.assertIsNotNone(early_trail)
        assert early_trail is not None
        self.assertEqual(early_trail["watchedDate"], "2021-11-25")
        self.assertEqual(early_trail["inlineVenue"], "샘플아트센터 소극장")

    def test_classify_filters_wine_old_and_staff_retrospective(self) -> None:
        formal = {
            "postKey": "k1",
            "caption": "샘플 연극\n20240510-12 19:30\n대학로 소극장\n극단 예시\n\n좋은 무대였다.",
        }
        ok, reason, _ = importer.classify_theater_post(formal)
        self.assertTrue(ok)
        self.assertEqual(reason, "formal_theater_review")

        too_old = {
            "postKey": "k2",
            "caption": "예전 연극\n20211120-1 19:30\n소극장\n\n메모",
        }
        ok2, reason2, _ = importer.classify_theater_post(too_old)
        self.assertFalse(ok2)
        self.assertIn("before_min_date", reason2)

        wine_post = {
            "postKey": "k3",
            "caption": "와인 기록\n20250105-1 19:30\n레스토랑\n\n좋았다.\n#와인 #시음노트",
        }
        ok3, reason3, _ = importer.classify_theater_post(wine_post)
        self.assertFalse(ok3)
        self.assertEqual(reason3, "wine_post")

        staff_retro = {
            "postKey": "k4",
            "caption": "조연출 참여 회고\n이번 공연을 무사히 마무리하며 감사 인사를 남긴다.",
        }
        ok4, reason4, _ = importer.classify_theater_post(staff_retro)
        self.assertFalse(ok4)
        self.assertEqual(reason4, "staff_retrospective")

    def test_parse_and_roundtrip_format_match_spec(self) -> None:
        caption = "\n".join(
            [
                "겨울의 대화",
                "20260115-2.9 19:30 (100분)",
                "대학로극장 쿼드",
                "극단 시범, 홍길동 연출",
                "",
                "연출과 희곡의 리듬이 정교했다.",
                "",
                "+ 커튼콜 촬영이 가능했다.",
                "+ 프로그램북 추천.",
                "#겨울의대화 #대학로극장쿼드",
            ]
        )
        post = {"postKey": "pk-rt", "caption": caption, "mediaPaths": []}
        ok, _, sched = importer.classify_theater_post(post)
        self.assertTrue(ok)
        assert sched is not None

        parsed = importer.parse_theater_caption(post, sched)
        self.assertEqual(parsed["title"], "겨울의 대화")
        self.assertEqual(parsed["personalCode"], "2.9")
        self.assertEqual(parsed["runtimeMin"], 100)
        self.assertEqual(parsed["venue"], "대학로극장 쿼드")
        self.assertEqual(parsed["selectionReason"], "극단 시범, 홍길동 연출")
        self.assertEqual(parsed["postscripts"], ["커튼콜 촬영이 가능했다.", "프로그램북 추천."])
        self.assertEqual(parsed["hashtags"], ["겨울의대화", "대학로극장쿼드"])
        self.assertFalse(parsed["hideHashtagsOnCopy"])

        # 추천 문단 추가 시 항상 '+' 부록보다 먼저 배치되는지 검증
        parsed["recommendation"] = "대화극을 좋아하는 관객에게 권한다."
        formatted = importer.format_review_for_instagram_py(parsed)
        self.assertLess(
            formatted.index("대화극을 좋아하는 관객에게 권한다."),
            formatted.index("+ 커튼콜 촬영이 가능했다."),
        )
        self.assertTrue(formatted.endswith("+ 프로그램북 추천.\n#겨울의대화 #대학로극장쿼드"))

        # 해시태그 생략 ON 시 태그 제거 검증
        parsed["hideHashtagsOnCopy"] = True
        hidden = importer.format_review_for_instagram_py(parsed)
        self.assertNotIn("#겨울의대화", hidden)
        self.assertTrue(hidden.endswith("+ 프로그램북 추천."))

    def test_ai_prompt_roundtrip_and_forbidden_rating_guard(self) -> None:
        item = {
            "id": "rev-1",
            "postKey": "pk-ai-1",
            "title": "무대 위의 밤",
            "watchedDate": "2026-02-10",
            "personalCode": "4",
            "showTime": "19:30",
            "runtimeMin": None,
            "venue": "예시극장",
            "selectionReason": "",
            "oneLiner": "",
            "critique": {
                "directionAndScript": "1막 호흡이 좋았다. 주연 배우 연기가 탁월했다. 조명이 아름다웠다. 추천한다.",
                "acting": "",
                "stagecraft": "",
            },
            "recommendation": "",
            "recommendationStatus": "unspecified",
            "postscripts": [],
            "hashtags": [],
            "hideHashtagsOnCopy": True,
            "internalThemes": [],
            "rawCaption": "원문",
            "rawBody": "1막 호흡이 좋았다. 주연 배우 연기가 탁월했다. 조명이 아름다웠다. 추천한다.",
        }

        with tempfile.TemporaryDirectory() as tmp:
            prompt_files = importer.build_ai_prompt_batches([item], Path(tmp) / "prompts", batch_size=10)
            self.assertEqual(len(prompt_files), 1)
            self.assertIn("pk-ai-1", prompt_files[0].read_text(encoding="utf-8"))

        ai_response = """```json
        [
          {
            "postKey": "pk-ai-1",
            "selectionReason": "극단 예시",
            "oneLiner": "기억에 남는 밤",
            "critique": {
              "directionAndScript": "1막 호흡이 좋았다.",
              "acting": "주연 배우 연기가 탁월했다.",
              "stagecraft": "조명이 아름다웠다."
            },
            "recommendation": "추천한다.",
            "recommendationStatus": "recommended",
            "hideHashtagsOnCopy": false,
            "internalThemes": ["조명연출", "호흡", "추천작"]
          }
        ]
        ```"""
        entries = importer.extract_json_array_from_ai_text(ai_response)
        summary = importer.apply_ai_refinements([item], entries)
        self.assertEqual(summary["applied"], 1)
        self.assertEqual(item["critique"]["acting"], "주연 배우 연기가 탁월했다.")
        self.assertEqual(item["internalThemes"], ["조명연출", "호흡", "추천작"])
        self.assertTrue(item["aiRefined"])

        # 별점 필드가 포함된 AI 응답은 즉시 차단
        with self.assertRaises(ValueError):
            importer.apply_ai_refinements(
                [item], [{"postKey": "pk-ai-1", "rating": 4.5}]
            )

        # 이스케이프 누락 큰따옴표 복구 및 selectionReason 이동 시 거짓 유실 경고 없음 검증
        raw_with_quote = (
            '[\n'
            '  {\n'
            '    "postKey": "pk-ai-1",\n'
            '    "selectionReason": "1막 호흡이 좋았다. 주연 배우 연기가 탁월했다.",\n'
            '    "critique": {\n'
            '      "directionAndScript": "대사 중 "침묵이 길었다" 부분이 인상적이었다.",\n'
            '      "acting": "",\n'
            '      "stagecraft": ""\n'
            '    }\n'
            '  }\n'
            ']'
        )
        repaired = importer.extract_json_array_from_ai_text(raw_with_quote)
        self.assertEqual(len(repaired), 1)
        self.assertIn('"침묵이 길었다"', repaired[0]["critique"]["directionAndScript"])

        item_moved = {
            **item,
            "selectionReason": "",
            "rawBody": "극단 예시의 두 번째 관람이라 선택했다. 조명이 아름다웠고 배우 연기가 단단했다. 추천한다.",
        }
        moved_summary = importer.apply_ai_refinements(
            [item_moved],
            [
                {
                    "postKey": "pk-ai-1",
                    "selectionReason": "극단 예시의 두 번째 관람이라 선택했다.",
                    "critique": {
                        "directionAndScript": "조명이 아름다웠고 배우 연기가 단단했다.",
                        "acting": "",
                        "stagecraft": "",
                    },
                    "recommendation": "추천한다.",
                }
            ],
        )
        self.assertEqual(moved_summary["lossWarnings"], [])

    def test_end_to_end_export_with_photo_bundling(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            acct = root / "sample_account"
            media_dir = acct / "media" / "posts" / "202604"
            posts_dir = acct / "your_instagram_activity" / "media"
            media_dir.mkdir(parents=True)
            posts_dir.mkdir(parents=True)

            img_file = media_dir / "sample_01.png"
            img_file.write_bytes(_make_tiny_png_bytes())

            raw_caption = "테스트 작품\n20260405-7 19:00\n테스트 홀\n극단 가상\n\n좋은 공연.\n+ 부록 메모\n#테스트작품"
            posts_json = [
                {
                    "media": [
                        {
                            "uri": "media/posts/202604/sample_01.png",
                            "creation_timestamp": 1775383200,
                            "title": _encode_meta_mojibake(raw_caption),
                        }
                    ]
                }
            ]
            (posts_dir / "posts_1.json").write_text(
                json.dumps(posts_json, ensure_ascii=False), encoding="utf-8"
            )

            session = importer.build_session_from_export(root)
            self.assertEqual(len(session["items"]), 1)
            self.assertEqual(len(session["items"][0]["mediaPaths"]), 1)

            out_db = root / "out" / "theater_db.json"
            out_photos = root / "out" / "photo_bundle"
            result = importer.export_theater_database(
                session["items"],
                output_db_path=out_db,
                photo_bundle_dir=out_photos,
                include_photos=True,
            )

            self.assertEqual(result["reviewCount"], 1)
            self.assertEqual(result["exportedPhotoCount"], 1)

            exported = json.loads(out_db.read_text(encoding="utf-8"))
            self.assertEqual(exported["metadata"]["appName"], "JH Dress Circle")
            self.assertEqual(exported["metadata"]["schemaVersion"], 1)
            rev = exported["reviews"][0]
            self.assertEqual(rev["title"], "테스트 작품")
            self.assertEqual(rev["personalCode"], "7")
            self.assertEqual(len(rev["photoFileIds"]), 1)
            self.assertTrue(rev["photoFileIds"][0].startswith("bundle:"))
            bundled_name = rev["photoFileIds"][0].split("bundle:", 1)[1]
            self.assertTrue((out_photos / bundled_name).is_file())
            for forbidden in importer.FORBIDDEN_RATING_KEYS:
                self.assertNotIn(forbidden, rev)

    def test_incremental_existing_db_filters_already_migrated_posts(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            acct = root / "new_export_folder"
            posts_dir = acct / "your_instagram_activity" / "media"
            posts_dir.mkdir(parents=True)

            old_caption = "이미 등록된 연극\n20260405-7 19:00\n테스트 홀\n극단 가상\n\n기존 후기."
            new_caption = "새로 추가할 연극\n20261128-9 19:30\n신규 소극장\n극단 신규\n\n신규 후기."
            posts_json = [
                {
                    "media": [
                        {
                            "uri": "media/posts/202604/old.jpg",
                            "creation_timestamp": 1775383200,
                            "title": _encode_meta_mojibake(old_caption),
                        }
                    ]
                },
                {
                    "media": [
                        {
                            "uri": "media/posts/202611/new.jpg",
                            "creation_timestamp": 1795850000,
                            "title": _encode_meta_mojibake(new_caption),
                        }
                    ]
                },
            ]
            (posts_dir / "posts_1.json").write_text(
                json.dumps(posts_json, ensure_ascii=False), encoding="utf-8"
            )

            existing_db_path = root / "existing_theater_db.json"
            existing_db_path.write_text(
                json.dumps(
                    {
                        "metadata": {
                            "schemaVersion": 1,
                            "appName": "JH Dress Circle",
                            "lastModifiedAt": "2026-11-20T00:00:00Z",
                            "lastBackupAt": None,
                        },
                        "reviews": [
                            {
                                "id": "existing-1",
                                "title": "이미 등록된 연극",
                                "watchedDate": "2026-04-05",
                                "sourceMeta": {
                                    "importedFrom": "instagram",
                                    "postKey": "different-folder-postkey",
                                    "originalCaptionHash": importer.sha256_hex(old_caption),
                                },
                            }
                        ],
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )

            session = importer.build_session_from_export(acct, existing_db_path=existing_db_path)
            self.assertEqual(len(session["items"]), 1)
            self.assertEqual(session["items"][0]["title"], "새로 추가할 연극")
            self.assertTrue(
                any(ex["reason"] == "already_in_existing_db" for ex in session["excluded"])
            )


if __name__ == "__main__":
    unittest.main()
