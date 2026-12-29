import runpy
import unittest
from pathlib import Path


builder = runpy.run_path(str(Path(__file__).resolve().parents[1] / "build-questions.py"))
parse_questions = builder["parse_questions"]
validate_keys = builder["validate_keys"]


class OptionKeyTest(unittest.TestCase):
    def parse(self, tail, answer):
        options = "\n".join(f"{letter}) Item {letter}" for letter in "ABCDEFGHI")
        rows = parse_questions(
            f"Question #1\nChoose two shapes.\n{options}\n{tail}\n"
            f"Explanation\nCorrect Answer:\n{answer}\n"
        )
        validate_keys(rows)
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

class BankValidationTest(unittest.TestCase):
    def test_incomplete_or_ambiguous_keys_stop_regeneration(self):
        for prompt, options, key in (
            ("Pick one", "A) Circle\nB) Star", "C"),
            ("Pick one", "A) Circle\nB) Star", ""),
            ("Choose two", "A) Circle\nB) Star", "A"),
            ("Pick one", "A) Circle\nA) Star", "A"),
            ("Pick one", "A) Circle\nB)", "B"),
        ):
            text = f"Question #5\n{prompt}\n{options}\nExplanation\nCorrect Answer: {key}\n"
            with self.subTest(text=text), self.assertRaisesRegex(ValueError, "Question #5"):
                validate_keys(parse_questions(text))

    def test_empty_bank_is_not_a_valid_extraction(self):
        with self.assertRaises(ValueError):
            validate_keys(parse_questions("No questions on this page."))

class SelectionCountTest(unittest.TestCase):
    def row(self, prompt, key, options="A) Circle\nB) Star\nC) Square\nD) Line\nE) Ring"):
        text = f"Question #7\n{prompt}\n{options}\n{key}\n"
        rows = parse_questions(text)
        validate_keys(rows)
        self.assertEqual(len(rows), 1)
        return rows[0]

    def test_multiple_letters_are_never_truncated_to_the_first(self):
        for key in ["A,C", "A, C?", "AC", "A C", "\na, c", "A,\nC"]:
            with self.subTest(key=key):
                row = self.row("Find shapes.", "Correct Answer: " + key)
                self.assertEqual(row["correct"], ["A", "C"])
                self.assertEqual(row["type"], "multi")
                self.assertEqual(row["options"][-1]["text"], "Ring")

    def test_all_instructions_must_agree_even_when_the_last_one_matches_the_key(self):
        def read(prompt):
            return self.row(prompt, "Correct Answer: A,C")

        self.assertEqual(read("Select two colors. (Choose 2).")["correct"], ["A", "C"])
        for prompt in [
            "Select three colors. (Choose two.)",
            "Choose 1 color. (Select 2).",
            "Pick colors. (Choose one.) (Select two.)",
            "Pick colors. (Choose 3).",
        ]:
            with self.subTest(prompt=prompt), self.assertRaisesRegex(ValueError, "Question #"):
                read(prompt)

    def test_four_and_five_choices_are_checked_exactly(self):
        for hint, key in [("Choose four.", "ACDE"), ("select 4", "ABCD"), ("Choose FIVE.", "ABCDE")]:
            with self.subTest(hint=hint):
                row = self.row(f"Find shapes. ({hint})", "Explanation\nCorrect Answer:\n" + key)
                self.assertEqual(row["correct"], list(key))

    def test_wrapped_markers_belong_to_their_options(self):
        options = "A) Filled\ncircle (Correct\nAnswer)\nB) Star\nC) Square\n(Correct Answer)"
        for key in ["", "Correct Answer: A", "Correct Answer: AC"]:
            with self.subTest(key=key):
                row = self.row("Choose two shapes.", key, options)
                self.assertEqual(row["correct"], ["A", "C"])
                self.assertEqual([opt["text"] for opt in row["options"]],
                                 ["Filled circle", "Star", "Square"])

    def test_incomplete_ambiguous_or_malformed_keys_stop_the_import(self):
        for prompt, key in [
            ("Find shapes. (Choose four.)", "ABC"),
            ("Find shapes. (Choose five.)", "ABCD"),
            ("Select 3 shapes.", "AB"),
            ("Find shapes. (Select 0.)", "AB"),
            ("Find shapes.", "A,"),
            ("Find shapes.", "A, , C"),
            ("Find shapes.", "A, A"),
            ("Find shapes.", "AC Z"),
            ("Find shapes.", "A or C"),
            ("Find shapes.", "A\nCorrect Answer: C"),
            ("Find shapes.", "F"),
            ("Find shapes.", ""),
        ]:
            with self.subTest(prompt=prompt, key=key), self.assertRaisesRegex(ValueError, "Question #7"):
                self.row(prompt, "Correct Answer: " + key)

    def test_conflicting_markers_and_missing_options_are_not_silently_accepted(self):
        for options in [
            "A) Circle\nB) Star (Correct Answer)", "A) Circle\nC) Star",
            "A) Circle\nA) Star", "A) Circle\nB)", "No options here.",
        ]:
            with self.subTest(options=options), self.assertRaisesRegex(ValueError, "Question #7"):
                self.row("Pick a shape.", "Correct Answer: A", options)

class DuplicateHeaderTest(unittest.TestCase):
    row = "Question #7\nPick a shape.\nA) Circle\nB) Star\nCorrect Answer: A\n"

    def test_long_contents_entries_and_exact_duplicates_do_not_hide_the_question(self):
        contents = "Question #7\n" + ("14\n" * 100)
        other = self.row.replace("#7", "#2")
        rows = parse_questions(contents + self.row + other + self.row + contents)
        validate_keys(rows)
        self.assertEqual([(q["id"], q["correct"]) for q in rows], [(2, ["A"]), (7, ["A"])])

    def test_even_a_shorter_conflicting_entry_is_an_error(self):
        for other in [
            self.row.replace("Circle", "Dot"),
            self.row.replace("shape", "side"),
            self.row.replace("Answer: A", "Answer: B"),
            self.row.replace("Answer: A", "Answer: Z"),
            "Question #7\nNo usable prompt.\n",
        ]:
            for source in [self.row + other, other + self.row]:
                with self.subTest(source=source), self.assertRaisesRegex(ValueError, "Question #7"):
                    validate_keys(parse_questions(source))
