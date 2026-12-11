import assert from "node:assert/strict";
import test from "node:test";
import {
  estimate,
  emptyProfile,
  portion,
  totals,
  plan,
  history,
  matches,
  dateKey,
  keys,
} from "../packages/core/index.ts";
import type { Entry, Food, Nutrients, Profile } from "../packages/core/index.ts";

const nutrients = (overrides: Partial<Nutrients> = {}) =>
  Object.fromEntries(keys.map(key => [key,
    Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] :
      (key === "energy" ? 100 : key === "protein" ? 10 :
      key === "carbs" ? 20 : key === "fat" ? 5 : key === "fiber" ? 4 :
        key === "sodium" ? 50 : key === "saturated" ? 1 : 0)])) as Nutrients;

const food = (id: string, name: string, category = "Legumes and Legume Products", overrides: Partial<Nutrients> = {}): Food => ({
  id,
  name,
  aliases: [],
  category,
  preparation: "cooked",
  source: "sr",
  sourceId: id,
  version: "test",
  nutrients: nutrients(overrides),
  portions: [{ label: "100 g", grams: 100 }],
  scientificName: null,
  completeness: 1,
});

test("estimates a reasonable adult energy target", () => {
  const result = estimate({ ...emptyProfile, age: 30, height: 175, weight: 70, equation: "male", activity: "moderate" });
  assert.ok(result);
  assert.equal(result.energy, 2556);
  assert.equal(result.protein, result.energy * .2 / 4);
});

test("rejects invalid adult profile measurements", () => {
  assert.equal(estimate({ ...emptyProfile, age: 12, height: 175, weight: 70 }), null);
  assert.equal(estimate({ ...emptyProfile, age: 30, height: 0, weight: 70 }), null);
});

test("portions and totals scale nutrients without treating unknown values as zero", () => {
  const beans = food("beans", "Beans");
  assert.equal(portion(beans, 50).protein, 5);
  const unknown = food("unknown", "Unknown", "Other", { sodium: null });
  assert.equal(totals([{ food: beans, grams: 50 }, { food: unknown, grams: 100 }]).sodium, null);
});

test("matches normalized aliases and tokens", () => {
  const beans = { ...food("beans", "Chickpeas"), aliases: ["chana", "garbanzo"] };
  assert.equal(matches(beans, "GARbanzo"), true);
  assert.equal(matches(beans, "rice"), false);
});

test("generates a deterministic seven-day plan when suitable foods exist", () => {
  const foods = [
    food("rice", "Brown rice", "Legumes and Legume Products", { energy: 350 }),
    food("beans", "Chickpeas", "Legumes and Legume Products", { energy: 350 }),
    food("veg", "Mixed vegetables", "Vegetables and Vegetable Products", { energy: 350 }),
    food("yogurt", "Plain yogurt", "Dairy and Egg Products", { energy: 350 }),
  ];
  const profile: Profile = { ...emptyProfile, age: 30, height: 175, weight: 70, equation: "male", activity: "moderate" };
  const result = plan(foods, profile, 7);
  assert.equal(result.meals.length, 7);
  assert.equal(result.meals[0].length, 4);
  for (const day of result.meals) {
    for (const meal of day) {
      assert.ok(meal.items.length >= 1);
      assert.ok(meal.nutrients.energy! > 0);
    }
  }
});

test("allergen and CKD constraints pause unsafe automated planning", () => {
  const foods = [food("beans", "Chickpeas")];
  const allergic: Profile = { ...emptyProfile, age: 30, height: 175, weight: 70, allergies: "peanuts" };
  assert.equal(plan(foods, allergic, 1).meals.length, 0);
  const renal: Profile = { ...emptyProfile, age: 30, height: 175, weight: 70, conditions: ["Chronic kidney disease"] };
  assert.equal(plan(foods, renal, 1).meals.length, 0);
});

test("history uses local date keys and retains entry counts", () => {
  const beans = food("beans", "Beans");
  const entries: Entry[] = [{ id: "1", foodId: "beans", grams: 100, date: dateKey(new Date(2026, 10, 27)) }];
  const rows = history(entries, new Map([[beans.id, beans]]), 2, new Date(2026, 10, 27));
  assert.equal(rows.length, 2);
  assert.equal(rows[1].count, 1);
  assert.equal(rows[1].nutrients?.protein, 10);
});
