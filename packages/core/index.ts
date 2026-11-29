export const units = {
  energy: "kcal", protein: "g", carbs: "g", fat: "g", saturated: "g", mono: "g", poly: "g",
  fiber: "g", sugars: "g", addedSugar: "g", sodium: "mg", potassium: "mg", phosphorus: "mg",
  calcium: "mg", iron: "mg", magnesium: "mg", zinc: "mg", vitaminA: "µg", vitaminC: "mg",
  vitaminD: "µg", vitaminB12: "µg",
} as const;
export type Nutrient = keyof typeof units;
export const keys = Object.keys(units) as Nutrient[];
export type Nutrients = Record<Nutrient, number | null>;
export type Food = {
  id: string; name: string; aliases: string[]; category: string; preparation: string;
  source: string; sourceId: string; version: string; nutrients: Nutrients;
  portions: { label: string; grams: number }[]; scientificName: string | null; completeness: number;
};
export type FoodSnapshot = Pick<Food, "id" | "name" | "category" | "preparation" | "source" | "sourceId" | "version" | "nutrients">;
export type Item = { food: Food; grams: number };
export type Entry = {
  id: string; foodId: string; grams: number; date: string; updatedAt?: string; deletedAt?: string;
  foodSnapshot?: FoodSnapshot;
};
export const activity = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725 } as const;
export type Profile = {
  age: number; height: number; weight: number; equation: "female" | "male";
  activity: keyof typeof activity; diet: "any" | "plant";
  carePlan?: string; allergies: string; intolerances: string; dislikes: string; region: string; conditions: string[];
  updatedAt?: string;
};
export const emptyProfile: Profile = {
  age: 0, height: 0, weight: 0, equation: "female", activity: "sedentary", diet: "any",
  allergies: "", intolerances: "", dislikes: "", region: "", conditions: [],
};
export const normalize = (value: string) => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").trim();
export const matches = (food: Food, query: string) => {
  const haystack = normalize([food.name, food.category, ...food.aliases].join(" "));
  return normalize(query).split(/\s+/).every(token => haystack.includes(token));
};
export function foodSnapshot(food: Food): FoodSnapshot {
  const { id, name, category, preparation, source, sourceId, version, nutrients } = food;
  return { id, name, category, preparation, source, sourceId, version, nutrients };
}
export function isFoodSnapshot(value: unknown): value is FoodSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Record<string, unknown>;
  if (typeof snapshot.id !== "string" || typeof snapshot.name !== "string"
      || typeof snapshot.category !== "string" || typeof snapshot.preparation !== "string"
      || typeof snapshot.source !== "string" || typeof snapshot.sourceId !== "string"
      || typeof snapshot.version !== "string" || !snapshot.nutrients || typeof snapshot.nutrients !== "object") return false;
  const nutrients = snapshot.nutrients as Record<string, unknown>;
  return keys.every(key => nutrients[key] === null
    || (typeof nutrients[key] === "number" && Number.isFinite(nutrients[key])));
}
function foodFromSnapshot(snapshot: FoodSnapshot): Food {
  return { ...snapshot, aliases: [], portions: [], scientificName: null, completeness: 0 };
}
export function estimate(profile: Profile) {
  const { age, height, weight, equation } = profile;
  if (!Number.isInteger(age) || age < 19 || age > 78 || !(height >= 120 && height <= 230)
      || !(weight >= 35 && weight <= 300) || !Object.prototype.hasOwnProperty.call(activity, profile.activity)) return null;
  const resting = 10 * weight + 6.25 * height - 5 * age + (equation === "male" ? 5 : -161);
  const energy = Math.round(resting * activity[profile.activity]);
  if (energy < 1000 || energy > 5000) return null;
  const dri = {
    saturated: energy * .1 / 9,
    sodium: 2300,
    potassium: equation === "male" ? 3400 : 2600,
    calcium: age > 70 || (equation === "female" && age > 50) ? 1200 : 1000,
    iron: equation === "female" && age <= 50 ? 18 : 8,
    magnesium: equation === "male" ? (age <= 30 ? 400 : 420) : (age <= 30 ? 310 : 320),
    zinc: equation === "male" ? 11 : 8,
    vitaminA: equation === "male" ? 900 : 700,
    vitaminC: equation === "male" ? 90 : 75,
    vitaminD: age > 70 ? 20 : 15,
    vitaminB12: 2.4,
    phosphorus: 700,
  };
  return { bmi: weight / (height / 100) ** 2, resting, energy, protein: energy * .2 / 4,
    carbs: energy * .5 / 4, fat: energy * .3 / 9, fiber: energy * .014, dri };
}
export function portion(food: Food, grams: number) {
  if (!Number.isFinite(grams) || grams <= 0 || grams > 10000) throw new RangeError("Enter a portion greater than 0 and at most 10,000 g.");
  return Object.fromEntries(keys.map(key => [key, food.nutrients[key] == null ? null : food.nutrients[key] * grams / 100])) as Nutrients;
}
export function totals(items: Item[]) {
  const scaled = items.map(item => portion(item.food, item.grams));
  return Object.fromEntries(keys.map(key => [key, scaled.some(row => row[key] == null)
    ? null : scaled.reduce((sum, row) => sum + (row[key] ?? 0), 0)])) as Nutrients;
}
export function density(food: Food, key: Nutrient) {
  const energy = food.nutrients.energy;
  const amount = food.nutrients[key];
  return energy && amount != null ? 100 * amount / energy : null;
}
export function dateKey(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}
export function history(entries: Entry[], foods: Map<string, Food>, days: number, end = new Date()) {
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(end);
    date.setDate(date.getDate() - days + 1 + i);
    const key = dateKey(date);
    const items = entries.filter(entry => entry.date === key && !entry.deletedAt).flatMap(entry => {
      const food = foods.get(entry.foodId) ?? (entry.foodSnapshot ? foodFromSnapshot(entry.foodSnapshot) : undefined);
      return food ? [{ food, grams: entry.grams }] : [];
    });
    return { date: key, count: items.length, nutrients: items.length ? totals(items) : null };
  });
}

