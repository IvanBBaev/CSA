import json
import tempfile
import unittest
from pathlib import Path

from question_images import attach_illustrations, check_site


class IllustrationTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.folder = Path(directory.name)
        self.catalog = {5: ("shape.svg", "A circle above a square.")}
        self.image = self.folder / "shape.svg"
        self.image.write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="24">'
            '<circle cx="6" cy="5" r="4"/><rect x="2" y="12" width="8" height="8"/></svg>',
            encoding="utf-8",
        )

    def test_only_mapped_questions_get_a_path_and_description(self):
        questions = [{"id": 3}, {"id": 5}]
        attach_illustrations(questions, self.folder, self.catalog)
        self.assertEqual(questions[0], {"id": 3})
        self.assertEqual(questions[1]["image"], "images/shape.svg")
        self.assertEqual(questions[1]["imageAlt"], "A circle above a square.")

    def test_joiners_and_marks_survive_in_a_readable_description(self):
        alt = "A developer 👩\u200d💻 beside an airplane ✈\ufe0f."
        questions = [{"id": 5}]
        attach_illustrations(questions, self.folder, {5: ("shape.svg", alt)})
        self.assertEqual(questions[0]["imageAlt"], alt)

    def test_dotted_i_does_not_disguise_the_filename_as_a_description(self):
        filename = "i\u0307tem.svg"
        (self.folder / filename).write_bytes(self.image.read_bytes())
        for alt in ["\u0130TEM.SVG", "Images/\u0130TEM.SVG"]:
            with self.subTest(alt=alt), self.assertRaisesRegex(ValueError, "alternative text"):
                attach_illustrations([{"id": 5}], self.folder, {5: (filename, alt)})

    def test_invalid_images_and_descriptions_stop_the_build(self):
        for file, alt in [
            ("absent.svg", "Outline"),
            ("../shape.svg", "Outline"),
            ("shape.svg", "  "),
            ("shape.svg", "\u200b"),
            ("shape.svg", "\u0345"),
            ("shape.svg", "\u2066 \u2069\u0000"),
            ("shape.svg", "\u200d\ufe0f"),
            ("shape.svg", "sha\u200bpe.svg"),
            ("shape.svg", " Im\u2060ages/SHAPE.svg "),
            ("shape.svg", "shape.svg"),
            ("SHAPE.svg", "A circle."),
            ("shape.svg", " Images/SHAPE.svg "),
            ("shape.svg", None),
        ]:
            with self.subTest(file=file, alt=alt), self.assertRaises(ValueError):
                attach_illustrations([{"id": 5}], self.folder, {5: (file, alt)})
        self.image.write_bytes(b"")
        with self.assertRaises(ValueError):
            attach_illustrations([{"id": 5}], self.folder, self.catalog)

    def test_each_illustration_needs_exactly_one_question(self):
        for questions in [[], [{"id": 5}, {"id": 5}]]:
            with self.subTest(questions=questions), self.assertRaises(ValueError):
                attach_illustrations(questions, self.folder, self.catalog)

    def test_bad_mapping_leaves_earlier_questions_untouched(self):
        questions = [{"id": 5}, {"id": 6}]
        catalog = {**self.catalog, 6: ("absent.svg", "A square.")}
        with self.assertRaisesRegex(ValueError, "Question #6"):
            attach_illustrations(questions, self.folder, catalog)
        self.assertEqual(questions, [{"id": 5}, {"id": 6}])

    def test_audit_checks_the_saved_bank_and_leaves_every_byte_unchanged(self):
        site = self.folder / "site"
        images = site / "images"
        images.mkdir(parents=True)
        asset = images / self.image.name
        asset.write_bytes(self.image.read_bytes())
        bank = site / "questions.json"
        plain = {"id": 3}
        question = {"id": 5}
        attach_illustrations([question], images, self.catalog)

        def write(rows):
            text = json.dumps(rows, indent=2)
            bank.write_text(text, encoding="utf-8")
            return text

        valid = write([plain, question])
        self.assertEqual(check_site(site, self.catalog), 1)
        self.assertEqual(bank.read_text(encoding="utf-8"), valid)
        for rows in [
            [plain, {"id": 5}],
            [plain, {**question, "image": "images/SHAPE.svg"}],
            [plain, {**question, "imageAlt": "Previous description."}],
            [{**plain, "image": "images/shape.svg"}, question],
            [{**plain, "imageAlt": "Orphan caption."}, question],
            [plain], [question, question], [], [None],
        ]:
            with self.subTest(rows=rows):
                before = write(rows)
                with self.assertRaises(ValueError):
                    check_site(site, self.catalog)
                self.assertEqual(bank.read_text(encoding="utf-8"), before)
        write([plain, question])
        asset.unlink()
        with self.assertRaisesRegex(ValueError, "Question #5"):
            check_site(site, self.catalog)
