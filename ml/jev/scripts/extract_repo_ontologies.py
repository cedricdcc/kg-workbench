"""Extract LinkML ontologies from kg-workbench sources into normalized JSON.

Sources scanned:
1. supabase/seed.sql (Nuclear_Decommissioning_Test_Ontology)
2. src/features/ontology/server/ohi/builtin-publications.ts (PROV-O, DCAT, SKOS, DCTERMS, SSN, SOSA, ORG, FOAF, Schema.org)
3. Any .yaml / .yml files placed in ml/jev/data/raw/

Uses PyYAML if installed; otherwise falls back to a pure-stdlib indentation-based
LinkML YAML parser so it runs cleanly on stock Windows Python 3.15.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_OUT_DIR = REPO_ROOT / "ml" / "jev" / "data" / "ontologies"
DEFAULT_RAW_DIR = REPO_ROOT / "ml" / "jev" / "data" / "raw"
SEED_SQL_PATH = REPO_ROOT / "supabase" / "seed.sql"
BUILTIN_OHI_PATH = (
    REPO_ROOT
    / "src"
    / "features"
    / "ontology"
    / "server"
    / "ohi"
    / "builtin-publications.ts"
)


def _strip_quotes(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and (
        (value.startswith('"') and value.endswith('"'))
        or (value.startswith("'") and value.endswith("'"))
    ):
        return value[1:-1]
    return value


def _parse_yaml_scalar(raw: str) -> Any:
    val = raw.strip()
    if val in ("true", "True"):
        return True
    if val in ("false", "False"):
        return False
    if val in ("null", "~", ""):
        return None
    if re.fullmatch(r"-?\d+", val):
        return int(val)
    if re.fullmatch(r"-?\d+\.\d+", val):
        return float(val)
    return _strip_quotes(val)


def parse_linkml_yaml_fallback(text: str) -> dict[str, Any]:
    """Minimal indentation-aware YAML subset parser for LinkML ontologies."""
    lines = text.splitlines()
    root: dict[str, Any] = {}
    # Stack entries: (indent_level, container_dict_or_list, parent_dict, parent_key)
    stack: list[tuple[int, Any, dict[str, Any] | None, str | None]] = [(-1, root, None, None)]

    def current_top() -> tuple[int, Any, dict[str, Any] | None, str | None]:
        return stack[-1]

    for idx, raw_line in enumerate(lines):
        if not raw_line.strip() or raw_line.lstrip().startswith("#"):
            continue
        indent = len(raw_line) - len(raw_line.lstrip(" "))
        stripped = raw_line.strip()

        while len(stack) > 1 and indent <= stack[-1][0]:
            stack.pop()

        _, container, _, _ = current_top()

        if stripped.startswith("- "):
            item_val = _parse_yaml_scalar(stripped[2:])
            if isinstance(container, list):
                container.append(item_val)
            elif isinstance(container, dict) and len(container) == 0 and stack[-1][2] is not None and stack[-1][3] is not None:
                # Convert empty placeholder dict into list
                new_list: list[Any] = [item_val]
                parent_dict = stack[-1][2]
                parent_key = stack[-1][3]
                parent_dict[parent_key] = new_list
                stack[-1] = (stack[-1][0], new_list, parent_dict, parent_key)
            continue

        if ":" not in stripped:
            continue

        key_part, val_part = stripped.split(":", 1)
        key = _strip_quotes(key_part)
        val_str = val_part.strip()

        if not isinstance(container, dict):
            continue

        if val_str == "" or val_str.startswith("#"):
            # Look ahead to see if next non-empty line is a list item at deeper indent
            child_container: Any = {}
            for next_line in lines[idx + 1 :]:
                if not next_line.strip() or next_line.lstrip().startswith("#"):
                    continue
                next_indent = len(next_line) - len(next_line.lstrip(" "))
                if next_indent > indent and next_line.strip().startswith("- "):
                    child_container = []
                break
            container[key] = child_container
            stack.append((indent, child_container, container, key))
        else:
            container[key] = _parse_yaml_scalar(val_str)

    return root


def parse_linkml_yaml(text: str) -> dict[str, Any]:
    """Parse LinkML YAML using PyYAML if available, otherwise stdlib fallback."""
    try:
        import yaml  # type: ignore

        loaded = yaml.safe_load(text)
        if isinstance(loaded, dict):
            return loaded
    except Exception:
        pass
    return parse_linkml_yaml_fallback(text)


def normalize_ontology(raw: dict[str, Any], source_id: str, origin: str) -> dict[str, Any]:
    """Normalize a parsed LinkML dict into a compact schema for perturbation & prompt generation."""
    subsets_raw = raw.get("subsets") or {}
    subsets: dict[str, dict[str, str]] = {}
    if isinstance(subsets_raw, dict):
        for s_name, s_val in subsets_raw.items():
            if isinstance(s_val, dict):
                annotations = s_val.get("annotations") or {}
                label = annotations.get("kg_name") if isinstance(annotations, dict) else None
                subsets[str(s_name)] = {
                    "name": str(label or s_name),
                    "description": str(s_val.get("description") or ""),
                }

    slots_raw = raw.get("slots") or {}
    slots: dict[str, dict[str, Any]] = {}
    if isinstance(slots_raw, dict):
        for slot_name, slot_val in slots_raw.items():
            if not isinstance(slot_val, dict):
                slot_val = {}
            slots[str(slot_name)] = {
                "name": str(slot_name),
                "domain": str(slot_val.get("domain")) if slot_val.get("domain") else None,
                "range": str(slot_val.get("range")) if slot_val.get("range") else None,
                "description": str(slot_val.get("description") or ""),
                "multivalued": bool(slot_val.get("multivalued", False)),
            }

    classes_raw = raw.get("classes") or {}
    classes: dict[str, dict[str, Any]] = {}
    if isinstance(classes_raw, dict):
        for cls_name, cls_val in classes_raw.items():
            if not isinstance(cls_val, dict):
                cls_val = {}
            in_subset = cls_val.get("in_subset") or []
            if isinstance(in_subset, str):
                in_subset = [in_subset]
            cls_slots = cls_val.get("slots") or []
            if isinstance(cls_slots, str):
                cls_slots = [cls_slots]
            attrs_raw = cls_val.get("attributes") or {}
            attributes: dict[str, dict[str, Any]] = {}
            if isinstance(attrs_raw, dict):
                for attr_name, attr_val in attrs_raw.items():
                    if not isinstance(attr_val, dict):
                        attr_val = {}
                    attributes[str(attr_name)] = {
                        "name": str(attr_name),
                        "range": str(attr_val.get("range") or "string"),
                        "required": bool(attr_val.get("required", False)),
                        "description": str(attr_val.get("description") or ""),
                    }
            classes[str(cls_name)] = {
                "name": str(cls_name),
                "description": str(cls_val.get("description") or ""),
                "is_a": str(cls_val.get("is_a")) if cls_val.get("is_a") else None,
                "in_subset": [str(x) for x in in_subset],
                "slots": [str(x) for x in cls_slots],
                "attributes": attributes,
            }

    return {
        "ontology_id": source_id,
        "name": str(raw.get("name") or source_id),
        "title": str(raw.get("title") or raw.get("name") or source_id),
        "description": str(raw.get("description") or ""),
        "origin": origin,
        "subsets": subsets,
        "classes": classes,
        "slots": slots,
    }


def extract_from_seed_sql(seed_path: Path = SEED_SQL_PATH) -> list[dict[str, Any]]:
    """Extract dollar-quoted LinkML YAML blocks from supabase/seed.sql."""
    if not seed_path.exists():
        return []
    text = seed_path.read_text(encoding="utf-8")
    matches = re.findall(r"\$\$(id:\s*https?://.*?)\$\$", text, flags=re.DOTALL)
    results: list[dict[str, Any]] = []
    for idx, yaml_block in enumerate(matches):
        parsed = parse_linkml_yaml(yaml_block)
        raw_name = str(parsed.get("name") or f"seed_ontology_{idx}")
        slug = re.sub(r"[^a-z0-9_]+", "_", raw_name.lower()).strip("_")
        results.append(normalize_ontology(parsed, slug, str(seed_path.relative_to(REPO_ROOT))))
    return results


def extract_from_builtin_publications(ohi_path: Path = BUILTIN_OHI_PATH) -> list[dict[str, Any]]:
    """Extract *_LINKML template literals from builtin-publications.ts."""
    if not ohi_path.exists():
        return []
    text = ohi_path.read_text(encoding="utf-8")
    pattern = re.compile(r"const\s+([A-Z0-9_]+)_LINKML\s*=\s*`(.*?)`", flags=re.DOTALL)
    results: list[dict[str, Any]] = []
    for const_name, yaml_block in pattern.findall(text):
        parsed = parse_linkml_yaml(yaml_block)
        slug = const_name.lower()
        results.append(normalize_ontology(parsed, slug, str(ohi_path.relative_to(REPO_ROOT))))
    return results


def extract_from_raw_dir(raw_dir: Path = DEFAULT_RAW_DIR) -> list[dict[str, Any]]:
    """Extract any custom .yaml/.yml LinkML ontologies dropped into ml/jev/data/raw/."""
    if not raw_dir.exists():
        return []
    results: list[dict[str, Any]] = []
    for path in sorted(list(raw_dir.glob("*.yaml")) + list(raw_dir.glob("*.yml"))):
        parsed = parse_linkml_yaml(path.read_text(encoding="utf-8"))
        if not parsed.get("classes") and not parsed.get("slots"):
            continue
        slug = re.sub(r"[^a-z0-9_]+", "_", path.stem.lower()).strip("_")
        results.append(normalize_ontology(parsed, slug, str(path.relative_to(REPO_ROOT))))
    return results


def extract_all_ontologies(
    out_dir: Path = DEFAULT_OUT_DIR,
    raw_dir: Path = DEFAULT_RAW_DIR,
) -> list[dict[str, Any]]:
    """Run all extractors, write normalized JSON files + manifest, and return ontologies."""
    out_dir.mkdir(parents=True, exist_ok=True)
    ontologies = [
        *extract_from_seed_sql(),
        *extract_from_builtin_publications(),
        *extract_from_raw_dir(raw_dir),
    ]

    manifest: list[dict[str, Any]] = []
    for onto in ontologies:
        out_path = out_dir / f"{onto['ontology_id']}.json"
        out_path.write_text(json.dumps(onto, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        attr_count = sum(len(c.get("attributes", {})) for c in onto["classes"].values())
        manifest.append(
            {
                "ontology_id": onto["ontology_id"],
                "name": onto["name"],
                "origin": onto["origin"],
                "classes": len(onto["classes"]),
                "slots": len(onto["slots"]),
                "attributes": attr_count,
                "subsets": len(onto["subsets"]),
                "file": out_path.name,
            }
        )

    (out_dir / "manifest.json").write_text(
        json.dumps({"count": len(manifest), "ontologies": manifest}, indent=2) + "\n",
        encoding="utf-8",
    )
    return ontologies


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract LinkML ontologies from kg-workbench.")
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--raw-dir", type=Path, default=DEFAULT_RAW_DIR)
    args = parser.parse_args()

    ontologies = extract_all_ontologies(args.out_dir, args.raw_dir)
    print(f"Extracted {len(ontologies)} ontologies to {args.out_dir}")
    for onto in ontologies:
        attr_count = sum(len(c.get("attributes", {})) for c in onto["classes"].values())
        print(
            f"  - {onto['ontology_id']}: {len(onto['classes'])} classes, "
            f"{len(onto['slots'])} slots, {attr_count} attributes"
        )


if __name__ == "__main__":
    main()