type Rule = {
  id: string; condition: string; requiredInput: string; constraint: string; explanation: string;
  source: string; version: string; priority: "safety" | "guidance"; limitation: string;
  review: "pending"; reviewer?: string;
};
const dash = "https://www.nhlbi.nih.gov/health/dash-eating-plan";
export const rules: Rule[] = [
  { id: "ckd-2024", condition: "Chronic kidney disease", requiredInput: "Stage, labs, dialysis and dietitian targets",
    constraint: "Disable automated plans", explanation: "Renal nutrition targets need individualized assessment.",
    source: "https://doi.org/10.1016/j.kint.2023.10.016", version: "2024", priority: "safety",
    limitation: "Potassium, phosphorus, sodium, protein and fluid targets can vary.", review: "pending" },
  { id: "dash-sodium", condition: "Hypertension", requiredInput: "Selected condition", constraint: "Daily sodium at most 2300 mg with known sodium",
    explanation: "Uses the standard DASH sodium ceiling.", source: dash, version: "NHLBI DASH", priority: "guidance",
    limitation: "Individual sodium goals may differ.", review: "pending" },
  { id: "dash-sat-fat", condition: "Cardiovascular health", requiredInput: "Selected condition", constraint: "Prefer less saturated fat",
    explanation: "Ranks options with less saturated fat higher.", source: dash, version: "NHLBI DASH", priority: "guidance",
    limitation: "This is a ranking preference.", review: "pending" },
  ...["Type 2 diabetes", "Prediabetes", "PCOS", "Weight management", "Nutritional deficiency"].map((condition, index): Rule => ({
    id: ["t2d", "prediabetes", "pcos", "weight", "deficiency"][index], condition, requiredInput: "Individual clinical goals",
    constraint: "Individual assessment required", explanation: "Use personal targets from a qualified nutrition professional for this condition.",
    source: ["https://doi.org/10.2337/dc26-S005", "https://doi.org/10.2337/dc26-S003",
      "https://doi.org/10.1210/clinem/dgad463", "https://www.niddk.nih.gov/health-information/weight-management",
      "https://ods.od.nih.gov/factsheets/list-all/"][index], version: ["ADA 2026", "ADA 2026", "2023", "NIDDK", "NIH ODS"][index],
    priority: "safety", limitation: "Automated condition-specific targets are unavailable.", review: "pending",
  })),
];

