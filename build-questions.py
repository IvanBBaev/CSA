#!/usr/bin/env python3
"""Parse the SecExams CSA PDF text into structured JSON of questions.

The CSA (ServiceNow Certified System Administrator) dump is the same SecExams
format as CIS-DF but contains only single- and multi-answer questions (no
drag-and-drop), so this parser is the CIS-DF one with the drag handling removed.
"""
import argparse
import json
from pathlib import Path
import re
import subprocess
from shutil import copymode
from uuid import uuid4

from question_images import ILLUSTRATIONS, attach_illustrations, check_illustrations

KEY_LABEL = re.compile(r"^[ \t]*Correct\s+Answer:[ \t]*", re.MULTILINE | re.IGNORECASE)
KEY_MARK = re.compile(r"\(\s*Correct\s+Answer\s*\)", re.IGNORECASE)
COUNTS = "one two three four five six seven eight nine ten eleven".split()


def expected_count(stem, number):
    """Check all printed counts independently, including repeated trailing hints."""
    tokens = []
    leading = re.match(r"(?:choose|select)\s+(\w+)\b", stem.strip(), re.I)
    if leading:
        token = leading.group(1).lower()
        if token in COUNTS or token.isdecimal():
            tokens.append(token)
    while True:
        hint = re.search(r"\(\s*(?:choose|select)\b([^)]*)\)\s*\.?\s*$", stem, re.I)
        if not hint:
            break
        tokens.append(re.sub(r"\.$", "", hint.group(1).strip().lower()).strip())
        stem = stem[:hint.start()]
    counts = set()
    for token in tokens:
        if token in COUNTS:
            counts.add(COUNTS.index(token) + 1)
        elif re.fullmatch(r"[1-9]|1[01]", token):
            counts.add(int(token))
        else:
            raise ValueError(f"Question #{number} has an invalid selection count.")
    if len(counts) > 1:
        raise ValueError(f"Question #{number} has conflicting selection counts.")
    return counts.pop() if counts else None


def read_key(body, markers, stem, number):
    """Read the entire key, including comma-separated and wrapped answer blocks."""
    blocks = list(KEY_LABEL.finditer(body))
    if len(blocks) > 1:
        raise ValueError(f"Question #{number} has multiple answer blocks.")
    printed = set()
    if blocks:
        lines = body[blocks[0].end():].lstrip().splitlines()
        key = lines[0].strip().upper() if lines else ""
        for line in lines[1:]:
            if not key.endswith(","):
                break
            key += line.strip().upper()
        if not key and not markers:
            raise ValueError(f"Question #{number} has no answer key.")
        if key and not re.fullmatch(r"[A-K](?:(?:\s*,\s*|\s*)[A-K])*\s*\??", key):
            raise ValueError(f"Question #{number} has an invalid answer key.")
        letters = re.findall(r"[A-K]", key)
        printed = set(letters)
        if len(printed) != len(letters):
            raise ValueError(f"Question #{number} repeats a correct option.")
    required = expected_count(stem, number)
    combined = printed | markers
    # Some multi-selects split the key between the answer block and inline
    # marks. Combine the two only when the printed count supports that reading.
    if required is not None and len(combined) != required:
        raise ValueError(f"Question #{number} has an inconsistent selection count.")
    if required is None and markers and printed and not markers.issubset(printed):
        raise ValueError(f"Question #{number} has conflicting answer keys.")
    return sorted(combined)


def parse_questions(txt):
    """Parse extracted question text without reading or writing files."""
    noise = [
        re.compile(r"Page \d+ of \d+"),
        re.compile(r"ServiceNow.* - CSA Practice Questions - SecExams\.com"),
        re.compile(r"Community Discussion|Questions List"),
    ]
    lines = (line.strip() for line in txt.splitlines())
    text = "\n".join(line for line in lines if not any(p.fullmatch(line) for p in noise))
    parts = iter(re.split(r"^Question #(\d+)\s*$", text, flags=re.MULTILINE)[1:])
    questions = {}

    def add(row):
        number = row["id"]
        if number in questions and questions[number] != row:
            raise ValueError(f"Question #{number} has conflicting entries.")
        questions[number] = row

    for header, body in zip(parts, parts):
        # Page-number-only entries can be longer than a genuine question.
        # Inspect every other occurrence before accepting a repeated ID.
        number = int(header)
        raw = body.strip()
        if all(word.isdecimal() for word in raw.split()):
            continue
        prompt = re.split(r"^Explanation\s*$", raw, maxsplit=1, flags=re.MULTILINE)[0]
        prompt = KEY_LABEL.split(prompt, maxsplit=1)[0]
        stem = []
        options = []
        for line in prompt.splitlines():
            if not line or line.isdecimal():
                continue
            match = re.match(r"^([A-Z])\)\s*(.*)$", line)
            if match:
                options.append([match.group(1), match.group(2)])
            elif options:
                options[-1][1] += " " + line
            else:
                stem.append(line)

        text = " ".join(stem)
        # A trailing option can appear on the preceding line, e.g. "J) Star K. Dot".
        if options and options[-1][0] < "K":
            letter, value = options[-1]
            following = chr(ord(letter) + 1)
            joined = re.match(rf"^(.*?)\s+{following}\.\s+(.+)$", value)
            if joined:
                options[-1][1] = joined.group(1).strip()
                options.append([following, joined.group(2).strip()])

        # Retain markers until wrapped option text has been reassembled.
        marked = {letter for letter, value in options if KEY_MARK.search(value)}
        keys = read_key(raw, marked, text, number)
        add({
            "id": number,
            "type": "multi" if len(keys) > 1 else "single",
            "text": text,
            "options": [
                {"letter": letter, "text": " ".join(KEY_MARK.sub(" ", value).split())}
                for letter, value in options
            ],
            "correct": keys,
        })
    return [questions[number] for number in sorted(questions)]


