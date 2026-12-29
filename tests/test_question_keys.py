import runpy
import unittest
from pathlib import Path


parse_questions = runpy.run_path(str(Path(__file__).resolve().parents[1] / "build-questions.py"))[
    "parse_questions"
]


class OptionKeyTest(unittest.TestCase):
    def parse(self, tail, answer):
        options = "\n".join(f"{letter}) Item {letter}" for letter in "ABCDEFGHI")
        rows = parse_questions(
            f"Question #1\nChoose two shapes.\n{options}\n{tail}\n"
            f"Explanation\nCorrect Answer:\n{answer}\n"
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["type"], "multi")
        self.assertEqual([opt["letter"] for opt in rows[0]["options"]], list("ABCDEFGHIJK"))
        return rows[0]

    def test_eleventh_letter_in_key_and_on_separate_lines(self):
        row = self.parse("J) Square\nK) Circle", "A K")
        self.assertEqual(row["correct"], ["A", "K"])

    def test_split_option_keeps_its_own_marker(self):
        for tail in [
            "J) Square   K. Circle (Correct Answer)",
            "J) Square\nK) Circle (Correct Answer)",
            "J) Square\nK. Circle (Correct\nAnswer)",
        ]:
            with self.subTest(tail=tail):
                row = self.parse(tail, "A")
                self.assertEqual(row["correct"], ["A", "K"])
                self.assertEqual([opt["text"] for opt in row["options"][-2:]], ["Square", "Circle"])

    def test_marker_before_a_joined_option_stays_with_j(self):
        row = self.parse("J) Square (Correct Answer)  K. Circle", "A")
        self.assertEqual(row["correct"], ["A", "J"])
