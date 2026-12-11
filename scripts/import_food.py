"""Build a portable USDA catalogue from versioned source releases."""
import argparse
import csv
import hashlib
import io
import json
import re
import urllib.request
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://fdc.nal.usda.gov/fdc-datasets/"
RELEASES = {
    "sr": ("2018-04", "FoodData_Central_sr_legacy_food_csv_2018-04.zip"),
    "foundation": ("2026-10", "FoodData_Central_foundation_food_csv_2026-10-29.zip"),
    "survey": ("2021–2023", "FoodData_Central_survey_food_json_2024-10-31.zip"),
}
NUTRIENTS = {
    1008: ("energy", "kcal"), 2047: ("energy", "kcal"), 2048: ("energy", "kcal"),
    1003: ("protein", "g"), 1005: ("carbs", "g"), 1004: ("fat", "g"),
    1258: ("saturated", "g"), 1292: ("mono", "g"), 1293: ("poly", "g"),
    1079: ("fiber", "g"), 2000: ("sugars", "g"), 1235: ("addedSugar", "g"),
    1093: ("sodium", "mg"), 1092: ("potassium", "mg"), 1091: ("phosphorus", "mg"),
    1087: ("calcium", "mg"), 1089: ("iron", "mg"), 1090: ("magnesium", "mg"),
    1095: ("zinc", "mg"), 1106: ("vitaminA", "ug"), 1162: ("vitaminC", "mg"),
    1114: ("vitaminD", "ug"), 1178: ("vitaminB12", "ug"),
}
FIELDS = sorted({item[0] for item in NUTRIENTS.values()})
ENERGY_PRIORITY = {1008: 0, 2048: 1, 2047: 2}
ALIASES = {"chickpeas": ["chana", "garbanzo"], "mung beans": ["moong"],
           "lentils": ["dal"], "pigeon peas": ["toor", "arhar"], "yogurt": ["dahi"],
           "coriander": ["dhania"], "eggplant": ["brinjal", "baingan"]}

def rows(archive, filename):
    entry = next((name for name in archive.namelist() if name.split("/")[-1] == filename), None)
    if entry:
        with archive.open(entry) as file:
            yield from csv.DictReader(io.TextIOWrapper(file, encoding="utf-8-sig"))

def convert(items):
    values, priorities = dict.fromkeys(FIELDS), {}
    for nutrient_id, amount, unit, loq in items:
        if nutrient_id not in NUTRIENTS or amount in ("", None) or loq not in ("", None):
            continue
        field, expected = NUTRIENTS[nutrient_id]
        unit = unit.lower().replace("µ", "u").replace("μ", "u")
        mass = {"g": 1, "mg": .001, "ug": .000001}
        if unit in ("kj", "kilojoule", "kilojoules") and expected == "kcal":
            factor = .239006
        elif unit == expected:
            factor = 1
        elif unit in mass and expected in mass:
            factor = mass[unit] / mass[expected]
        else:
            continue
        value = float(amount) * factor
        if not 0 <= value <= (1000 if expected == "kcal" else 100 / mass[expected]):
            continue
        rank = ENERGY_PRIORITY.get(nutrient_id, 0)
        if field not in priorities or rank < priorities[field]:
            priorities[field] = rank
            values[field] = round(value, 8)
    return values

def food(source, version, record_id, name, category, nutrients, portions, scientific=None):
    quality = sum(v is not None for v in nutrients.values())
    normalized = " ".join(name.casefold().split())
    return dict(id=f"usda-{record_id}", name=" ".join(name.split()), source=source,
                version=version, sourceId=str(record_id), category=category,
                scientificName=scientific, aliases=[a for key, names in ALIASES.items() if key in normalized for a in names],
                preparation=next((p for p in ("raw", "cooked", "boiled", "roasted", "fried", "dried", "canned")
                                  if re.search(rf"\b{p}\b", normalized)), "unspecified"),
                nutrients=nutrients, portions=portions, completeness=quality / len(FIELDS),
                quality="core-complete" if all(nutrients[k] is not None for k in ("energy", "protein", "carbs", "fat")) else "partial")

