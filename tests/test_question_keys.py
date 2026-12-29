import runpy
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


builder = runpy.run_path(str(Path(__file__).resolve().parents[1] / "build-questions.py"))
parse_questions = builder["parse_questions"]
validate_keys = builder["validate_keys"]


class BankOutputTest(unittest.TestCase):
    def test_failed_replace_preserves_the_saved_bank_and_leaves_no_partial_file(self):
        write = builder["write_bank"]
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "questions.json"
            target.write_bytes(b"previous")
            mode = target.stat().st_mode
            rows = [{"id": 1, "text": "Résumé"}]
            with patch.object(Path, "replace", side_effect=OSError("synthetic write failure")):
                with self.assertRaisesRegex(OSError, "synthetic write failure"):
                    write(target, rows)
            self.assertEqual(target.read_bytes(), b"previous")
            self.assertEqual(list(target.parent.iterdir()), [target])
            write(target, rows)
            self.assertEqual(target.read_bytes(), json.dumps(rows, indent=2, ensure_ascii=False).encode())
            self.assertEqual(target.stat().st_mode, mode)
            self.assertEqual(list(target.parent.iterdir()), [target])

    def test_rebuild_uses_the_same_project_directory_as_the_offline_check(self):
        main = builder["main"]
        rows = [{
            "id": 1, "type": "single", "text": "Which shape?", "correct": ["A"],
            "options": [{"letter": "A", "text": "Circle"}, {"letter": "B", "text": "Square"}],
        }]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            writes = []
            environment = {
                "__file__": str(root / "build-questions.py"),
                "parse_questions": lambda text: rows,
                "attach_illustrations": lambda rows, folder: self.assertEqual(folder, root / "site" / "images"),
                "write_bank": lambda target, content: writes.append((target, content)),
            }
            with patch.dict(main.__globals__, environment), patch.object(subprocess, "run") as run:
                with patch("builtins.print"):
                    main()
            self.assertEqual(run.call_args.args[0], ["pdftotext", str(root / "csa.pdf"), "-"])
            self.assertEqual(writes, [(root / "site" / "questions.json", rows)])


class ChoiceLabelsTest(unittest.TestCase):
    def test_equal_display_text_must_agree_on_correctness(self):
        row = {
            "id": 72, "text": "Which identifier?", "type": "single", "correct": ["B"],
            "options": [{"letter": "A", "text": " Task "}, {"letter": "B", "text": "Task"}],
        }
        with self.assertRaisesRegex(ValueError, "Question #72 marks identical choices"):
            validate_keys([row])
        row["options"][0]["text"] = "task"
        validate_keys([row])
        row["options"][1]["text"] = "Task name"
        for label in ("Task  name", " Task\tname", "Task\r\n name"):
            with self.subTest(label=label), self.assertRaisesRegex(ValueError, "identical choices"):
                row["options"][0]["text"] = label
                validate_keys([row])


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

class SavedBankTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.site = self.root / "site"
        self.site.mkdir()
        self.path = self.site / "questions.json"
        self.single = {
            "id": 3, "type": "single", "text": "Pick a shape.",
            "options": [{"letter": "A", "text": "Circle"}, {"letter": "B", "text": "Star"}],
            "correct": ["B"],
        }
        self.multi = {**self.single, "id": 5, "text": "Select two.", "type": "multi", "correct": ["A", "B"]}

    def check(self, contents):
        self.path.write_text(contents, encoding="utf-8")
        try:
            return builder["check_site"](self.root, {})
        finally:
            self.assertEqual(self.path.read_text(encoding="utf-8"), contents)

    def test_complete_bank_needs_no_source_document(self):
        self.assertEqual(self.check(json.dumps([self.single, self.multi], indent=2)), 2)

    def test_edited_banks_fail_without_getting_replaced(self):
        for rows in [
            [], {}, [None], [self.single, self.single], [{**self.single, "id": True}],
            [{**self.single, "id": 2**53}], [{**self.single, "options": None}],
            [{**self.single, "options": [{"letter": "A", "text": "Circle"}, {}]}],
            [{**self.single, "correct": "B"}], [{**self.single, "correct": [[]]}],
            [{**self.single, "correct": ["C"]}], [{**self.multi, "correct": ["A", "A"]}],
            [{**self.multi, "text": "Select three."}], [{**self.multi, "type": "single"}],
        ]:
            with self.subTest(rows=rows), self.assertRaises(ValueError):
                self.check(json.dumps(rows))
        duplicate = json.dumps([self.single]).replace('"correct":', '"correct": ["A"], "correct":')
        with self.assertRaisesRegex(ValueError, "Duplicate JSON"):
            self.check(duplicate)
        with self.assertRaises(ValueError):
            self.check("[")

    def test_a_valid_key_cannot_hide_a_stale_illustration(self):
        saved = {**self.single, "image": "images/shape.svg", "imageAlt": "A circle."}
        with self.assertRaisesRegex(ValueError, "Question #3"):
            self.check(json.dumps([saved]))
