import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { activity, dateKey, emptyProfile, estimate, foodSnapshot, history, keys, matches, plan, portion, rules, totals, units } from "@nutryza/core";
import type { Entry, Food, Nutrient, Nutrients, Profile } from "@nutryza/core";
import raw from "../../../data/foods.json";
import inventory from "../../../data/inventory.json";
import { Account } from "./account";
import { client, useAccountSession } from "./cloud";
import { emptyUserPreferences, estimateWithApi, useNutryzaSync } from "@nutryza/sync";
import type { UserPreferences } from "@nutryza/sync";
import "./style.css";

const foods: Food[] = raw as Food[];
const catalogueInventory = inventory as { source: string; version: string; records: number; url: string }[];
const byId = new Map(foods.map(food => [food.id, food]));
const categories = [...new Set(foods.map(food => food.category))].sort();
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const fmt = (value: number | null | undefined) => value == null ? "Unknown" : number.format(value);
const labels = { energy: "Calories", protein: "Protein", carbs: "Carbohydrates", fat: "Total fat", saturated: "Saturated fat",
  mono: "Monounsaturated fat", poly: "Polyunsaturated fat", fiber: "Fibre", sugars: "Total sugars", addedSugar: "Added sugars",
  sodium: "Sodium", potassium: "Potassium", phosphorus: "Phosphorus", calcium: "Calcium", iron: "Iron", magnesium: "Magnesium",
  zinc: "Zinc", vitaminA: "Vitamin A", vitaminC: "Vitamin C", vitaminD: "Vitamin D", vitaminB12: "Vitamin B12" };
const sections = ["Overview", "Food catalogue", "Meal planner", "Food log", "Reports", "Profile", "Settings", "Data & rules"];
type Section = typeof sections[number];

