import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { activity, emptyProfile, estimate, isFoodSnapshot } from "@nutryza/core";
import type { Entry, FoodSnapshot, Meal, Profile } from "@nutryza/core";

type CloudProfileRow = { user_id: string; profile: unknown; updated_at: string };
type CloudEntryRow = {
  id: string;
  user_id: string;
  food_id: string;
  grams: number;
  entry_date: string;
  food_snapshot: unknown | null;
  deleted_at: string | null;
  updated_at: string;
};
type CloudPreferencesRow = { user_id: string; preferences: unknown; updated_at: string };
export type UserPreferences = { favorites: string[]; savedPlans: Meal[][] };
export const emptyUserPreferences: UserPreferences = { favorites: [], savedPlans: [] };
type RemoteState = { profile: Profile | null; entries: Entry[]; preferences: UserPreferences | null };
export type SyncStatus = "idle" | "connecting" | "syncing" | "live" | "error";
export type SyncState = { status: SyncStatus; error: string | null };

function describeError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function isProfile(value: unknown): value is Profile {
  if (!value || typeof value !== "object") return false;
  const profile = value as Record<string, unknown>;
  return typeof profile.age === "number"
    && typeof profile.height === "number"
    && typeof profile.weight === "number"
    && (profile.equation === "female" || profile.equation === "male")
    && typeof profile.activity === "string"
    && Object.prototype.hasOwnProperty.call(activity, profile.activity)
    && (profile.diet === "any" || profile.diet === "plant")
    && typeof profile.allergies === "string"
    && typeof profile.intolerances === "string"
    && typeof profile.dislikes === "string"
    && typeof profile.region === "string"
    && Array.isArray(profile.conditions)
    && profile.conditions.every(condition => typeof condition === "string");
}

function fromProfileRow(row: CloudProfileRow): Profile {
  if (!isProfile(row.profile)) throw new Error("Cloud profile has an invalid format.");
  return { ...row.profile, updatedAt: row.updated_at };
}

function fromEntryRow(row: CloudEntryRow): Entry {
  if (typeof row.id !== "string" || typeof row.food_id !== "string"
      || !Number.isFinite(Number(row.grams)) || Number(row.grams) <= 0
      || typeof row.entry_date !== "string" || typeof row.updated_at !== "string"
      || (row.deleted_at !== null && typeof row.deleted_at !== "string")
      || (row.food_snapshot !== null && !isFoodSnapshot(row.food_snapshot))) {
    throw new Error("Cloud food entry has an invalid format.");
  }
  const snapshot = row.food_snapshot as FoodSnapshot | null;
  if (snapshot && snapshot.id !== row.food_id) throw new Error("Cloud food snapshot does not match its entry.");
  return {
    id: row.id,
    foodId: row.food_id,
    grams: Number(row.grams),
    date: row.entry_date.slice(0, 10),
    updatedAt: row.updated_at,
    ...(snapshot ? { foodSnapshot: snapshot } : {}),
    ...(row.deleted_at ? { deletedAt: row.deleted_at } : {}),
  };
}

export function isUserPreferences(value: unknown): value is UserPreferences {
  if (!value || typeof value !== "object") return false;
  const preferences = value as Record<string, unknown>;
  return Array.isArray(preferences.favorites)
    && preferences.favorites.every(id => typeof id === "string")
    && Array.isArray(preferences.savedPlans)
    && preferences.savedPlans.every(day => Array.isArray(day)
      && day.every(meal => meal !== null && typeof meal === "object"
        && typeof (meal as Record<string, unknown>).name === "string"
        && Array.isArray((meal as Record<string, unknown>).items)));
}

function fromPreferencesRow(row: CloudPreferencesRow): UserPreferences {
  if (!isUserPreferences(row.preferences)) throw new Error("Cloud preferences have an invalid format.");
  return row.preferences;
}

function time(entry: Entry) {
  return entry.updatedAt ? Date.parse(entry.updatedAt) || 0 : 0;
}

