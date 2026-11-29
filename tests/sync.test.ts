import assert from "node:assert/strict";
import test from "node:test";
import { emptyUserPreferences, isUserPreferences, mergeEntries } from "../packages/sync/index.ts";
import { dateKey, foodSnapshot, history } from "../packages/core/index.ts";
import type { Entry, Food, Nutrients } from "../packages/core/index.ts";

const food: Food = {
  id: "food",
  name: "Test food",
  aliases: [],
  category: "Fruit",
  preparation: "raw",
  source: "sr",
  sourceId: "food",
  version: "test",
  nutrients: Object.fromEntries([
    ["energy", 100], ["protein", 1], ["carbs", 20], ["fat", 0.5], ["saturated", 0],
    ["mono", 0], ["poly", 0], ["fiber", 2], ["sugars", 5], ["addedSugar", null],
    ["sodium", 1], ["potassium", 100], ["phosphorus", 10], ["calcium", 10],
    ["iron", 1], ["magnesium", 10], ["zinc", 1], ["vitaminA", 1], ["vitaminC", 1],
    ["vitaminD", null], ["vitaminB12", null],
  ]) as Nutrients,
  portions: [],
  scientificName: null,
  completeness: 1,
};

const entry = (id: string, grams: number, updatedAt: string, deletedAt?: string): Entry => ({
  id, foodId: food.id, grams, date: dateKey(), updatedAt, ...(deletedAt ? { deletedAt } : {}),
});

test("sync merges entries from multiple devices without dropping distinct logs", () => {
  const merged = mergeEntries([entry("phone", 80, "2026-11-27T10:00:00Z")], [
    entry("web", 120, "2026-11-27T10:01:00Z"),
  ]);
  assert.deepEqual(merged.map(row => row.id), ["phone", "web"]);
});

test("sync resolves edits by update time and propagates tombstone removals", () => {
  const local = entry("shared", 80, "2026-11-27T10:00:00Z");
  const cloud = entry("shared", 120, "2026-11-27T10:01:00Z", "2026-11-27T10:01:00Z");
  assert.deepEqual(mergeEntries([local], [cloud]), [cloud]);
});

test("sync preserves a newer in-memory edit over an older cloud version", () => {
  const local = entry("shared", 80, "2026-11-27T10:02:00Z");
  const cloud = entry("shared", 120, "2026-11-27T10:01:00Z");
  assert.deepEqual(mergeEntries([local], [cloud]), [local]);
});

test("nutrition history omits synced tombstones", () => {
  const rows = history([
    entry("active", 100, "2026-11-27T10:00:00Z"),
    entry("removed", 100, "2026-11-27T10:01:00Z", "2026-11-27T10:01:00Z"),
  ], new Map([[food.id, food]]), 1);
  assert.equal(rows[0].count, 1);
  assert.equal(rows[0].nutrients?.energy, 100);
});

test("nutrition history calculates synced foods absent from the local catalogue", () => {
  const syncedEntry = { ...entry("remote", 100, "2026-11-27T10:00:00Z"), foodSnapshot: foodSnapshot(food) };
  const rows = history([syncedEntry], new Map(), 1);
  assert.equal(rows[0].count, 1);
  assert.equal(rows[0].nutrients?.energy, 100);
});

test("cloud preferences reject malformed favorites and saved plans", () => {
  assert.equal(isUserPreferences(emptyUserPreferences), true);
  assert.equal(isUserPreferences({ favorites: [1], savedPlans: [] }), false);
  assert.equal(isUserPreferences({ favorites: [], savedPlans: [[{ name: "Lunch", items: [] }]] }), true);
  assert.equal(isUserPreferences({ favorites: [], savedPlans: [[{ items: [] }]] }), false);
});
