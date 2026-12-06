"""식약처 참고 CSV를 검사하고 카탈로그 적재용 JSONL로 변환한다."""

import argparse
import csv
import json
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_INPUT = ROOT / "datasets" / "medication-reference" / "korea"


def read_rows(directory, filename, required_fields):
    with (directory / filename).open(encoding="utf-8-sig", newline="") as source:
        reader = csv.DictReader(source, strict=True)
        headers = reader.fieldnames or []
        missing = set(required_fields) - set(headers)
        if missing:
            raise ValueError(f"{filename}: 필수 열 누락 ({', '.join(sorted(missing))})")
        if len(headers) != len(set(headers)):
            raise ValueError(f"{filename}: 중복 열 이름")
        for row in reader:
            if None in row or any(value is None for value in row.values()):
                raise ValueError(f"{filename}:{reader.line_num}: 열 개수 불일치")
            yield reader.line_num, row


def read_index(directory, filename, key, fields):
    index = {}
    for line, row in read_rows(directory, filename, (key, *fields)):
        code = row[key].strip()
        if not code or code in index:
            raise ValueError(f"{filename}:{line}: {key} 누락 또는 중복 ({code!r})")
        index[code] = row
    return index


def load_catalog(directory):
    products = read_index(
        directory,
        "medications_basic.csv",
        "item_seq",
        ("name_kr", "manufacturer_kr", "permit_status", "prescription_class"),
    )
    ingredients = read_index(directory, "ingredients.csv", "material_code", ("name_kr",))
    compositions = defaultdict(list)
    filename = "medication_ingredients.csv"
    fields = (
        "item_seq",
        "material_code",
        "material_sequence",
        "total_amount_sequence",
        "quantity",
        "unit",
        "quantity_basis",
    )
    for line, row in read_rows(directory, filename, fields):
        item_code = row["item_seq"].strip()
        material_code = row["material_code"].strip()
        if item_code not in products or material_code not in ingredients:
            raise ValueError(
                f"{filename}:{line}: 품목 또는 성분 연결 없음 ({item_code!r}, {material_code!r})"
            )
        compositions[item_code].append({
            "materialCode": material_code,
            "name": ingredients[material_code]["name_kr"],
            "materialSequence": row["material_sequence"] or None,
            "totalAmountSequence": row["total_amount_sequence"] or None,
            "quantity": row["quantity"] or None,
            "unit": row["unit"] or None,
            "quantityBasis": row["quantity_basis"] or None,
        })
    return products, ingredients, compositions


def write_catalog(destination, products, compositions):
    for code, product in products.items():
        entry = {
            "countryCode": "KR",
            "itemCode": code,
            "productName": product["name_kr"],
            "manufacturer": product["manufacturer_kr"] or None,
            "permitStatus": product["permit_status"] or None,
            "prescriptionClass": product["prescription_class"] or None,
            "ingredients": compositions.get(code, []),
        }
        print(json.dumps(entry, ensure_ascii=False), file=destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("check", "export", "load"))
    parser.add_argument("--input", type=Path, default=DEFAULT_INPUT)
    args = parser.parse_args()

    try:
        products, ingredients, compositions = load_catalog(args.input)
    except (OSError, UnicodeError, csv.Error, ValueError) as error:
        print(f"카탈로그 입력 오류: {error}", file=sys.stderr)
        return 1

    if args.command == "check":
        rows = [row for rows in compositions.values() for row in rows]
        summary = {
            "products": len(products),
            "ingredients": len(ingredients),
            "compositionRows": len(rows),
            "productsWithoutComposition": len(products) - len(compositions),
            "compositionRowsWithoutQuantity": sum(row["quantity"] is None for row in rows),
            "compositionRowsWithoutUnit": sum(row["unit"] is None for row in rows),
            "productNamesOver191Characters": sum(
                len(product["name_kr"]) > 191 for product in products.values()
            ),
        }
        print(json.dumps(summary, indent=2))
        return 0

    if args.command == "export":
        write_catalog(sys.stdout, products, compositions)
        return 0

    source = args.input.resolve()
    source_location = source.relative_to(ROOT) if source.is_relative_to(ROOT) else source
    try:
        with tempfile.TemporaryDirectory(prefix="yakgwa-catalog-") as directory:
            output = Path(directory) / "korea-catalog.jsonl"
            with output.open("w", encoding="utf-8") as destination:
                write_catalog(destination, products, compositions)
            return subprocess.run(
                ["pnpm", "--filter", "@yakgwa/be", "db:import:catalog",
                 str(output), str(source_location)],
                cwd=ROOT,
                check=False,
            ).returncode
    except OSError as error:
        print(f"카탈로그 적재 실행 오류: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
