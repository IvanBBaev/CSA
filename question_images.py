"""Question illustrations maintained separately from the extracted PDF text."""
import json
import unicodedata
from pathlib import Path


ILLUSTRATIONS = {
    122: (
        "connect-chat-banner.png",
        "The banner highlights two overlapping speech bubbles between the search and help icons.",
    ),
    148: (
        "form-context-menu.png",
        "The menu beside Catalog Task lists Save, Configure, Export, View, Show XML, History and Reload form, among other actions.",
    ),
    241: (
        "reference-preview-icon.png",
        "The Incident form highlights a circled i to the right of the Caller field, after the search and related-record icons.",
    ),
    285: (
        "filter-breadcrumb.png",
        "The Tasks filter reads All > Assignment group = Network .or. Assignment group = Hardware.",
    ),
    294: (
        "catalog-order-laptop.png",
        "The Developer Laptop catalog item shows a MacBook Pro, quantity 1 and delivery in five days. Order Now is highlighted above Add to Cart.",
    ),
    300: (
        "update-set-batch.jpg",
        "Update Set 1 branches to 1.1 and 1.2. The children of 1.1 are 1.1.1, 1.1.2 and 1.1.3. Under 1.1.3 are 1.1.3.1 and 1.1.3.2. The children of 1.2 are 1.2.1 and 1.2.2.",
    ),
}


def _image_label_key(value):
    """Compare visible text only. Keep the original label for assistive technology."""
    # Lowercasing dotted I adds a combining dot. Remove marks before full
    # case folding, which can turn a standalone U+0345 into a visible iota.
    lowered = unicodedata.normalize("NFC", value).lower()
    return "".join(
        char for char in lowered
        if unicodedata.category(char) not in {"Cc", "Cf", "Cs", "Mn", "Me"}
    ).strip().casefold()


def _expected(questions, folder, catalog):
    """Match the exact filenames served on Pages, even on a case-insensitive disk."""
    if not isinstance(questions, list) or not questions:
        raise ValueError("Expected a nonempty question bank")
    files = {path.name for path in Path(folder).glob("*") if path.is_file() and path.stat().st_size}
    mapped = {}
    for question in questions:
        if not isinstance(question, dict) or type(question.get("id")) is not int:
            raise ValueError("Expected a question number")
        number = question["id"]
        if number not in catalog:
            continue
        if number in mapped:
            raise ValueError(f"Duplicate illustrated question #{number}")
        filename, description = catalog[number]
        if (not isinstance(filename, str) or filename != filename.strip()
                or "\\" in filename or filename not in files):
            raise ValueError(f"Question #{number} needs a nonempty image with the exact filename")
        image = f"images/{filename}"
        alt = description.strip() if isinstance(description, str) else ""
        key = _image_label_key(alt)
        if not key or key in (_image_label_key(filename), _image_label_key(image)):
            raise ValueError(f"Question #{number} needs alternative text")
        mapped[number] = {"image": image, "imageAlt": alt}

    missing = sorted(set(catalog) - mapped.keys())
    if missing:
        raise ValueError(f"Missing illustrated questions {missing}")
    return mapped


def attach_illustrations(questions, folder=Path("site/images"), catalog=ILLUSTRATIONS):
    """Validate all mappings before changing the first question."""
    mapped = _expected(questions, folder, catalog)
    for question in questions:
        if question["id"] in mapped:
            question.update(mapped[question["id"]])


def check_illustrations(questions, site, catalog=ILLUSTRATIONS):
    """Verify the saved rows against their catalog and the deployed files."""
    mapped = _expected(questions, Path(site) / "images", catalog)
    for question in questions:
        number = question["id"]
        saved = {key: question[key] for key in ("image", "imageAlt") if key in question}
        if saved != mapped.get(number, {}):
            raise ValueError(f"Question #{number} has missing, unexpected or outdated illustration data")
    return len(mapped)


def check_site(site, catalog=ILLUSTRATIONS):
    """Check illustrations alone without regenerating the question bank."""
    bank = Path(site) / "questions.json"
    return check_illustrations(json.loads(bank.read_text(encoding="utf-8")), site, catalog)


if __name__ == "__main__":
    try:
        count = check_site(Path(__file__).resolve().parent / "site")
    except (OSError, ValueError) as error:
        raise SystemExit(f"Illustration check failed: {error}") from None
    print(f"Checked {count} question illustrations.")
