"""Question illustrations maintained separately from the extracted PDF text."""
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


def attach_illustrations(questions, folder=Path("site/images"), catalog=ILLUSTRATIONS):
    """Check all mappings before the builder replaces the existing bank."""
    seen = set()
    for question in questions:
        number = question["id"]
        if number not in catalog:
            continue
        if number in seen:
            raise ValueError(f"Duplicate illustrated question #{number}")
        filename, description = catalog[number]
        path = folder / filename
        if path.name != filename or not path.is_file() or not path.stat().st_size:
            raise ValueError(f"Question #{number} needs a readable image file")
        if not description.strip() or description.strip() == filename:
            raise ValueError(f"Question #{number} needs alternative text")
        question["image"] = f"images/{filename}"
        question["imageAlt"] = description.strip()
        seen.add(number)

    missing = sorted(set(catalog) - seen)
    if missing:
        raise ValueError(f"Missing illustrated questions {missing}")
