import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { emptyProfile, estimate, plan, totals } from "../packages/core/index.ts";
import type { Food, Profile } from "../packages/core/index.ts";

const foodsPath = path.resolve(import.meta.dirname, "../data/foods.json");
const realFoods = JSON.parse(fs.readFileSync(foodsPath, "utf8")) as Food[];

test("real USDA dataset loads >10,000 foods across official sources", () => {
  assert.ok(realFoods.length > 10000, `Expected >10,000 foods, got ${realFoods.length}`);
  const sources = new Set(realFoods.map(food => food.source));
  assert.ok(sources.has("sr"));
  assert.ok(sources.has("foundation"));
  assert.ok(sources.has("survey"));
});

test("meal optimizer produces deterministic, reproducible 7-day plan on real USDA data", () => {
  const profile: Profile = {
    ...emptyProfile,
    age: 32,
    height: 175,
    weight: 72,
    equation: "male",
    activity: "moderate",
  };
  const first = plan(realFoods, profile, 7);
  const second = plan(realFoods, profile, 7);
  assert.equal(first.meals.length, 7);
  assert.equal(first.meals[0].length, 4);
  assert.deepEqual(first, second);
  for (const day of first.meals) {
    for (const meal of day) {
      assert.equal(meal.items.length, 2);
      assert.ok((meal.nutrients.energy ?? 0) > 0);
      assert.ok(meal.explanation.includes("kcal"));
    }
  }
});

test("plant-based diet filter restricts real-data meals to plant foods", () => {
  const profile: Profile = {
    ...emptyProfile,
    age: 29,
    height: 165,
    weight: 60,
    equation: "female",
    activity: "light",
    diet: "plant",
  };
  const result = plan(realFoods, profile, 1);
  assert.equal(result.meals.length, 1);
  assert.ok(result.appliedRules?.includes("plant-diet"));
  for (const meal of result.meals[0]) {
    assert.ok(meal.explanation.includes("plant-based filter"));
    for (const item of meal.items) {
      assert.match(item.food.category, /fruit|vegetable|legume|nut and seed|cereal grain/i);
    }
  }
});

test("Hypertension DASH rule enforces daily sodium <= 2300 mg on real data", () => {
  const profile: Profile = {
    ...emptyProfile,
    age: 45,
    height: 170,
    weight: 78,
    equation: "male",
    activity: "sedentary",
    conditions: ["Hypertension"],
  };
  const result = plan(realFoods, profile, 1);
  assert.equal(result.meals.length, 1);
  assert.ok(result.appliedRules?.includes("dash-sodium"));
  const dayTotals = totals(result.meals[0].flatMap(meal => meal.items));
  assert.notEqual(dayTotals.sodium, null);
  assert.ok((dayTotals.sodium ?? Infinity) <= 2300, `Expected sodium <= 2300 mg, got ${dayTotals.sodium}`);
});

test("estimate returns evidence-based adult NASEM/NIH DRI reference targets", () => {
  const female = estimate({ ...emptyProfile, age: 30, height: 165, weight: 60, equation: "female", activity: "moderate" });
  const male = estimate({ ...emptyProfile, age: 35, height: 180, weight: 80, equation: "male", activity: "moderate" });
  assert.ok(female && male);
  assert.equal(female.dri.iron, 18);
  assert.equal(male.dri.iron, 8);
  assert.equal(female.dri.potassium, 2600);
  assert.equal(male.dri.potassium, 3400);
  assert.equal(female.dri.sodium, 2300);
  assert.equal(male.dri.vitaminB12, 2.4);
});