const slots = [["Breakfast", .25], ["Lunch", .32], ["Dinner", .33], ["Snack", .10]] as const;
type Candidate = Item & { score: number; energy: number; sodium: number };
export type Meal = { name: string; items: Item[]; nutrients: Nutrients; explanation: string };
export type Plan = { meals: Meal[][]; notices: string[]; appliedRules?: string[] };
export function plan(foods: Food[], profile: Profile, days: 1 | 7): Plan {
  const active = rules.filter(rule => profile.conditions.includes(rule.condition));
  const notices = active.map(rule => rule.explanation);
  const appliedRules = [
    ...active.map(rule => rule.id),
    ...(profile.diet === "plant" ? ["plant-diet"] : []),
  ];
  const indian = /^(indian|india)$/i.test(profile.region.trim());
  const target = estimate(profile);
  if (!target && !profile.carePlan?.trim()) return { meals: [], notices: [...notices, "Enter valid adult profile measurements to estimate an energy target."], appliedRules };
  if (profile.allergies.trim() || profile.intolerances.trim())
    return { meals: [], notices: [...notices, "Automated plans are paused because the catalogue lacks verified allergen and intolerance information."], appliedRules };
  if (profile.carePlan?.trim()) {
    // Preserve the care team's exact menu. Never substitute a food or extrapolate days.
    const lookup = new Map(foods.map(food => [food.id, food]));
    const menus: Meal[][] = [];
    try {
      const lines = profile.carePlan.trim().split(/\r?\n/);
      for (const line of lines) {
        const fields = line.trim().split(/\s+/);
        const day = Number(fields[0]), name = slots.find(([slot]) => slot.toLowerCase() === fields[1]?.toLowerCase())?.[0];
        const food = lookup.get("usda-" + fields[2]), grams = Number(fields[3]);
        if (fields.length !== 4 || !Number.isInteger(day) || day < 1 || day > 7 || !name || !food || !(grams > 0 && grams <= 1000)) throw Error();
        if (profile.dislikes.split(",").map(normalize).filter(Boolean).some(term => matches(food, term))) throw Error();
        if (profile.diet === "plant") throw Error("Plant-based composition cannot be verified for prescribed menus.");
        if (active.some(rule => rule.id === "ckd-2024") && (["energy","protein","sodium","potassium","phosphorus"] as const).some(key => food.nutrients[key] == null)) throw Error("A prescribed food lacks renal nutrient data.");
        const menu = menus[day - 1] ??= [];
        let meal = menu.find(entry => entry.name === name);
        if (!meal) { meal = {name, items: [], nutrients: totals([]), explanation: "Exact foods and portions entered from your care team's menu."}; menu.push(meal); }
        meal.items.push({food, grams});
        meal.nutrients = totals(meal.items);
      }
      for (let day = 0; day < days; day++) if (!menus[day] || menus[day].length !== slots.length) throw Error("Enter all four meals for each requested day.");
      return {meals: menus.slice(0, days), appliedRules: ["care-team-menu"], notices: ["Transcribed menu. Confirm the source IDs, cooked weights, added salt and fluid instructions with your clinician. Nutryza has not verified this prescription."]};
    } catch (error) {
      return {meals: [], appliedRules, notices: [(error instanceof Error && error.message) || "Check each day, meal, food ID and portion against your profile and catalogue."]};
    }
  }
  if (!target) return {meals: [], notices, appliedRules};
  if (active.some(rule => rule.priority === "safety")) return { meals: [], notices, appliedRules };
  const dashEnabled = active.some(rule => rule.id === "dash-sodium");
  const heart = active.some(rule => rule.id === "dash-sat-fat");
  const dislikes = profile.dislikes.split(",").map(normalize).filter(Boolean);
  const used = new Map<string, number>();
  const suitable = foods.filter(food => {
    const indianDish = indian && /\b(chapati|roti|naan|paratha|idli|dosa)\b/i.test(food.name);
    if ((!indianDish && food.source === "survey") || dislikes.some(term => normalize(food.name).includes(term))) return false;
    const category = food.category;
    const plant = /fruit|vegetable|legume|nut and seed|cereal grain/i.test(category);
    if (profile.diet === "plant" && (!plant || /butter|lard|cheese|milk|egg|meat|chicken|beef|fish|cream|bacon|gelatin|honey/i.test(food.name))) return false;
    if (!(indianDish || plant || /dairy|poultry|finfish/i.test(category))) return false;
    if (/raw/i.test(food.preparation) && !/fruit/i.test(category)) return false;
    return food.nutrients.energy != null && food.nutrients.energy >= 25
      && food.nutrients.protein != null && food.nutrients.carbs != null && food.nutrients.fat != null
      && (!dashEnabled || food.nutrients.sodium != null) && (!heart || food.nutrients.saturated != null)
      && !/flour|dry mix|babyfood|dehydrated|powder|fast food|mortality|infant/i.test(food.name);
  });
  const meals: Meal[][] = [];
  for (let day = 0; day < days; day++) {
    const today: Meal[] = [];
    for (const [name, fraction] of slots) {
      const goal = target.energy * fraction;
      const candidates: Candidate[] = [];
      for (const food of suitable) {
        const energy = food.nutrients.energy!;
        for (const grams of [30, 45, 60, 100, 150, 200]) {
          const kcal = energy * grams / 100;
          const sodium = (food.nutrients.sodium ?? 0) * grams / 100;
          if (kcal > goal * 1.15 || (dashEnabled && sodium > 2300 * fraction)) continue;
          const macroError = (key: "protein" | "carbs" | "fat", ratio: number, factor: number) =>
            Math.abs(food.nutrients[key]! * grams / 100 * factor - kcal * ratio) / kcal;
          const cuisineBonus = indian && /\b(chapati|roti|naan|paratha|idli|dosa|lentils|chickpeas|mung beans)\b/i.test(food.name) ? 0.8 : 0;
          const score = -cuisineBonus + macroError("protein", .2, 4) + macroError("carbs", .5, 4) + macroError("fat", .3, 9)
            - Math.min(1, (density(food, "fiber") ?? 0) / 2) * .25
            + (heart ? (density(food, "saturated") ?? 0) * .12 : 0)
            + (used.get(food.id) ?? 0) * .35
            - (profile.region && matches(food, profile.region) ? .2 : 0);
          candidates.push({ food, grams, score, energy: kcal, sodium });
        }
      }
      const shortlist = candidates.sort((a, b) => {
        const diff = (a.score + Math.abs(a.energy - goal * .5) / goal)
          - (b.score + Math.abs(b.energy - goal * .5) / goal);
        if (diff !== 0) return diff;
        const idCmp = a.food.id.localeCompare(b.food.id);
        return idCmp !== 0 ? idCmp : a.grams - b.grams;
      }).slice(0, 150);
      let best: Candidate[] = [];
      let bestScore = Infinity;
      for (const a of shortlist) for (const b of shortlist) {
        if (a.food.id === b.food.id || (dashEnabled && a.sodium + b.sodium > 2300 * fraction)) continue;
        const energyError = Math.abs(a.energy + b.energy - goal) / goal;
        if (energyError > .25) continue;
        const score = (a.score + b.score) / 2 + energyError * 3 + (a.food.category === b.food.category ? .35 : 0);
        if (score < bestScore) { bestScore = score; best = [a, b]; }
      }
      if (!best.length) return { meals: [], notices: [...notices, `No eligible ${name.toLowerCase()} combination met the current constraints.`], appliedRules };
      const items = best.map(({ food, grams }) => ({ food, grams }));
      for (const item of items) {
        used.set(item.food.id, (used.get(item.food.id) ?? 0) + 1);
      }
      const nutrients = totals(items);
      const ruleDetails = [
        dashEnabled ? `DASH sodium cap <= ${Math.round(2300 * fraction)} mg` : null,
        heart ? "lower saturated fat ranked higher" : null,
        profile.diet === "plant" ? "plant-based filter" : null,
      ].filter(Boolean).join("; ");
      const explanation = `Matched ${Math.round(nutrients.energy ?? 0)} kcal against ${Math.round(goal)} kcal target (P ${Math.round(nutrients.protein ?? 0)}g / C ${Math.round(nutrients.carbs ?? 0)}g / F ${Math.round(nutrients.fat ?? 0)}g), fibre and variety${ruleDetails ? ` (${ruleDetails})` : ""}.`;
      today.push({ name, items, nutrients, explanation });
    }
    meals.push(today);
  }
  return { meals, notices: [...notices, "Review preparation, portions and incomplete nutrient values before using a generated plan."], appliedRules };
}

