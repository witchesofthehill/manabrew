#!/usr/bin/env python3
import argparse
import json
import re
import sys
import subprocess
import unicodedata
from pathlib import Path

SETS = {
    "SPM": "Marvel's Spider-Man.txt",
    "MSH": "Marvel Super Heroes.txt",
    "MSC": "Marvel Super Heroes Commander.txt",
    "MAR": "Marvel Universe.txt",
}
ENTRY = re.compile(r"^\S+\s+(?:[CURML]\s+)?(.+?)\s+@")
SPECIAL = re.compile(r"AlternateMode|DoubleFaced|Transform|Meld|Adventure|TokenScript|Tokens?\$|Prototype")
AI_REVIEW = re.compile(r"AILogic|AICheck|ChooseCard|ChooseType|ChooseColor|Vote|Random\$")
JAVA_REVIEW = re.compile(r"TODO|NotImplemented|NeedsToBeImplemented|Unsupported", re.IGNORECASE)


def slug(name):
    name = name.replace("Æ", "AE").replace("æ", "ae").replace("Ø", "O").replace("ø", "o")
    name = re.sub(r"['’]", "", name)
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "_", ascii_name.lower()).strip("_")


def entries(path):
    sections = {}
    section = None
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1]
            sections.setdefault(section, [])
            continue
        if section and line and not line.startswith("#"):
            sections[section].append(line)
    return sections


def card_names(lines):
    names = []
    for line in lines:
        match = ENTRY.match(line)
        if not match:
            continue
        name = match.group(1).split(" ${", 1)[0].strip()
        names.append(name)
    return names


def load_mtgjson(directory, code):
    path = directory / f"{code}.json"
    if not path.is_file():
        return {"status": "not_provided"}
    payload = json.loads(path.read_text(encoding="utf-8"))
    data = payload.get("data", payload)
    cards = data.get("cards", [])
    return {
        "status": "checked",
        "name": data.get("name"),
        "code": data.get("code"),
        "card_printings": len(cards),
        "names": sorted({card.get("name", "") for card in cards if card.get("name")}),
    }


def main():
    parser = argparse.ArgumentParser(description="Static Marvel pool inventory; does not prove runtime playability.")
    parser.add_argument("--mtgjson-dir", type=Path, help="Directory containing temporary SPM.json/MSH.json/MSC.json/MAR.json")
    args = parser.parse_args()
    root = Path(__file__).resolve().parent.parent
    res = root / "forge" / "forge-gui" / "res"
    scripts = {path.stem: path for path in (res / "cardsfolder").rglob("*.txt")}
    script_names = {}
    for path in scripts.values():
        with path.open(encoding="utf-8-sig", errors="replace") as handle:
            for line in handle:
                if line.startswith("Name:"):
                    script_names[slug(line.removeprefix("Name:").strip())] = path
                    break

    def script_for(name):
        key = slug(name)
        return script_names.get(key) or scripts.get(key)

    report = {
        "manabrew_commit": subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip(),
        "forge_commit": subprocess.check_output(["git", "-C", str(root / "forge"), "rev-parse", "HEAD"], text=True).strip(),
        "scope": "static inventory only; script presence is not runtime verification",
        "sets": {},
    }
    for code, filename in SETS.items():
        path = res / "editions" / filename
        if not path.is_file():
            report["sets"][code] = {"edition_file": filename, "status": "missing_edition"}
            continue
        sections = entries(path)
        base_names = card_names(sections.get("cards", []))
        unique_names = sorted(set(base_names))
        missing = sorted(name for name in unique_names if script_for(name) is None)
        special = []
        ai_review = []
        java_review = []
        for name in unique_names:
            script = script_for(name)
            if not script:
                continue
            text = script.read_text(encoding="utf-8-sig", errors="replace")
            if SPECIAL.search(text):
                special.append(name)
            if AI_REVIEW.search(text):
                ai_review.append(name)
            if JAVA_REVIEW.search(text):
                java_review.append(name)
        item = {
            "edition_file": filename,
            "status": "edition_present",
            "base_sheet_entries": len(base_names),
            "base_unique_card_names": len(unique_names),
            "base_names_with_candidate_scripts": len(unique_names) - len(missing),
            "suspected_missing_scripts": missing,
            "special_handling_candidates": special,
            "ai_behavior_review_candidates": ai_review,
            "java_implementation_review_candidates": java_review,
            "additional_printing_sheets": {
                section: len(card_names(lines))
                for section, lines in sections.items()
                if section not in {"metadata", "cards", "tokens", "other"} and card_names(lines)
            },
            "token_entries": len(sections.get("tokens", [])),
            "runtime_verification": "not_run",
        }
        if args.mtgjson_dir:
            external = load_mtgjson(args.mtgjson_dir, code)
            if external["status"] == "checked":
                external_names = external.pop("names")
                external["not_in_base_cards_sheet"] = sorted(set(external_names) - set(unique_names))
                external["suspected_missing_scripts"] = sorted(name for name in external_names if script_for(name) is None)
            item["mtgjson"] = external
        report["sets"][code] = item
    json.dump(report, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")
    print("card-pool: static report only; no gameplay claim made", file=sys.stderr)


if __name__ == "__main__":
    main()