def displayed_label(label):
    """Match the browser's whitespace collapsing without changing the saved text."""
    return re.sub(r"[ \t\r\n]+", " ", label.strip())


def validate_keys(questions):
    """Apply the same checks to extracted rows and to a saved question bank."""
    if not isinstance(questions, list) or not questions:
        raise ValueError("No questions extracted.")
    seen = set()
    for question in questions:
        number = question.get("id") if isinstance(question, dict) else None
        if type(number) is not int or not 1 <= number <= 2**53 - 1 or number in seen:
            raise ValueError("Question IDs must be unique positive safe integers.")
        seen.add(number)
        stem = question.get("text")
        if not isinstance(stem, str) or not stem.strip():
            raise ValueError(f"Question #{number} needs a prompt.")
        options = question.get("options")
        if not isinstance(options, list) or len(options) < 2:
            raise ValueError(f"Question #{number} needs at least two options.")
        letters = []
        for option in options:
            if (not isinstance(option, dict) or not isinstance(option.get("text"), str)
                    or not option["text"].strip()):
                raise ValueError(f"Question #{number} needs nonempty options.")
            letters.append(option.get("letter"))
        if letters != list("ABCDEFGHIJK"[:len(letters)]):
            raise ValueError(f"Question #{number} needs distinct consecutive options from A.")
        keys = question.get("correct")
        if (not isinstance(keys, list) or not keys or any(key not in letters for key in keys)
                or len(set(keys)) != len(keys)):
            raise ValueError(f"Question #{number} has an invalid answer key.")
        keyed_labels = {displayed_label(o["text"]) for o in options if o["letter"] in keys}
        if any(o["letter"] not in keys and displayed_label(o["text"]) in keyed_labels for o in options):
            raise ValueError(f"Question #{number} marks identical choices differently.")
        required = expected_count(stem, number)
        if required is not None and len(keys) != required:
            raise ValueError(f"Question #{number} has an inconsistent selection count.")
        if question.get("type") != ("multi" if len(keys) > 1 else "single"):
            raise ValueError(f"Question #{number} has the wrong question type.")


def distinct_object(pairs):
    """Reject duplicate JSON members before a later answer can replace an earlier one."""
    obj = {}
    for key, value in pairs:
        if key in obj:
            raise ValueError("Duplicate JSON member in question data.")
        obj[key] = value
    return obj


def check_site(root, catalog=ILLUSTRATIONS):
    """Validate the saved bank without extracting the PDF or replacing any file."""
    site = Path(root) / "site"
    bank = (site / "questions.json").read_text(encoding="utf-8")
    questions = json.loads(bank, object_pairs_hook=distinct_object)
    validate_keys(questions)
    check_illustrations(questions, site, catalog)
    return len(questions)


def write_bank(target, questions):
    """Replace the bank only after the complete JSON file closes successfully."""
    payload = json.dumps(questions, indent=2, ensure_ascii=False)
    pending = target.with_name(f".{target.name}.{uuid4().hex}.tmp")
    # Open exclusively before taking responsibility for this temporary file.
    stream = pending.open("x", encoding="utf-8")
    try:
        with stream:
            stream.write(payload)
        if target.exists():
            copymode(target, pending)
        pending.replace(target)
    except BaseException:
        pending.unlink(missing_ok=True)
        raise


def main():
    root = Path(__file__).resolve().parent
    text = subprocess.run(
        ["pdftotext", str(root / "csa.pdf"), "-"], capture_output=True, text=True, check=True
    ).stdout
    questions = parse_questions(text)
    validate_keys(questions)
    attach_illustrations(questions, root / "site" / "images")
    write_bank(root / "site" / "questions.json", questions)

    # Stats
    print(f"total questions: {len(questions)}")
    print(f"single: {sum(1 for q in questions if q['type']=='single')}")
    print(f"multi:  {sum(1 for q in questions if q['type']=='multi')}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Validate the saved bank without rebuilding it.")
    args = parser.parse_args()
    try:
        if args.check:
            count = check_site(Path(__file__).resolve().parent)
            print(f"Checked {count} saved questions.")
        else:
            main()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        action = "check" if args.check else "build"
        raise SystemExit(f"Could not {action} the question bank. {error}") from None
