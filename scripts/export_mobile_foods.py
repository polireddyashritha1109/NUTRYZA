"""Export an offline planning catalogue with complete core macronutrients."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PLAN_CATEGORIES = ("fruit", "vegetable", "legume", "nut and seed", "cereal grain",
                   "dairy", "poultry", "finfish")
EXCLUDED_NAMES = ("flour", "dry mix", "babyfood", "dehydrated", "powder",
                  "fast food", "mortality", "infant")


def eligible(food):
    if food["id"] in {"usda-171844","usda-171845","usda-174075","usda-174076","usda-174077","usda-2707613","usda-2707715","usda-2708346","usda-2708347","usda-2709129"}:
        return True
    nutrients = food["nutrients"]
    category = food["category"].lower()
    name = food["name"].lower()
    return (
        food["source"] != "survey"
        and any(term in category for term in PLAN_CATEGORIES)
        and not any(term in name for term in EXCLUDED_NAMES)
        and nutrients["energy"] is not None
        and nutrients["energy"] >= 25
        and all(nutrients[key] is not None for key in ("protein", "carbs", "fat"))
    )


def main():
    source = ROOT / "data" / "foods.json"
    output = ROOT / "data" / "mobile-foods.json"
    with source.open(encoding="utf-8") as file:
        foods = json.load(file)
    selected = [food for food in foods if eligible(food)]
    output.write_text(json.dumps(selected, separators=(",", ":")), encoding="utf-8")
    print(f"Exported {len(selected):,} plan-eligible foods to {output}")


if __name__ == "__main__":
    main()
