import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import ticket_importer as ti  # noqa: E402


def _make_sample_png(path: Path, color: tuple[int, int, int]) -> None:
    from PIL import Image  # type: ignore

    path.parent.mkdir(parents=True, exist_ok=True)
    img = Image.new("RGB", (1400, 900), color=color)
    img.save(path, format="PNG")


class TestTicketImporter(unittest.TestCase):
    def test_prepare_creates_webp_bundle_dedupes_identical_and_numbered_copies(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            raw_dir = tmp_path / "raw_photos"
            work_dir = tmp_path / "work"

            _make_sample_png(raw_dir / "IMG_001.png", (120, 40, 60))
            _make_sample_png(raw_dir / "IMG_002.png", (40, 120, 60))
            # IMG_001과 바이트 동일 중복 사진 -> 자동 스킵 검증
            _make_sample_png(raw_dir / "IMG_003_dup.png", (120, 40, 60))

            res = ti.prepare_ticket_photos(
                photos_dir=raw_dir,
                work_dir=work_dir,
                batch_size=2,
                make_numbered_copies=True,
            )
            self.assertEqual(res["totalPhotos"], 2)
            self.assertEqual(res["duplicateSkippedCount"], 1)
            self.assertEqual(res["batchCount"], 1)

            manifest = json.loads((work_dir / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(len(manifest["entries"]), 2)
            self.assertEqual(manifest["entries"][0]["bundleFile"], "ticket_0001.webp")
            self.assertTrue((work_dir / "photo_bundle" / "ticket_0001.webp").is_file())
            self.assertTrue((work_dir / "gemini_batches" / "batch_01" / "01_ticket_0001.webp").is_file())
            self.assertTrue((work_dir / "gemini_ticket_prompt.txt").is_file())

            # 긴 변 1024px 리사이즈 확인
            from PIL import Image  # type: ignore

            with Image.open(work_dir / "photo_bundle" / "ticket_0001.webp") as out_img:
                self.assertLessEqual(max(out_img.size), 1024)

    def test_build_matches_existing_isolates_invalid_and_strips_pii_and_rating(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            raw_dir = tmp_path / "raw_photos"
            work_dir = tmp_path / "work"

            for idx, col in enumerate(
                [(10, 20, 30), (40, 50, 60), (70, 80, 90), (100, 110, 120)], start=1
            ):
                _make_sample_png(raw_dir / f"t{idx}.png", col)

            ti.prepare_ticket_photos(photos_dir=raw_dir, work_dir=work_dir, batch_size=10)

            # 기존 theater_db.json (조씨 고아 19:30 후기 1건)
            existing_db_path = tmp_path / "existing_theater_db.json"
            existing_db_path.write_text(
                json.dumps(
                    {
                        "metadata": {
                            "schemaVersion": 1,
                            "appName": "JH Dress Circle",
                            "lastModifiedAt": "2025-05-01T00:00:00Z",
                            "lastBackupAt": None,
                        },
                        "reviews": [
                            {
                                "id": "existing-rev-001",
                                "title": "조씨 고아, 복수의 씨앗",
                                "watchedDate": "2025-04-12",
                                "personalCode": "2.9",
                                "showTime": "19:30",
                                "venue": "국립극단 명동예술극장",
                                "selectionReason": "고선웅 연출",
                                "oneLiner": "강렬한 비극",
                                "critique": {
                                    "directionAndScript": "연출 좋음",
                                    "acting": "",
                                    "stagecraft": "",
                                },
                                "recommendation": "",
                                "recommendationStatus": "recommended",
                                "postscripts": [],
                                "hashtags": ["조씨고아"],
                                "hideHashtagsOnCopy": False,
                                "internalThemes": ["비극"],
                                "photoFileIds": ["drive-curtain-1"],
                                "sourceMeta": {"importedFrom": "instagram", "postKey": "ig-1"},
                                "createdAt": "2025-04-12T15:00:00Z",
                                "updatedAt": "2025-04-12T15:00:00Z",
                            }
                        ],
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )

            # Gemini 웹 배치 JSON (마크다운 펜스 + PII/별점 오염 + 종일반 + 날짜 오류 혼합)
            batch_json_text = """여기 결과입니다:
```json
[
  {
    "photoIndex": 1,
    "title": "조씨고아",
    "watchedDate": "2025.04.12",
    "showTime": "오후 7시 30분",
    "venue": "명동예술극장",
    "runtimeMin": 150,
    "rating": 5,
    "buyerName": "홍길동",
    "ticket": {
      "seat": "1층 C열 7번",
      "seatGrade": "R석",
      "price": "50,000원",
      "discountType": "재관람할인",
      "bookingChannel": "국립극단",
      "barcode": "1234567890",
      "cast": ["배우A"],
      "production": "국립극단"
    },
    "needsCheck": false,
    "uncertainFields": [],
    "ocrNote": ""
  },
  {
    "photoIndex": 2,
    "title": "조씨 고아, 복수의 씨앗",
    "watchedDate": "2025-04-12",
    "showTime": "14:00",
    "venue": "국립극단 명동예술극장",
    "runtimeMin": null,
    "ticket": {
      "seat": "2층 A열 1번",
      "seatGrade": "S석",
      "price": 0,
      "discountType": "초대권",
      "bookingChannel": "현장발권",
      "cast": [],
      "production": null
    },
    "needsCheck": false,
    "uncertainFields": [],
    "ocrNote": ""
  },
  {
    "photoIndex": 3,
    "title": "햄릿",
    "watchedDate": "2023-02-29",
    "showTime": "19:30",
    "venue": "예술의전당 자유소극장",
    "runtimeMin": null,
    "ticket": {"seat": "B구역 1열 2번"},
    "needsCheck": false,
    "uncertainFields": [],
    "ocrNote": ""
  },
  {
    "photoIndex": 4,
    "title": "갈매기",
    "watchedDate": "2024-07-08",
    "showTime": "19:30",
    "venue": "두산아트센터 Space111",
    "runtimeMin": null,
    "ticket": {"seat": "자유석"},
    "needsCheck": true,
    "uncertainFields": ["watchedDate"],
    "ocrNote": "감열지 흐림"
  }
]
```"""
            (work_dir / "gemini_json" / "batch_01.json").write_text(batch_json_text, encoding="utf-8")

            summary = ti.build_ticket_import_bundle(
                work_dir=work_dir,
                existing_db_path=existing_db_path,
            )
            self.assertEqual(summary["matchedExistingCount"], 1)
            self.assertEqual(summary["newTicketOnlyCount"], 1)
            self.assertEqual(summary["needsManualCheckCount"], 2)
            self.assertTrue((work_dir / "review_report.html").is_file())

            imported = json.loads((work_dir / "tickets_import.json").read_text(encoding="utf-8"))
            self.assertEqual(len(imported["reviews"]), 2)

            patched = next(r for r in imported["reviews"] if r["id"] == "existing-rev-001")
            self.assertEqual(patched["personalCode"], "2.9")
            self.assertEqual(patched["photoFileIds"], ["drive-curtain-1"])
            self.assertEqual(patched["ticket"]["photoFileIds"], ["bundle:ticket_0001.webp"])
            self.assertEqual(patched["ticket"]["price"], 50000)
            self.assertNotIn("rating", patched)
            self.assertNotIn("buyerName", patched)
            self.assertNotIn("barcode", patched["ticket"])

            matinee = next(r for r in imported["reviews"] if r["id"] != "existing-rev-001")
            self.assertEqual(matinee["showTime"], "14:00")
            self.assertEqual(matinee["ticket"]["price"], 0)
            self.assertEqual(matinee["sourceMeta"]["importedFrom"], "ticket")

            # 수동 검수 파일 보정 후 재빌드 검증
            manual_items = json.loads((work_dir / "needs_manual_check.json").read_text(encoding="utf-8"))
            self.assertEqual(len(manual_items), 2)
            manual_items[0]["watchedDate"] = "2023-02-28"
            manual_items[1]["needsCheck"] = False
            fixes_path = work_dir / "manual_fixes.json"
            fixes_path.write_text(json.dumps(manual_items, ensure_ascii=False), encoding="utf-8")

            summary2 = ti.build_ticket_import_bundle(
                work_dir=work_dir,
                existing_db_path=existing_db_path,
                manual_fixes_path=fixes_path,
            )
            self.assertEqual(summary2["needsManualCheckCount"], 0)
            self.assertEqual(summary2["importReadyCount"], 4)

    def test_extract_api_resumes_jsonl_and_retries_needs_check_with_pro(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            raw_dir = tmp_path / "raw"
            work_dir = tmp_path / "work"
            _make_sample_png(raw_dir / "a.png", (10, 10, 10))
            _make_sample_png(raw_dir / "b.png", (20, 20, 20))
            ti.prepare_ticket_photos(photos_dir=raw_dir, work_dir=work_dir)

            # a.png(ticket_0001.webp)는 이미 완료된 체크포인트로 선기록
            (work_dir / "extracted_api.jsonl").write_text(
                json.dumps(
                    {
                        "bundleFile": "ticket_0001.webp",
                        "ticketIndex": 1,
                        "model": "gemini-2.5-flash",
                        "data": {
                            "title": "기존 완료작",
                            "watchedDate": "2024-01-01",
                            "showTime": "19:30",
                            "venue": "대학로예술극장",
                            "runtimeMin": None,
                            "ticket": {},
                            "needsCheck": False,
                            "uncertainFields": [],
                            "ocrNote": "",
                        },
                    },
                    ensure_ascii=False,
                )
                + "\n",
                encoding="utf-8",
            )

            called_models: list[str] = []

            def fake_urlopen(req, timeout=60):  # noqa: ANN001
                url = req.full_url
                if "gemini-2.5-flash" in url:
                    called_models.append("flash")
                    body = {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [
                                        {
                                            "text": json.dumps(
                                                {
                                                    "title": "흐린 티켓",
                                                    "watchedDate": None,
                                                    "showTime": "19:30",
                                                    "venue": "자유소극장",
                                                    "runtimeMin": None,
                                                    "ticket": {
                                                        "seat": "A열 1번",
                                                        "seatGrade": None,
                                                        "price": None,
                                                        "discountType": None,
                                                        "bookingChannel": None,
                                                        "cast": [],
                                                        "production": None,
                                                    },
                                                    "needsCheck": True,
                                                    "uncertainFields": ["watchedDate"],
                                                    "ocrNote": "연도 불명확",
                                                }
                                            )
                                        }
                                    ]
                                }
                            }
                        ]
                    }
                else:
                    called_models.append("pro")
                    body = {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [
                                        {
                                            "text": json.dumps(
                                                {
                                                    "title": "선명 판독작",
                                                    "watchedDate": "2024-05-05",
                                                    "showTime": "19:30",
                                                    "venue": "예술의전당 자유소극장",
                                                    "runtimeMin": 100,
                                                    "ticket": {
                                                        "seat": "A열 1번",
                                                        "seatGrade": "R석",
                                                        "price": 45000,
                                                        "discountType": "일반",
                                                        "bookingChannel": "예술의전당",
                                                        "cast": [],
                                                        "production": None,
                                                    },
                                                    "needsCheck": False,
                                                    "uncertainFields": [],
                                                    "ocrNote": "",
                                                }
                                            )
                                        }
                                    ]
                                }
                            }
                        ]
                    }
                resp = mock.MagicMock()
                resp.__enter__.return_value = resp
                resp.read.return_value = json.dumps(body).encode("utf-8")
                return resp

            with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
                res = ti.extract_tickets_via_api(
                    work_dir=work_dir,
                    api_key="test-key",
                    model="gemini-2.5-flash",
                    retry_pro_model="gemini-2.5-pro",
                    concurrency=1,
                )

            # ticket_0001은 스킵, ticket_0002만 flash -> needsCheck=true로 pro 2차 판독
            self.assertEqual(called_models, ["flash", "pro"])
            self.assertEqual(res["newlyExtracted"], 1)
            self.assertEqual(res["proRetried"], 1)

            records = ti.load_jsonl_records(work_dir / "extracted_api.jsonl")
            self.assertEqual(records["ticket_0002.webp"]["model"], "gemini-2.5-pro")
            self.assertEqual(records["ticket_0002.webp"]["data"]["watchedDate"], "2024-05-05")


if __name__ == "__main__":
    unittest.main()
