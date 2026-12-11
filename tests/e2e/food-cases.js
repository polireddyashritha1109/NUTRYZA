import { readFileSync } from "node:fs";
import { normalize } from "../../packages/core/index.ts";

const foodFiles = {
  web: new URL("../../data/foods.json", import.meta.url),
  mobile: new URL("../../data/mobile-foods.json", import.meta.url),
};

export function foodCases(platform, visibleLimit, count = 300) {
  const file = foodFiles[platform];
  if (!file) throw new Error(`Unknown food catalogue: ${platform}`);

  const foods = JSON.parse(readFileSync(file, "utf8"));
  const searchable = foods.map(food => normalize([food.name, food.category, ...food.aliases].join(" ")));
  const selected = [];
  const names = new Set();

  for (let index = 0; index < foods.length && selected.length < count; index++) {
    const food = foods[index];
    if (!food.name || food.nutrients.energy == null || names.has(food.name)) continue;

    const tokens = normalize(food.name).split(/\s+/);
    let rank = 0;
    for (let previous = 0; previous <= index; previous++) {
      if (tokens.every(token => searchable[previous].includes(token)) && ++rank > visibleLimit) break;
    }

    if (rank <= visibleLimit) {
      names.add(food.name);
      selected.push(food);
    }
  }

  if (selected.length !== count) {
    throw new Error(`Expected ${count} visible ${platform} food cases, found ${selected.length}.`);
  }
  return selected;
}

export function formattedEnergy(food) {
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(food.nutrients.energy)} kcal`;
}

export function xpathLiteral(value) {
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"')) return `"${value}"`;
  return `concat('${value.split("'").join("', \"'\", '")}')`;
}