function NutrientTable({ values, targets }: { values: Nutrients; targets?: Partial<Record<Nutrient, number>> }) {
  return <dl className="nutrients">{keys.map(key => {
    const ref = targets?.[key];
    return <div key={key}><dt>{labels[key]}</dt><dd>{fmt(values[key])} {values[key] != null && units[key]}{ref != null ? ` (ref: ${fmt(ref)} ${units[key]})` : ""}</dd></div>;
  })}</dl>;
}
function App() {
  const [section, navigate] = useState<Section>("Overview");
  const [profile, setProfile] = useState(emptyProfile);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [preferences, setPreferences] = useState<UserPreferences>(emptyUserPreferences);
  const [cloudOwnerId, setCloudOwnerId] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Food>();
  const [grams, setGrams] = useState(100);
  const [period, setPeriod] = useState(7);
  const [logDate, setLogDate] = useState(dateKey());
  const entriesForSync = useMemo(() => entries.map(entry => {
    const food = byId.get(entry.foodId);
    return !entry.foodSnapshot && food
      ? { ...entry, updatedAt: entry.updatedAt ?? new Date().toISOString(), foodSnapshot: foodSnapshot(food) }
      : entry;
  }), [entries]);
  const accountSession = useAccountSession();
  const syncStatus = useNutryzaSync(client, accountSession.userId, profile, entriesForSync,
    setProfile, setEntries, accountSession.ready && Boolean(accountSession.userId),
    setCloudOwnerId, preferences, setPreferences);
  const favorites = preferences.favorites;
  const saved = preferences.savedPlans;
  const [target, setTarget] = useState(() => estimate(profile));
  useEffect(() => {
    let cancelled = false;
    estimateWithApi(profile, import.meta.env.VITE_API_URL).then(result => {
      if (!cancelled) setTarget(result);
    });
    return () => { cancelled = true; };
  }, [profile]);
  const today = history(entries, byId, 1)[0];
  const recent = useMemo(() => history(entries, byId, period), [entries, period]);
  const results = useMemo(() => foods.filter(food => (!category || food.category === category)
    && (!onlyFavorites || favorites.includes(food.id)) && matches(food, query)), [category, onlyFavorites, favorites, query]);
  const validGrams = Number.isFinite(grams) && grams > 0 && grams <= 10000;
  const update = <K extends keyof Profile>(key: K, value: Profile[K]) => {
    setProfile(old => ({ ...old, [key]: value, updatedAt: new Date().toISOString() }));
    if (saved.length) setPreferences(old => ({ ...old, savedPlans: [] }));
    setNotices([]);
  };
  function log(food: Food, amount: number) {
    const now = new Date().toISOString();
    setEntries(old => [...old, { id: crypto.randomUUID(), foodId: food.id, grams: amount, date: logDate, updatedAt: now, foodSnapshot: foodSnapshot(food) }]);
    navigate("Food log");
  }
  function exportCsv() {
    const rows = [["Date", "Entries", ...keys.map(key => `${labels[key]} (${units[key]})`)],
      ...recent.map(row => [row.date, row.count, ...keys.map(key => row.nutrients?.[key] ?? "")])];
    const href = URL.createObjectURL(new Blob([rows.map(row => row.join(",")).join("\r\n")], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = href;
    link.download = "nutryza-nutrition.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  if (!client) return <div className="shell"><main id="main"><header><p>YOUR NUTRITION WORKSPACE</p><h1>Supabase required</h1></header>
    <p role="alert">Configure the Supabase project URL and publishable key before using Nutryza. Personal data is not stored on this device.</p></main></div>;
  if (!accountSession.ready) return <div className="shell"><main id="main"><p role="status">Connecting to Supabase…</p></main></div>;
  if (accountSession.error) return <div className="shell"><main id="main"><header><p>YOUR NUTRITION WORKSPACE</p><h1>Account session unavailable</h1></header>
    <p role="alert">{accountSession.error}</p><Account /></main></div>;
  if (!accountSession.userId) return <main id="main" className="auth-page"><div className="auth-panel">
    <div className="auth-brand"><span aria-hidden="true">✳</span> Nutryza</div>
    <Account standalone /></div></main>;
  if (syncStatus.status === "error") return <div className="shell"><main id="main"><header><p>YOUR NUTRITION WORKSPACE</p><h1>Supabase connection error</h1></header>
    <p role="alert">{syncStatus.error}</p><p>Personal data is unavailable until Supabase sync succeeds.</p><Account /></main></div>;
  if (cloudOwnerId !== accountSession.userId || syncStatus.status !== "live") {
    return <div className="shell"><main id="main"><p role="status">Loading your data from Supabase…</p></main></div>;
  }
  return <div className="shell">
    <aside><div className="brand"><span aria-hidden="true">✳</span> Nutryza</div>
      <nav aria-label="Main navigation">{sections.map(item =>
        <button key={item} aria-current={section === item ? "page" : undefined} onClick={() => navigate(item)}>{item}</button>)}</nav>
    </aside>
    <main id="main"><header><p>YOUR NUTRITION WORKSPACE</p><h1>{section}</h1></header>
    <p role="status">Account data source: Supabase</p>
    {section === "Overview" && <>
      <div className="hero"><div><p>{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</p>
        <h2>Make each meal count.</h2><p>See what you’ve logged today and plan your next meal.</p>
        <button onClick={() => navigate(target ? "Meal planner" : "Profile")}>{target ? "Open meal planner" : "Set up your profile"}</button></div><span aria-hidden="true">✳</span></div>
      <div className="cards">{(["energy", "protein", "carbs", "fat", "fiber"] as const).map(key => {
        const amount = today.nutrients?.[key];
        return <article key={key}><h2>{labels[key]}</h2><strong>{today.count ? fmt(amount) : "—"}</strong> <small>{units[key]}</small>
          {target && <><p>Daily estimate {fmt(target[key])} {units[key]}</p>
            {amount != null && <progress aria-label={labels[key]} value={Math.min(amount, target[key])} max={target[key]} />}</>}</article>;
      })}</div>
      <article><h2>Today's food log</h2><p>{today.count ? `${today.count} entries` : "Nothing logged today."}</p>
        <button onClick={() => navigate("Food catalogue")}>Browse foods</button></article>
    </>}
    {section === "Profile" && <article><h2>Energy estimates and planning preferences</h2>
      <div className="form-grid">
        {([["age", "Age (19–78 years)"], ["height", "Height (cm)"], ["weight", "Weight (kg)"]] as const).map(([key, label]) =>
          <label key={key}>{label}<input type="number" value={profile[key] || ""} onChange={e => update(key, Number(e.target.value))} /></label>)}
        <label>Equation coefficient<select value={profile.equation} onChange={e => update("equation", e.target.value as Profile["equation"])}><option value="female">Female equation</option><option value="male">Male equation</option></select></label>
        <label>Activity level<select value={profile.activity} onChange={e => update("activity", e.target.value as Profile["activity"])}>{Object.keys(activity).map(level => <option key={level}>{level}</option>)}</select></label>
        <label>Diet<select value={profile.diet} onChange={e => update("diet", e.target.value as Profile["diet"])}><option value="any">Any</option><option value="plant">Plant-based preference</option></select></label>
        {([["allergies", "Food allergies"], ["intolerances", "Food intolerances"], ["dislikes", "Disliked foods (comma-separated)"], ["region", "Preferred regional food or name"]] as const).map(([key, label]) =>
          <label key={key}>{label}<input value={profile[key]} onChange={e => update(key, e.target.value)} /></label>)}
      </div>
      <label>Care-team menu (optional)
        <small>Copy your clinician’s exact portions. One line per food: day number, Breakfast/Lunch/Dinner/Snack, USDA record ID, grams. Example format: 1 Breakfast 2708346 80. Include every prescribed day. For Indian suggestions enter Indian in the regional preference field.</small>
        <textarea rows={5} value={profile.carePlan ?? ""} onChange={e => update("carePlan", e.target.value)} /></label>
      <fieldset><legend>Health conditions</legend>{rules.map(rule => <label className="check" key={rule.id}><input type="checkbox" checked={profile.conditions.includes(rule.condition)}
        onChange={e => update("conditions", e.target.checked ? [...profile.conditions, rule.condition] : profile.conditions.filter(value => value !== rule.condition))} />{rule.condition}</label>)}</fieldset>
      <p>{target ? `Estimated maintenance ${fmt(target.energy)} kcal/day · Estimated resting expenditure ${fmt(target.resting)} kcal/day · BMI ${fmt(target.bmi)}` : "Enter valid measurements for estimated adult energy needs."}</p>
      <small>Edits are saved to Supabase. Changing your profile clears your saved plan.</small>
    </article>}
    {section === "Food catalogue" && <>
      <article><div className="toolbar"><label>Search foods<input type="search" value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} placeholder="Try chana or brown rice" /></label>
        <label>Category<select value={category} onChange={e => { setCategory(e.target.value); setPage(0); }}><option value="">All categories</option>{categories.map(value => <option key={value}>{value}</option>)}</select></label>
        <label className="check"><input type="checkbox" checked={onlyFavorites} onChange={e => { setOnlyFavorites(e.target.checked); setPage(0); }} />Favourites only</label></div>
        <p role="status">{number.format(results.length)} foods</p>
        <ul className="food-list">{results.slice(page * 20, page * 20 + 20).map(food =>
          <li key={food.id}><button className="food-link" onClick={() => { setSelected(food); setGrams(100); }}>{food.name}<small>{food.category} · {food.source}</small></button>
            <button className="secondary" aria-label={`${favorites.includes(food.id) ? "Remove favourite" : "Favourite"} ${food.name}`}
              onClick={() => { setPreferences(old => ({ ...old, favorites: old.favorites.includes(food.id) ? old.favorites.filter(id => id !== food.id) : [...old.favorites, food.id] })); if (onlyFavorites) setPage(0); }}>{favorites.includes(food.id) ? "★" : "☆"}</button></li>)}</ul>
        {!results.length && <p>Try another food name or category.</p>}
        <div className="toolbar"><button disabled={!page} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page + 1}</span>
          <button disabled={(page + 1) * 20 >= results.length} onClick={() => setPage(page + 1)}>Next</button></div>
      </article>
      {selected && <article aria-label="Food details"><button className="secondary" onClick={() => setSelected(undefined)}>Close details</button><h2>{selected.name}</h2>
        <p>{selected.preparation} · {selected.category} · {selected.scientificName ?? ""}</p>
        <p>USDA FoodData Central · {selected.source} {selected.version} · <a href={`https://fdc.nal.usda.gov/food-details/${selected.sourceId}/nutrients`}>Record {selected.sourceId}</a></p>
        {selected.aliases.length > 0 && <p>Also called {selected.aliases.join(", ")}</p>}
        <div className="toolbar"><label>Portion (g)<input type="number" min="0.1" max="10000" value={grams || ""} onChange={e => setGrams(Number(e.target.value))} /></label>
          <label>Source portions<select value="" onChange={e => setGrams(Number(e.target.value))}><option value="">Choose a source portion</option>{selected.portions.map((p, i) => <option key={i} value={p.grams}>{p.label} · {p.grams} g</option>)}</select></label>
          <button disabled={!validGrams} onClick={() => log(selected, grams)}>Log this portion</button></div>
        {validGrams && <NutrientTable values={portion(selected, grams)} />}
      </article>}
    </>}
    {section === "Meal planner" && <article><h2>Generate a meal plan</h2>
      <div className="toolbar">{([1, 7] as const).map(days => <button key={days} onClick={() => { const result = plan(foods, profile, days); setPreferences(old => ({ ...old, savedPlans: result.meals })); setNotices(result.notices); const apiUrl = import.meta.env.VITE_API_URL?.trim().replace(/\/+$/, ""); if (apiUrl) fetch(`${apiUrl}/api/plan`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ days, energy: target?.energy ?? null }) }).catch(() => {}); }}>{days === 1 ? "Generate day" : "Generate week"}</button>)}</div>
      <div role="status">{notices.map(notice => <p key={notice}>{notice}</p>)}</div>
      {saved.map((day, index) => {
        const dayTotals = totals(day.flatMap(meal => meal.items));
        return <details open={index === 0} key={index}><summary>Day {index + 1} · {fmt(dayTotals.energy)} kcal · P {fmt(dayTotals.protein)} g · C {fmt(dayTotals.carbs)} g · F {fmt(dayTotals.fat)} g · Fibre {fmt(dayTotals.fiber)} g · Sodium {fmt(dayTotals.sodium)} mg</summary>
          {day.map(meal => <div className="meal" key={meal.name}><h3>{meal.name} · {fmt(meal.nutrients.energy)} kcal</h3><p>{meal.explanation}</p>
            <ul>{meal.items.map(item => <li key={item.food.id}>{item.food.name} · {item.grams} g <button className="secondary" onClick={() => log(item.food, item.grams)}>Log portion</button></li>)}</ul>
            <details><summary>Nutrients</summary><NutrientTable values={meal.nutrients} /></details></div>)}
        </details>;
      })}</article>}
    {section === "Food log" && <article><div className="toolbar"><label>Log date<input type="date" value={logDate} onChange={e => e.target.value && setLogDate(e.target.value)} /></label>
      <button onClick={() => navigate("Food catalogue")}>Add food</button></div>
      {entries.filter(entry => entry.date === logDate && !entry.deletedAt).map(entry => <div className="log-row" key={entry.id}>
        <span>{byId.get(entry.foodId)?.name ?? entry.foodId}</span>
        <label>Grams<input type="number" min="0.1" max="10000" key={entry.grams} defaultValue={entry.grams} onBlur={e => {
          const value = Number(e.target.value);
          if (value > 0 && value <= 10000) setEntries(old => old.map(row => row.id === entry.id ? { ...row, grams: value, updatedAt: new Date().toISOString() } : row));
          else e.target.value = String(entry.grams);
        }} /></label><button className="secondary" onClick={() => setEntries(old => old.map(row => row.id === entry.id
          ? { ...row, deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() } : row))}>Remove</button></div>)}
        {!entries.some(entry => entry.date === logDate && !entry.deletedAt) && <p>No foods logged for this date.</p>}
      {(() => {
        const day = history(entries, byId, 1, new Date(`${logDate}T12:00:00`))[0];
        const driTargets = target ? { energy: target.energy, protein: target.protein, carbs: target.carbs, fat: target.fat, fiber: target.fiber, ...target.dri } : undefined;
        return day.nutrients && <NutrientTable values={day.nutrients} targets={driTargets} />;
      })()}
    </article>}
    {section === "Reports" && <article><div className="toolbar"><label>Period<select value={period} onChange={e => setPeriod(Number(e.target.value))}><option value={1}>Daily</option><option value={7}>Weekly</option><option value={30}>Last 30 days</option></select></label><button onClick={exportCsv}>Export CSV</button></div>
      <table><thead><tr><th>Date</th><th>Foods</th><th>Calories (kcal)</th><th>Fibre (g)</th></tr></thead><tbody>
        {recent.map(row => <tr key={row.date}><td>{row.date}</td><td>{row.count}</td><td>{fmt(row.nutrients?.energy)}</td><td>{fmt(row.nutrients?.fiber)}</td></tr>)}</tbody></table></article>}
    {section === "Settings" && <Account />}
    {section === "Data & rules" && <article><h2>Catalogue provenance</h2>
      {catalogueInventory.map(row => <p key={row.source}>{row.source} · {row.version} · {number.format(row.records)} records · <a href={row.url}>Source archive</a></p>)}
      <h2>Recommendation rule register</h2>{rules.map(rule => <details key={rule.id}><summary>{rule.condition}</summary><p>{rule.constraint}. {rule.explanation} {rule.limitation}</p><p>Expert review pending · <a href={rule.source}>{rule.version}</a></p></details>)}</article>}
    </main>
  </div>;
}
createRoot(document.getElementById("root")!).render(<App />);

