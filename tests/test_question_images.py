import tempfile
import unittest
from pathlib import Path

from question_images import attach_illustrations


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

    def test_invalid_images_and_descriptions_stop_the_build(self):
        for file, alt in [
            ("absent.svg", "Outline"),
            ("../shape.svg", "Outline"),
            ("shape.svg", "  "),
            ("shape.svg", "shape.svg"),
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