export function mergeEntries(local: Entry[], remote: Entry[]) {
  const byId = new Map<string, Entry>();
  for (const entry of local) byId.set(entry.id, entry);
  for (const entry of remote) {
    const existing = byId.get(entry.id);
    if (!existing || time(entry) >= time(existing)) byId.set(entry.id, entry);
  }
  return [...byId.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

async function loadRemote(client: SupabaseClient, userId: string): Promise<RemoteState> {
  const profilePromise = client.from("nutryza_profiles")
    .select("user_id, profile, updated_at").eq("user_id", userId).maybeSingle();
  const preferencesPromise = client.from("nutryza_user_preferences")
    .select("user_id, preferences, updated_at").eq("user_id", userId).maybeSingle();
  const rows: CloudEntryRow[] = [];
  for (let offset = 0; ; offset += 500) {
    const result = await client.from("nutryza_food_entries")
      .select("id, user_id, food_id, grams, entry_date, food_snapshot, deleted_at, updated_at")
      .eq("user_id", userId).order("id").range(offset, offset + 499);
    if (result.error) throw result.error;
    const batch = (result.data ?? []) as CloudEntryRow[];
    rows.push(...batch);
    if (batch.length < 500) break;
  }
  const profileResult = await profilePromise;
  if (profileResult.error) throw profileResult.error;
  const row = profileResult.data as CloudProfileRow | null;
  const preferencesResult = await preferencesPromise;
  if (preferencesResult.error) throw preferencesResult.error;
  const preferencesRow = preferencesResult.data as CloudPreferencesRow | null;
  return {
    profile: row ? fromProfileRow(row) : null,
    entries: rows.map(fromEntryRow),
    preferences: preferencesRow ? fromPreferencesRow(preferencesRow) : null,
  };
}

async function saveProfile(client: SupabaseClient, userId: string, profile: Profile) {
  const { error } = await client.from("nutryza_profiles").upsert({
    user_id: userId,
    profile,
    updated_at: profile.updatedAt ?? new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) throw error;
}

async function savePreferences(client: SupabaseClient, userId: string, preferences: UserPreferences) {
  const { error } = await client.from("nutryza_user_preferences").upsert({
    user_id: userId,
    preferences,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  if (error) throw error;
}

async function saveEntries(client: SupabaseClient, userId: string, entries: Entry[]) {
  for (let offset = 0; offset < entries.length; offset += 500) {
    const batch = entries.slice(offset, offset + 500).map(entry => ({
      id: entry.id,
      user_id: userId,
      food_id: entry.foodId,
      grams: entry.grams,
      entry_date: entry.date,
      food_snapshot: entry.foodSnapshot ?? null,
      deleted_at: entry.deletedAt ?? null,
      updated_at: entry.updatedAt ?? new Date().toISOString(),
    }));
    const { error } = await client.from("nutryza_food_entries").upsert(batch, { onConflict: "id" });
    if (error) throw error;
  }
}

export function useNutryzaSync(
  client: SupabaseClient | null,
  userId: string | null,
  profile: Profile,
  entries: Entry[],
  setProfile: (value: Profile) => void,
  setEntries: (value: Entry[]) => void,
  localReady: boolean,
  onSynced?: (userId: string) => void,
  preferences: UserPreferences = emptyUserPreferences,
  setPreferences?: (value: UserPreferences) => void,
) {
  const [status, setStatus] = useState<SyncStatus>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const latest = useRef({ profile, entries, preferences });
  const callbacks = useRef({ setProfile, setEntries, onSynced, setPreferences });
  const profileSynced = useRef("");
  const preferencesSynced = useRef("");
  const entrySynced = useRef(new Map<string, Entry>());
  const activeUser = useRef<string | null>(null);
  const loadedForUser = useRef<string | null>(null);
  const retryNow = useRef<() => void>(() => undefined);
  latest.current = { profile, entries, preferences };
  callbacks.current = { setProfile, setEntries, onSynced, setPreferences };

  useEffect(() => {
    if (!localReady) return;
    if (!client || !userId) {
      activeUser.current = null;
      loadedForUser.current = null;
      profileSynced.current = "";
      preferencesSynced.current = "";
      entrySynced.current.clear();
      setStatus("idle");
      setErrorMessage(null);
      return;
    }

    let disposed = false;
    let channelName = `nutryza-sync-${userId}`;
    let channel: ReturnType<SupabaseClient["channel"]> | undefined;
    let snapshotRunning = false;
    let snapshotQueued = false;
    activeUser.current = userId;
    loadedForUser.current = null;
    profileSynced.current = "";
    preferencesSynced.current = "";
    entrySynced.current.clear();
    setStatus("connecting");
    setErrorMessage(null);

    const applyProfile = (incoming: Profile) => {
      const signature = JSON.stringify(incoming);
      profileSynced.current = signature;
      callbacks.current.setProfile(incoming);
    };

    const applyEntry = (incoming: Entry) => {
      const current = latest.current.entries;
      const merged = mergeEntries(current, [incoming]);
      const signature = JSON.stringify(merged);
      entrySynced.current.set(incoming.id, merged.find(entry => entry.id === incoming.id)!);
      if (signature !== JSON.stringify(current)) callbacks.current.setEntries(merged);
    };

    const applyPreferences = (incoming: UserPreferences) => {
      const signature = JSON.stringify(incoming);
      preferencesSynced.current = signature;
      callbacks.current.setPreferences?.(incoming);
    };

    const reconcile = async () => {
      if (disposed || snapshotRunning) {
        snapshotQueued = true;
        return;
      }
      snapshotRunning = true;
      setStatus("syncing");
      try {
        const remote = await loadRemote(client, userId);
        if (disposed || activeUser.current !== userId) return;
        const local = latest.current;
        const canAdopt = loadedForUser.current === userId;
        const merged = mergeEntries(canAdopt ? local.entries : [], remote.entries);
        const localProfileSignature = JSON.stringify(local.profile);
        const remoteProfileTime = remote.profile?.updatedAt ? Date.parse(remote.profile.updatedAt) : 0;
        const localProfileTime = local.profile.updatedAt ? Date.parse(local.profile.updatedAt) : 0;
        const localProfilePending = canAdopt && (
          localProfileTime > remoteProfileTime
          || (Boolean(profileSynced.current) && localProfileSignature !== profileSynced.current)
        );
        const localPreferencesPending = canAdopt && Boolean(preferencesSynced.current)
          && JSON.stringify(local.preferences) !== preferencesSynced.current;
        const nextProfile = remote.profile
          ? localProfilePending ? local.profile : remote.profile
          : canAdopt ? local.profile : emptyProfile;
        const nextPreferences = remote.preferences
          ? localPreferencesPending ? local.preferences : remote.preferences
          : canAdopt ? local.preferences : emptyUserPreferences;
        entrySynced.current = new Map(merged.map(entry => [entry.id, entry]));
        if (JSON.stringify(nextProfile) !== JSON.stringify(local.profile)) callbacks.current.setProfile(nextProfile);
        if (JSON.stringify(merged) !== JSON.stringify(local.entries)) callbacks.current.setEntries(merged);
        if (JSON.stringify(nextPreferences) !== JSON.stringify(local.preferences)) callbacks.current.setPreferences?.(nextPreferences);

        if (!remote.profile || JSON.stringify(nextProfile) !== JSON.stringify(remote.profile)) {
          await saveProfile(client, userId, nextProfile);
        }
        if (!remote.preferences || JSON.stringify(nextPreferences) !== JSON.stringify(remote.preferences)) {
          await savePreferences(client, userId, nextPreferences);
        }
        profileSynced.current = JSON.stringify(nextProfile);
        preferencesSynced.current = JSON.stringify(nextPreferences);
        loadedForUser.current = userId;
        const remoteById = new Map(remote.entries.map(entry => [entry.id, entry]));
        const missingOrNewer = (canAdopt ? merged : []).filter(entry => {
          const remoteEntry = remoteById.get(entry.id);
          return !remoteEntry || time(entry) > time(remoteEntry);
        });
        if (missingOrNewer.length) await saveEntries(client, userId, missingOrNewer);
        if (!disposed) {
          callbacks.current.onSynced?.(userId);
          setErrorMessage(null);
          setStatus("live");
        }
      } catch (error) {
        if (!disposed) {
          setErrorMessage(describeError(error));
          setStatus("error");
        }
      } finally {
        snapshotRunning = false;
        if (snapshotQueued && !disposed) {
          snapshotQueued = false;
          void reconcile();
        }
      }
    };
    retryNow.current = () => { void reconcile(); };

    channel = client.channel(channelName)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "nutryza_profiles",
        filter: `user_id=eq.${userId}`,
      }, payload => {
        if (loadedForUser.current !== userId) {
          void reconcile();
          return;
        }
        const row = payload.new as CloudProfileRow | undefined;
        if (!row?.profile) {
          void reconcile();
          return;
        }
        try {
          const incoming = fromProfileRow(row);
          const local = latest.current.profile;
          const localUpdatedAt = local.updatedAt ? Date.parse(local.updatedAt) : 0;
          const remoteUpdatedAt = incoming.updatedAt ? Date.parse(incoming.updatedAt) : 0;
          if (JSON.stringify(local) === profileSynced.current || localUpdatedAt <= remoteUpdatedAt) applyProfile(incoming);
          else void saveProfile(client, userId, local).then(() => {
            profileSynced.current = JSON.stringify(local);
            if (!disposed) {
              setErrorMessage(null);
              setStatus("live");
            }
          }).catch(error => {
            if (!disposed) {
              setErrorMessage(describeError(error));
              setStatus("error");
            }
          });
        } catch {
          if (!disposed) {
            setErrorMessage("Cloud profile has an invalid format.");
            setStatus("error");
          }
        }
      })
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "nutryza_food_entries",
        filter: `user_id=eq.${userId}`,
      }, payload => {
        if (loadedForUser.current !== userId) {
          void reconcile();
          return;
        }
        if (payload.eventType === "DELETE") {
          void reconcile();
          return;
        }
        try {
          const incoming = fromEntryRow(payload.new as CloudEntryRow);
          const current = latest.current.entries.find(entry => entry.id === incoming.id);
          const merged = mergeEntries(current ? [current] : [], [incoming])[0];
          if (current && merged === current) {
            void saveEntries(client, userId, [current]).catch(error => {
              if (!disposed) {
                setErrorMessage(describeError(error));
                setStatus("error");
              }
            });
          } else applyEntry(incoming);
        } catch (error) {
          if (!disposed) {
            setErrorMessage(describeError(error));
            setStatus("error");
          }
        }
      })
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "nutryza_user_preferences",
        filter: `user_id=eq.${userId}`,
      }, payload => {
        if (loadedForUser.current !== userId) {
          void reconcile();
          return;
        }
        if (payload.eventType === "DELETE") {
          void reconcile();
          return;
        }
        try {
          const incoming = fromPreferencesRow(payload.new as CloudPreferencesRow);
          const local = latest.current.preferences;
          if (JSON.stringify(local) === preferencesSynced.current) applyPreferences(incoming);
          else void savePreferences(client, userId, local).then(() => {
            preferencesSynced.current = JSON.stringify(local);
            if (!disposed) {
              setErrorMessage(null);
              setStatus("live");
            }
          }).catch(error => {
            if (!disposed) {
              setErrorMessage(describeError(error));
              setStatus("error");
            }
          });
        } catch (error) {
          if (!disposed) {
            setErrorMessage(describeError(error));
            setStatus("error");
          }
        }
      })
      .subscribe((state, error) => {
        if (disposed) return;
        if (state === "SUBSCRIBED") void reconcile();
        else if (state === "CHANNEL_ERROR" || state === "TIMED_OUT") {
          setErrorMessage(state);
          setStatus("error");
        }
        if (error) {
          setErrorMessage(error.message);
          setStatus("error");
        }
      });

    return () => {
      disposed = true;
      retryNow.current = () => undefined;
      if (channel) void client.removeChannel(channel);
    };
  }, [client, localReady, userId]);

  useEffect(() => {
    if (status !== "error" || !client || !userId) return;
    const timer = setTimeout(() => retryNow.current(), 3000);
    return () => clearTimeout(timer);
  }, [client, status, userId]);

  useEffect(() => {
    if (!localReady || !client || !userId || status !== "live" || activeUser.current !== userId) return;
    const profileSignature = JSON.stringify(profile);
    const preferencesSignature = JSON.stringify(preferences);
    const changedEntries = entries.filter(entry => {
      const synced = entrySynced.current.get(entry.id);
      return !synced || JSON.stringify(synced) !== JSON.stringify(entry);
    });
    const profileChanged = profileSignature !== profileSynced.current;
    const preferencesChanged = preferencesSignature !== preferencesSynced.current;
    if (!profileChanged && !changedEntries.length && !preferencesChanged) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        if (profileChanged) {
          await saveProfile(client, userId, profile);
          profileSynced.current = profileSignature;
        }
        if (changedEntries.length) {
          await saveEntries(client, userId, changedEntries);
          for (const entry of changedEntries) entrySynced.current.set(entry.id, entry);
        }
        if (preferencesChanged) {
          await savePreferences(client, userId, preferences);
          preferencesSynced.current = preferencesSignature;
        }
        if (!cancelled) setStatus("live");
        if (!cancelled) setErrorMessage(null);
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(describeError(error));
          setStatus("error");
        }
      }
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [client, entries, localReady, preferences, profile, status, userId]);

  return { status, error: errorMessage };
}

export function emptySyncedProfile(): Profile {
  return { ...emptyProfile, conditions: [] };
}

/**
 * Computes nutrition targets via the Python FastAPI backend when `apiUrl` is
 * configured, falling back seamlessly to the local `@nutryza/core` estimator
 * if the API is offline or unreachable.
 */
export async function estimateWithApi(profile: Profile, apiUrl?: string): Promise<ReturnType<typeof estimate>> {
  const base = apiUrl?.trim().replace(/\/+$/, "");
  if (!base) return estimate(profile);
  try {
    const response = await fetch(`${base}/api/estimate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    });
    if (!response.ok) return estimate(profile);
    const data = (await response.json()) as { estimate?: ReturnType<typeof estimate> };
    return data.estimate !== undefined ? data.estimate : estimate(profile);
  } catch {
    return estimate(profile);
  }
}
