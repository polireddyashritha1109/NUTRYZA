import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import * as Linking from "expo-linking";
import type { Session } from "@supabase/supabase-js";
import {
  activity,
  dateKey,
  emptyProfile,
  estimate,
  foodSnapshot,
  history,
  keys,
  matches,
  plan,
  portion,
  rules,
  totals,
  units,
} from "@nutryza/core";
import type { Entry, Food, Nutrient, Nutrients, Profile } from "@nutryza/core";
import { emptyUserPreferences, useNutryzaSync } from "@nutryza/sync";
import type { UserPreferences } from "@nutryza/sync";
import { authClient } from "./src/auth";
import catalogueRaw from "../../data/mobile-foods.json";

const foods = catalogueRaw as Food[];
const foodById = new Map(foods.map(food => [food.id, food]));
const labels: Record<Nutrient, string> = {
  energy: "Calories",
  protein: "Protein",
  carbs: "Carbohydrates",
  fat: "Total fat",
  saturated: "Saturated fat",
  mono: "Monounsaturated fat",
  poly: "Polyunsaturated fat",
  fiber: "Fibre",
  sugars: "Total sugars",
  addedSugar: "Added sugars",
  sodium: "Sodium",
  potassium: "Potassium",
  phosphorus: "Phosphorus",
  calcium: "Calcium",
  iron: "Iron",
  magnesium: "Magnesium",
  zinc: "Zinc",
  vitaminA: "Vitamin A",
  vitaminC: "Vitamin C",
  vitaminD: "Vitamin D",
  vitaminB12: "Vitamin B12",
};
const tabs = ["Today", "Foods", "Planner", "Profile", "Account"] as const;
type Tab = typeof tabs[number];
type AccountMode = "login" | "register" | "reset" | "update";
const format = (value: number | null | undefined) =>
  value == null ? "Unknown" : new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);

function Action({ title, onPress, secondary = false, disabled = false, testID }: { title: string; onPress: () => void; secondary?: boolean; disabled?: boolean; testID?: string }) {
  return (
    <Pressable testID={testID} accessibilityLabel={testID ?? title} disabled={disabled} onPress={onPress} style={[styles.button, secondary && styles.secondaryButton, disabled && styles.buttonDisabled]}>
      <Text style={[styles.buttonText, secondary && styles.secondaryButtonText]}>{title}</Text>
    </Pressable>
  );
}

function NutrientSummary({ values, selected }: { values: Nutrients; selected: Nutrient[] }) {
  return (
    <View style={styles.nutrientGrid}>
      {selected.map(key => (
        <View key={key} style={styles.nutrientCell}>
          <Text style={styles.muted}>{labels[key]}</Text>
          <Text testID={`nutrient-${key}`} accessibilityLabel={`nutrient-${key}`} style={styles.nutrientValue}>
            {format(values[key])} {values[key] == null ? "" : units[key]}
          </Text>
        </View>
      ))}
    </View>
  );
}

