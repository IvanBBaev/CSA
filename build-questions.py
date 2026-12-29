#!/usr/bin/env python3
"""Parse the SecExams CSA PDF text into structured JSON of questions.

The CSA (ServiceNow Certified System Administrator) dump is the same SecExams
format as CIS-DF but contains only single- and multi-answer questions (no
drag-and-drop), so this parser is the CIS-DF one with the drag handling removed.
"""
import json
import re
import subprocess

from question_images import attach_illustrations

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


def validate_keys(questions):
    """Stop before replacing the bank when an extracted answer cannot be selected."""
    if not questions:
        raise ValueError("No questions extracted.")
    for question in questions:
        number = question["id"]
        if number < 1 or not question["text"].strip():
            raise ValueError(f"Question #{number} needs a positive ID and a prompt.")
        options = question["options"]
        letters = [opt["letter"] for opt in options]
        if len(letters) < 2 or letters != list("ABCDEFGHIJK"[:len(letters)]) or any(
            not opt["text"].strip() for opt in options
        ):
            raise ValueError(f"Question #{number} needs distinct consecutive options from A.")
        keys = question["correct"]
        if not keys or len(set(keys)) != len(keys) or not set(keys).issubset(letters):
            raise ValueError(f"Question #{number} has an invalid answer key.")
        required = expected_count(question["text"], number)
        if required is not None and len(keys) != required:
            raise ValueError(f"Question #{number} has an inconsistent selection count.")
        if question["type"] != ("multi" if len(keys) > 1 else "single"):
            raise ValueError(f"Question #{number} has the wrong question type.")


def main():
    text = subprocess.run(
        ["pdftotext", "csa.pdf", "-"], capture_output=True, text=True, check=True
    ).stdout
    questions = parse_questions(text)
    validate_keys(questions)
    attach_illustrations(questions)
    with open("site/questions.json", "w", encoding="utf-8") as f:
        json.dump(questions, f, indent=2, ensure_ascii=False)

    # Stats
    print(f"total questions: {len(questions)}")
    print(f"single: {sum(1 for q in questions if q['type']=='single')}")
    print(f"multi:  {sum(1 for q in questions if q['type']=='multi')}")


if __name__ == "__main__":
    main()