def portion(label, grams):
    try:
        value = float(grams)
        return {"label": label, "grams": value} if 0 < value < 100000 else None
    except (ValueError, TypeError):
        return None

def read_csv(archive, source, version):
    categories = {r["id"]: r["description"] for r in rows(archive, "food_category.csv")}
    units = {int(r["id"]): r["unit_name"] for r in rows(archive, "nutrient.csv")}
    measures = {r["id"]: r["name"] for r in rows(archive, "measure_unit.csv")}
    scientific = {r["fdc_id"]: r.get("scientific_name") or None for r in rows(archive, "foundation_food.csv")}
    nutrient_rows, portions = defaultdict(list), defaultdict(list)
    for r in rows(archive, "food_nutrient.csv"):
        key = int(r["nutrient_id"])
        if key in NUTRIENTS:
            nutrient_rows[r["fdc_id"]].append((key, r["amount"], units[key], r.get("loq")))
    for r in rows(archive, "food_portion.csv"):
        label = r.get("portion_description") or " ".join(filter(None, [
            r["amount"], measures.get(r["measure_unit_id"]), r["modifier"]]))
        entry = portion(label, r["gram_weight"])
        if entry:
            portions[r["fdc_id"]].append(entry)
    for r in rows(archive, "food.csv"):
        if source == "foundation" and r["data_type"] != "foundation_food":
            continue
        key = r["fdc_id"]
        yield food(source, version, key, r["description"], categories.get(r["food_category_id"], "Other"),
                   convert(nutrient_rows[key]), portions[key], scientific.get(key))

def read_json(archive, source, version):
    with archive.open(next(name for name in archive.namelist() if name.endswith(".json"))) as file:
        records = json.load(file)["SurveyFoods"]
    for r in records:
        group = r.get("wweiaFoodCategory") or {}
        nutrients = convert((n["nutrient"]["id"], n.get("amount"), n["nutrient"]["unitName"], n.get("loq"))
                            for n in r["foodNutrients"])
        portions = [portion(p.get("portionDescription", "Source portion"), p.get("gramWeight"))
                    for p in r.get("foodPortions", [])]
        yield food(source, version, r["fdcId"], r["description"], group.get("wweiaFoodCategoryDescription", "Other"),
                   nutrients, [p for p in portions if p])

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    raw = ROOT / "data/raw"
    raw.mkdir(parents=True, exist_ok=True)
    foods, inventory = {}, []
    for source, (version, filename) in RELEASES.items():
        path = raw / f"{source}.zip"
        if not path.exists():
            if not args.download:
                parser.error(f"{path} missing. Run with --download.")
            temporary = path.with_suffix(".part")
            # BASE is the fixed HTTPS USDA data host.
            urllib.request.urlretrieve(BASE + filename, temporary)  # nosec B310
            temporary.replace(path)
        with zipfile.ZipFile(path) as archive:
            reader = read_json if filename.endswith("json_2024-10-31.zip") else read_csv
            records = list(reader(archive, source, version))
        if not records or any(r["id"] in foods for r in records) or len({r["id"] for r in records}) != len(records):
            raise ValueError(f"Empty or conflicting release: {source}")
        foods.update((r["id"], r) for r in records)
        inventory.append(dict(source=source, version=version, url=BASE+filename, records=len(records),
                              uniqueNames=len({r["name"].casefold() for r in records}),
                              sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                              populated={key: sum(r["nutrients"][key] is not None for r in records) for key in FIELDS}))
    counts = Counter((r["name"].casefold(), r["preparation"]) for r in foods.values())
    for record in foods.values():
        record["possibleDuplicate"] = counts[(record["name"].casefold(), record["preparation"])] > 1
    output = ROOT / "data"
    (output / "foods.json").write_text(json.dumps(list(foods.values()), separators=(",", ":")), encoding="utf-8")
    (output / "inventory.json").write_text(json.dumps(inventory, indent=2), encoding="utf-8")
    print(json.dumps({row["source"]: row["records"] for row in inventory}))

if __name__ == "__main__":
    main()