export default function App() {
  const [profile, setProfile] = useState<Profile>(emptyProfile);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [preferences, setPreferences] = useState<UserPreferences>(emptyUserPreferences);
  const [syncOwnerId, setSyncOwnerId] = useState<string | null>(null);
  const [ready, setReady] = useState(!authClient);
  const [authError, setAuthError] = useState("");
  const [tab, setTab] = useState<Tab>("Account");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Food | null>(null);
  const [grams, setGrams] = useState("100");
  const [plannerNotices, setPlannerNotices] = useState<string[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const [accountMode, setAccountMode] = useState<AccountMode>("login");
  const [accountEmail, setAccountEmail] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [accountPassword, setAccountPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [accountMessage, setAccountMessage] = useState("");
  const [accountBusy, setAccountBusy] = useState(false);

  useEffect(() => {
    const client = authClient;
    if (!client) {
      setReady(true);
      return;
    }
    const { data: { subscription } } = client.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      setReady(true);
      if (event === "PASSWORD_RECOVERY") setAccountMode("update");
      if (!nextSession) {
        setProfile(emptyProfile);
        setEntries([]);
        setPreferences(emptyUserPreferences);
        setSyncOwnerId(null);
        setTab("Account");
      }
    });
    client.auth.getSession().then(({ data, error }) => {
      if (error) {
        setAuthError(`Could not restore account session: ${error.message}`);
        setSession(null);
      }
      else setSession(data.session);
      setReady(true);
    }).catch(() => {
      setAuthError("Could not restore account session.");
      setReady(true);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    const client = authClient;
    if (!client) return;
    let active = true;
    const finishAuthLink = async (url: string) => {
      const parsed = Linking.parse(url);
      const codeValue = parsed.queryParams?.code;
      if (parsed.queryParams?.type === "recovery") setAccountMode("update");
      if (typeof codeValue !== "string") return;
      const { error } = await client.auth.exchangeCodeForSession(codeValue);
      if (!active) return;
      setAccountMessage(error?.message ?? "Email confirmed. Your account is ready.");
    };
    const subscription = Linking.addEventListener("url", ({ url }) => {
      void finishAuthLink(url).catch(() => setAccountMessage("Could not complete the account email link."));
    });
    Linking.getInitialURL()
      .then(url => { if (url) return finishAuthLink(url); })
      .catch(() => { if (active) setAccountMessage("Could not open the account email link."); });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (session?.user) setDisplayName(String(session.user.user_metadata.full_name ?? ""));
  }, [session?.user.id]);

  const target = estimate(profile);
  const meals = preferences.savedPlans;
  const userId = session?.user.id ?? null;
  const entriesForSync = useMemo(() => entries.map(entry => {
    const food = foodById.get(entry.foodId);
    return !entry.foodSnapshot && food
      ? { ...entry, updatedAt: entry.updatedAt ?? new Date().toISOString(), foodSnapshot: foodSnapshot(food) }
      : entry;
  }), [entries]);
  const sync = useNutryzaSync(
    authClient,
    userId,
    profile,
    entriesForSync,
    setProfile,
    setEntries,
    ready && Boolean(userId),
    setSyncOwnerId,
    preferences,
    setPreferences,
  );
  const todaysEntries = useMemo(
    () => entries.filter(entry => entry.date === dateKey() && !entry.deletedAt),
    [entries],
  );
  const today = history(todaysEntries, foodById, 1)[0];
  const results = useMemo(() => {
    const term = query.trim();
    return foods.filter(food => matches(food, term)).slice(0, 100);
  }, [query]);
  const validGrams = Number.isFinite(Number(grams)) && Number(grams) > 0 && Number(grams) <= 10000;

  function updateProfile<K extends keyof Profile>(key: K, value: Profile[K]) {
    setProfile(current => ({ ...current, [key]: value, updatedAt: new Date().toISOString() }));
    setPreferences(current => ({ ...current, savedPlans: [] }));
    setPlannerNotices([]);
  }

  function addFood(food: Food, amount: number) {
    setEntries(current => [
      ...current,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        foodId: food.id,
        grams: amount,
        date: dateKey(),
        updatedAt: new Date().toISOString(),
        foodSnapshot: foodSnapshot(food),
      },
    ]);
    setSelected(null);
    setTab("Today");
  }

  function generate(days: 1 | 7) {
    const result = plan(foods, profile, days);
    setPreferences(current => ({ ...current, savedPlans: result.meals }));
    setPlannerNotices(result.notices);
  }

  async function submitAccountAction() {
    if (!authClient) return;
    if (accountMode === "register" || accountMode === "update") {
      if (accountPassword.length < 8) {
        setAccountMessage("Use a password with at least 8 characters.");
        return;
      }
      if (accountPassword !== confirmPassword) {
        setAccountMessage("The passwords do not match.");
        return;
      }
    }
    setAccountBusy(true);
    setAccountMessage("");
    const redirectTo = Linking.createURL("auth/callback", { scheme: "nutryza" });
    try {
      const response = accountMode === "register"
        ? await authClient.auth.signUp({ email: accountEmail.trim(), password: accountPassword, options: { emailRedirectTo: redirectTo } })
        : accountMode === "reset"
          ? await authClient.auth.resetPasswordForEmail(accountEmail.trim(), { redirectTo })
          : accountMode === "update"
            ? await authClient.auth.updateUser({ password: accountPassword })
            : await authClient.auth.signInWithPassword({ email: accountEmail.trim(), password: accountPassword });
      if (response.error) setAccountMessage(response.error.message);
      else {
        setAccountMessage(accountMode === "register" ? "Check your email to confirm registration."
          : accountMode === "reset" ? "Check your email for a password reset link."
            : accountMode === "update" ? "Password updated." : "Signed in.");
        if (accountMode === "update") setAccountMode("login");
      }
    } catch {
      setAccountMessage("Unable to reach the account service. Check your connection and try again.");
    } finally {
      setAccountBusy(false);
      setAccountPassword("");
      setConfirmPassword("");
    }
  }

  async function updateAccountProfile() {
    if (!authClient || !session) return;
    setAccountBusy(true);
    setAccountMessage("");
    try {
      const { error } = await authClient.auth.updateUser({ data: { full_name: displayName.trim() } });
      setAccountMessage(error?.message ?? "Account profile updated.");
    } catch {
      setAccountMessage("Unable to update account profile.");
    } finally {
      setAccountBusy(false);
    }
  }

  async function requestEmailChange() {
    if (!authClient || !newEmail.trim()) {
      setAccountMessage("Enter the new email address first.");
      return;
    }
    setAccountBusy(true);
    setAccountMessage("");
    try {
      const { error } = await authClient.auth.updateUser({ email: newEmail.trim() });
      setAccountMessage(error?.message ?? "Check your email to confirm the address change.");
    } catch {
      setAccountMessage("Unable to request the email change.");
    } finally {
      setAccountBusy(false);
    }
  }

  async function signOut() {
    if (!authClient) return;
    setAccountBusy(true);
    setAccountMessage("");
    try {
      const { error } = await authClient.auth.signOut();
      setAccountMessage(error?.message ?? "Signed out. Your nutrition data remains in your Supabase account.");
    } catch {
      setAccountMessage("Unable to sign out. Try again.");
    } finally {
      setAccountBusy(false);
    }
  }

  if (!ready) {
    return (
      <SafeAreaView style={styles.loading}>
        {authError ? <Text style={styles.error}>{authError}</Text> : <ActivityIndicator color="#24634f" />}
      </SafeAreaView>
    );
  }

  if (!authClient) {
    return (
      <SafeAreaView style={styles.loading}>
        <Text style={styles.title}>Supabase required</Text>
        <Text style={styles.body}>Configure the Supabase project URL and publishable key before using Nutryza. Personal data is not stored on this device.</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.header}>
        <Text style={styles.brand}>✳ Nutryza</Text>
        <Text style={styles.kicker}>YOUR SUPABASE NUTRITION WORKSPACE</Text>
      </View>
      <View style={styles.nav}>
        {(session ? tabs : ["Account"] as const).map(item => (
          <Pressable key={item} testID={`tab-${item.toLowerCase()}`} accessibilityLabel={`tab-${item.toLowerCase()}`} onPress={() => setTab(item)} style={[styles.navItem, item === tab && styles.navActive]}>
            <Text style={[styles.navText, item === tab && styles.navActiveText]}>{item}</Text>
          </Pressable>
        ))}
      </View>
      {!session ? <View style={styles.card}>
        <Text style={styles.sectionTitle}>Sign in to Nutryza</Text>
        <Text style={styles.body}>A Supabase account is required. Profile, food log, favourites, and saved plans are stored in Supabase.</Text>
        {authError ? <Text accessibilityRole="alert" style={styles.error}>{authError}</Text> : null}
      </View> : null}
      {userId && (syncOwnerId !== userId || sync.status !== "live") ? (
        <View style={styles.card}>
          <ActivityIndicator color="#24634f" />
          <Text style={styles.body}>Loading your data from Supabase…</Text>
          {sync.error ? <Text accessibilityRole="alert" style={styles.error}>{sync.error}</Text> : null}
        </View>
      ) : <>
      {userId && sync.status === "error" ? <Text accessibilityRole="alert" style={styles.error}>{sync.error}</Text> : null}
      {tab === "Today" && (
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.title}>Today</Text>
          <View style={styles.hero}>
            <Text style={styles.heroEyebrow}>{new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</Text>
            <Text style={styles.heroTitle}>Make each meal count.</Text>
            <Text style={styles.heroBody}>Track food and see your nutrition totals. Your personal data is stored in your Supabase account.</Text>
            <Action title="Browse foods" onPress={() => setTab("Foods")} />
          </View>
          {target ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Daily estimate · {format(target.energy)} kcal</Text>
              <NutrientSummary values={today.nutrients ?? totals([])} selected={["energy", "protein", "carbs", "fat", "fiber"]} />
              <Text style={styles.caption}>Estimated maintenance needs; not a medical prescription.</Text>
            </View>
          ) : (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Set up your profile</Text>
              <Text style={styles.body}>Add adult measurements to calculate an estimated energy target.</Text>
              <Action title="Open profile" onPress={() => setTab("Profile")} />
            </View>
          )}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Food log · {todaysEntries.length} entries</Text>
            {todaysEntries.length === 0 ? <Text style={styles.body}>Nothing logged today.</Text> : todaysEntries.map(entry => (
              <View key={entry.id} style={styles.listRow}>
                <Text style={styles.foodName}>{foodById.get(entry.foodId)?.name ?? entry.foodSnapshot?.name ?? entry.foodId}</Text>
                <Text style={styles.muted}>{format(entry.grams)} g</Text>
                <Pressable accessibilityLabel={`Remove ${foodById.get(entry.foodId)?.name ?? entry.foodSnapshot?.name ?? "food"} from today's log`} onPress={() => setEntries(current => current.map(row => row.id === entry.id
                  ? { ...row, deletedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
                  : row))}><Text style={styles.inlineAction}>Remove</Text></Pressable>
              </View>
            ))}
          </View>
          <Text style={styles.caption}>Offline catalogue: {foods.length.toLocaleString()} foods with core nutrients.</Text>
        </ScrollView>
      )}
      {tab === "Foods" && (
        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <Text style={styles.title}>Food catalogue</Text>
          <TextInput
            accessibilityLabel="Search foods"
            style={styles.input}
            value={query}
            onChangeText={setQuery}
            placeholder="Search foods, categories or aliases"
            placeholderTextColor="#71847a"
          />
          <Text style={styles.caption}>{results.length === 100 ? "Showing first 100 matches" : `${results.length} foods`}</Text>
          {selected ? (
            <ScrollView contentContainerStyle={styles.content}>
              <View testID={`food-detail-${selected.id}`} accessibilityLabel={`food-detail-${selected.id}`} style={styles.card}>
                <Action title="Back to results" secondary testID="food-back" onPress={() => setSelected(null)} />
                <Text style={styles.sectionTitle}>{selected.name}</Text>
                <Text style={styles.body}>{selected.category} · {selected.preparation}</Text>
                <Text style={styles.caption}>USDA FoodData Central · {selected.source} {selected.version} · record {selected.sourceId}</Text>
                <TextInput
                  accessibilityLabel="Portion in grams"
                  testID="food-portion"
                  style={styles.input}
                  keyboardType="decimal-pad"
                  value={grams}
                  onChangeText={setGrams}
                  placeholder="Portion in grams"
                />
                {validGrams
                  ? <NutrientSummary values={portion(selected, Number(grams))} selected={["energy", "protein", "carbs", "fat", "fiber", "sodium"]} />
                  : <Text style={styles.error}>Enter a portion greater than 0 and at most 10,000 g.</Text>}
                <Action
                  title="Log this portion"
                  testID="food-log"
                  onPress={() => {
                    const amount = Number(grams);
                    if (Number.isFinite(amount) && amount > 0 && amount <= 10000) addFood(selected, amount);
                  }}
                />
              </View>
            </ScrollView>
          ) : (
            <FlatList
              style={styles.flex}
              data={results}
              keyExtractor={item => item.id}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <Pressable testID={`food-result-${item.id}`} accessibilityLabel={`food-result-${item.id}`} style={styles.foodRow} onPress={() => { setSelected(item); setGrams("100"); }}>
                  <View style={styles.flex}>
                    <Text style={styles.foodName}>{item.name}</Text>
                    <Text style={styles.muted}>{item.category} · {item.source}</Text>
                  </View>
                  <Text style={styles.rowEnergy}>{format(item.nutrients.energy)} kcal</Text>
                </Pressable>
              )}
              ListEmptyComponent={<Text style={styles.body}>No matches. Try another search.</Text>}
            />
          )}
        </KeyboardAvoidingView>
      )}
      {tab === "Planner" && (
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.title}>Meal planner</Text>
          <View style={styles.card}>
            <Text style={styles.body}>Build a reproducible plan from the on-device USDA catalogue. No AI or network connection is required.</Text>
            <View style={styles.buttonRow}>
              <Action title="Generate day" testID="planner-generate-day" onPress={() => generate(1)} />
              <Action title="Generate week" secondary testID="planner-generate-week" onPress={() => generate(7)} />
            </View>
            {plannerNotices.map((notice, index) => <Text key={`${index}-${notice}`} style={styles.notice}>{notice}</Text>)}
          </View>
          {meals.map((day, index) => (
            <View key={`day-${index}`} style={styles.card}>
              {meals.length > 1 ? <Text style={styles.sectionTitle}>Day {index + 1} · {format(totals(day.flatMap(meal => meal.items)).energy)} kcal</Text> : null}
              {day.map(meal => (
                <View key={meal.name} style={styles.meal}>
                  <Text style={styles.sectionTitle}>{meal.name} · {format(meal.nutrients.energy)} kcal</Text>
                  <Text style={styles.caption}>{meal.explanation}</Text>
                  {meal.items.map(item => (
                    <View key={item.food.id} style={styles.listRow}>
                      <Text style={styles.foodName}>{item.food.name} · {format(item.grams)} g</Text>
                      <Pressable onPress={() => addFood(item.food, item.grams)}><Text style={styles.inlineAction}>Log</Text></Pressable>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          ))}
        </ScrollView>
      )}
      {tab === "Profile" && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>Profile</Text>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Adult energy estimate</Text>
            {([
              ["age", "Age (19–78 years)"],
              ["height", "Height (cm)"],
              ["weight", "Weight (kg)"],
            ] as const).map(([key, label]) => (
              <View key={key} style={styles.field}>
                <Text style={styles.label}>{label}</Text>
                <TextInput
                  accessibilityLabel={label}
                  style={styles.input}
                  keyboardType="decimal-pad"
                  value={profile[key] ? String(profile[key]) : ""}
                  onChangeText={value => updateProfile(key, Number(value) || 0)}
                  placeholder={label}
                />
              </View>
            ))}
            <Text style={styles.label}>Equation coefficient</Text>
            <View style={styles.buttonRow}>
              {(["female", "male"] as const).map(value => (
                <Action key={value} title={value === "female" ? "Female" : "Male"} secondary={profile.equation !== value} onPress={() => updateProfile("equation", value)} />
              ))}
            </View>
            <Text style={styles.label}>Activity level</Text>
            <View style={styles.wrapRow}>
              {Object.keys(activity).map(value => (
                <Action key={value} title={value} secondary={profile.activity !== value} onPress={() => updateProfile("activity", value as Profile["activity"])} />
              ))}
            </View>
            {target ? (
              <Text style={styles.body}>Estimated maintenance {format(target.energy)} kcal/day · BMI {format(target.bmi)}</Text>
            ) : <Text style={styles.caption}>Enter valid measurements to calculate your estimate.</Text>}
            <Text style={styles.caption}>Mifflin–St Jeor estimate; not a clinical assessment.</Text>
          </View>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Planning preferences</Text>
            <View style={styles.buttonRow}>
              <Action title="Any diet" secondary={profile.diet !== "any"} onPress={() => updateProfile("diet", "any")} />
              <Action title="Plant-based" secondary={profile.diet !== "plant"} onPress={() => updateProfile("diet", "plant")} />
            </View>
            {([
              ["allergies", "Allergies (comma-separated)"],
              ["intolerances", "Intolerances (comma-separated)"],
              ["dislikes", "Disliked foods (comma-separated)"],
              ["region", "Preferred regional food"],
            ] as const).map(([key, label]) => (
              <View key={key} style={styles.field}>
                <Text style={styles.label}>{label}</Text>
                <TextInput
                  accessibilityLabel={label}
                  style={styles.input}
                  value={profile[key]}
                  onChangeText={value => updateProfile(key, value)}
                  placeholder={label}
                />
              </View>
            ))}
            <Text style={styles.label}>Care-team menu (optional)</Text>
            <Text>Copy prescribed portions, one food per line: day number, Breakfast/Lunch/Dinner/Snack, USDA ID, grams. Enter Indian in regional preferences for Indian suggestions.</Text>
            <TextInput accessibilityLabel="Care-team menu" multiline style={styles.input} value={profile.carePlan ?? ""} onChangeText={value => updateProfile("carePlan", value)} />
            <Text style={styles.label}>Health conditions</Text>
            {rules.map(rule => {
              const checked = profile.conditions.includes(rule.condition);
              return (
                <Pressable
                  key={rule.id}
                  style={styles.checkRow}
                  onPress={() => updateProfile("conditions", checked
                    ? profile.conditions.filter(value => value !== rule.condition)
                    : [...profile.conditions, rule.condition])}
                >
                  <Text style={styles.checkMark}>{checked ? "☑" : "☐"}</Text>
                  <Text style={styles.body}>{rule.condition}</Text>
                </Pressable>
              );
            })}
            <Text style={styles.caption}>Allergy and intolerance information is not verified for each catalogue record; automated plans pause when either is entered.</Text>
          </View>
        </ScrollView>
      )}
      {tab === "Account" && (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.title}>Account</Text>
          {!authClient ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Cloud account unavailable</Text>
              <Text style={styles.body}>Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY in apps/mobile/.env, then restart Expo. Never put a Supabase secret key in the app.</Text>
              <Text style={styles.caption}>Personal data is only available after a successful Supabase connection and account sign-in.</Text>
            </View>
          ) : session ? (
            <>
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Signed in</Text>
                <Text style={styles.body}>{session.user.email}</Text>
                <Text style={styles.caption}>Data source: {sync.status === "live" ? "Supabase" : sync.status === "syncing" || sync.status === "connecting" ? "Connecting to Supabase" : "Unavailable"}</Text>
                {sync.error ? <Text accessibilityRole="alert" style={styles.error}>{sync.error}</Text> : null}
                <Text style={styles.caption}>Your profile, food log, favourites, and saved plans are stored in Supabase.</Text>
                <View style={styles.field}>
                  <Text style={styles.label}>Display name</Text>
                  <TextInput accessibilityLabel="Display name" style={styles.input} value={displayName} onChangeText={setDisplayName} />
                </View>
                <Action title="Save account profile" disabled={accountBusy} onPress={() => void updateAccountProfile()} />
                <View style={styles.field}>
                  <Text style={styles.label}>Change email</Text>
                  <TextInput accessibilityLabel="New email address" style={styles.input} value={newEmail} onChangeText={setNewEmail} autoCapitalize="none" keyboardType="email-address" />
                </View>
                <Action title="Request email change" secondary disabled={accountBusy} onPress={() => void requestEmailChange()} />
                <Action title="Change password" secondary disabled={accountBusy} onPress={() => { setAccountMode("update"); setAccountMessage(""); }} />
                <Action title="Sign out" secondary disabled={accountBusy} onPress={() => void signOut()} />
              </View>
              {accountMode === "update" && (
                <View style={styles.card}>
                  <Text style={styles.sectionTitle}>Set a new password</Text>
                  <TextInput accessibilityLabel="New password" style={styles.input} secureTextEntry value={accountPassword} onChangeText={setAccountPassword} placeholder="At least 8 characters" />
                  <TextInput accessibilityLabel="Confirm new password" style={styles.input} secureTextEntry value={confirmPassword} onChangeText={setConfirmPassword} placeholder="Confirm password" />
                  <Action title="Save password" disabled={accountBusy} onPress={() => void submitAccountAction()} />
                  <Action title="Cancel" secondary disabled={accountBusy} onPress={() => { setAccountMode("login"); setAccountPassword(""); setConfirmPassword(""); }} />
                </View>
              )}
            </>
          ) : (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>{accountMode === "register" ? "Create your account" : accountMode === "reset" ? "Reset password" : "Sign in"}</Text>
              <Text style={styles.body}>Sign in to access Nutryza. Personal data is stored in Supabase and is not saved locally.</Text>
              <View style={styles.field}>
                <Text style={styles.label}>Email</Text>
                <TextInput accessibilityLabel="Email" style={styles.input} autoCapitalize="none" autoComplete="email" keyboardType="email-address" value={accountEmail} onChangeText={setAccountEmail} />
              </View>
              {accountMode !== "reset" && (
                <View style={styles.field}>
                  <Text style={styles.label}>{accountMode === "update" ? "New password" : "Password"}</Text>
                  <TextInput accessibilityLabel="Password" style={styles.input} secureTextEntry autoComplete={accountMode === "login" ? "password" : "new-password"} value={accountPassword} onChangeText={setAccountPassword} />
                </View>
              )}
              {(accountMode === "register" || accountMode === "update") && (
                <View style={styles.field}>
                  <Text style={styles.label}>Confirm password</Text>
                  <TextInput accessibilityLabel="Confirm password" style={styles.input} secureTextEntry value={confirmPassword} onChangeText={setConfirmPassword} />
                </View>
              )}
              <Action
                title={accountMode === "register" ? "Create account" : accountMode === "reset" ? "Send reset link" : "Sign in"}
                disabled={accountBusy}
                onPress={() => void submitAccountAction()}
              />
              <View style={styles.buttonRow}>
                {accountMode !== "login" && <Action title="Sign in" secondary disabled={accountBusy} onPress={() => { setAccountMode("login"); setAccountMessage(""); }} />}
                {accountMode !== "register" && <Action title="Create account" secondary disabled={accountBusy} onPress={() => { setAccountMode("register"); setAccountMessage(""); }} />}
                {accountMode !== "reset" && <Action title="Forgot password" secondary disabled={accountBusy} onPress={() => { setAccountMode("reset"); setAccountMessage(""); }} />}
              </View>
            </View>
          )}
          {accountMessage ? <Text accessibilityRole="alert" style={styles.notice}>{accountMessage}</Text> : null}
        </ScrollView>
      )}
      </>}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#f4f6ee" },
  flex: { flex: 1 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#f4f6ee", padding: 24 },
  header: { paddingHorizontal: 20, paddingTop: 10, paddingBottom: 8 },
  brand: { color: "#163c32", fontSize: 24, fontWeight: "800" },
  kicker: { color: "#567166", fontSize: 10, fontWeight: "700", letterSpacing: 1.5, marginTop: 5 },
  nav: { flexDirection: "row", paddingHorizontal: 12, paddingVertical: 8, gap: 5, borderBottomWidth: 1, borderColor: "#dce6d8" },
  navItem: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 9 },
  navActive: { backgroundColor: "#dcebc7" },
  navText: { color: "#466055", fontWeight: "600", fontSize: 13 },
  navActiveText: { color: "#173c32" },
  content: { padding: 16, paddingBottom: 36 },
  title: { color: "#173c32", fontSize: 28, fontWeight: "800", marginHorizontal: 16, marginTop: 16, marginBottom: 10 },
  hero: { backgroundColor: "#dcebc7", borderRadius: 16, padding: 20, marginBottom: 12 },
  heroEyebrow: { color: "#456659", fontWeight: "600" },
  heroTitle: { color: "#173c32", fontSize: 24, fontWeight: "800", marginTop: 10 },
  heroBody: { color: "#405c4f", marginTop: 5, marginBottom: 16, lineHeight: 21 },
  card: { backgroundColor: "#fff", borderColor: "#e0e8db", borderWidth: 1, borderRadius: 14, padding: 16, marginBottom: 12 },
  sectionTitle: { color: "#183830", fontSize: 17, fontWeight: "700", marginBottom: 8 },
  body: { color: "#39564a", lineHeight: 21, marginVertical: 4 },
  muted: { color: "#61766b", fontSize: 12 },
  caption: { color: "#65796f", fontSize: 12, lineHeight: 18, marginTop: 8 },
  nutrientGrid: { flexDirection: "row", flexWrap: "wrap", marginTop: 6 },
  nutrientCell: { width: "50%", paddingVertical: 8, paddingRight: 6 },
  nutrientValue: { color: "#203f34", fontSize: 17, fontWeight: "700", marginTop: 2 },
  button: { backgroundColor: "#23634e", borderRadius: 9, paddingHorizontal: 14, paddingVertical: 11, alignItems: "center", justifyContent: "center", marginTop: 8, marginRight: 7 },
  secondaryButton: { backgroundColor: "#edf3ea" },
  buttonText: { color: "#fff", fontWeight: "700", fontSize: 13 },
  secondaryButtonText: { color: "#234c3d" },
  buttonDisabled: { opacity: 0.55 },
  buttonRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", marginBottom: 5 },
  wrapRow: { flexDirection: "row", flexWrap: "wrap", marginBottom: 8 },
  input: { borderWidth: 1, borderColor: "#b8cbbb", borderRadius: 8, paddingHorizontal: 11, paddingVertical: 10, color: "#173c32", backgroundColor: "#fbfcf9", fontSize: 15 },
  foodRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderColor: "#e0e9dc", gap: 12 },
  foodName: { flex: 1, color: "#214c3d", fontWeight: "600" },
  rowEnergy: { color: "#456659", fontSize: 12 },
  listRow: { flexDirection: "row", alignItems: "center", gap: 12, borderBottomWidth: 1, borderColor: "#edf1e9", paddingVertical: 10 },
  inlineAction: { color: "#1e6552", fontWeight: "700", padding: 5 },
  meal: { backgroundColor: "#f7faf3", borderRadius: 10, padding: 12, marginTop: 10 },
  notice: { color: "#456659", marginTop: 9, lineHeight: 19 },
  field: { marginVertical: 8 },
  label: { color: "#294d40", fontWeight: "600", marginBottom: 5, marginTop: 7 },
  checkRow: { flexDirection: "row", alignItems: "center", paddingVertical: 7 },
  checkMark: { color: "#23634e", fontSize: 18, marginRight: 10 },
  error: { color: "#9b2828", paddingHorizontal: 16, paddingVertical: 8 },
});
