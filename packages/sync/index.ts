import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { activity, emptyProfile, isFoodSnapshot } from "@nutryza/core";
import type { Entry, FoodSnapshot, Profile } from "@nutryza/core";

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
type RemoteState = { profile: Profile | null; entries: Entry[] };
export type SyncStatus = "local" | "connecting" | "syncing" | "live" | "error";
export type SyncState = { status: SyncStatus; error: string | null };
export const canSyncLocalData = (ownerId: string | null, userId: string | null) =>
  ownerId === null || ownerId === userId;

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
  return {
    profile: row ? fromProfileRow(row) : null,
    entries: rows.map(fromEntryRow),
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
  canMigrateLocal = true,
  onSynced?: (userId: string) => void,
) {
  const [status, setStatus] = useState<SyncStatus>("local");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const latest = useRef({ profile, entries });
  const callbacks = useRef({ setProfile, setEntries, onSynced });
  const allowLocal = useRef(canMigrateLocal);
  const profileSynced = useRef("");
  const entrySynced = useRef(new Map<string, Entry>());
  const activeUser = useRef<string | null>(null);
  const retryNow = useRef<() => void>(() => undefined);
  latest.current = { profile, entries };
  callbacks.current = { setProfile, setEntries, onSynced };
  allowLocal.current = canMigrateLocal;

  useEffect(() => {
    if (!localReady) return;
    if (!client || !userId) {
      activeUser.current = null;
      profileSynced.current = "";
      entrySynced.current.clear();
      setStatus("local");
      setErrorMessage(null);
      return;
    }

    let disposed = false;
    let channelName = `nutryza-sync-${userId}`;
    let channel: ReturnType<SupabaseClient["channel"]> | undefined;
    let snapshotRunning = false;
    let snapshotQueued = false;
    activeUser.current = userId;
    profileSynced.current = "";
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
        const canAdopt = allowLocal.current;
        const merged = mergeEntries(canAdopt ? local.entries : [], remote.entries);
        const localProfileSignature = JSON.stringify(local.profile);
        const remoteProfileTime = remote.profile?.updatedAt ? Date.parse(remote.profile.updatedAt) : 0;
        const localProfileTime = local.profile.updatedAt ? Date.parse(local.profile.updatedAt) : 0;
        const localProfilePending = localProfileTime > remoteProfileTime
          || (Boolean(profileSynced.current) && localProfileSignature !== profileSynced.current);
        const nextProfile = remote.profile
          ? localProfilePending ? local.profile : remote.profile
          : canAdopt ? local.profile : emptyProfile;
        entrySynced.current = new Map(merged.map(entry => [entry.id, entry]));
        if (JSON.stringify(nextProfile) !== JSON.stringify(local.profile)) callbacks.current.setProfile(nextProfile);
        if (JSON.stringify(merged) !== JSON.stringify(local.entries)) callbacks.current.setEntries(merged);

        if (!remote.profile || JSON.stringify(nextProfile) !== JSON.stringify(remote.profile)) {
          await saveProfile(client, userId, nextProfile);
        }
        profileSynced.current = JSON.stringify(nextProfile);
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
    if (!localReady || !client || !userId || !allowLocal.current || status !== "live" || activeUser.current !== userId) return;
    const profileSignature = JSON.stringify(profile);
    const changedEntries = entries.filter(entry => {
      const synced = entrySynced.current.get(entry.id);
      return !synced || JSON.stringify(synced) !== JSON.stringify(entry);
    });
    const profileChanged = profileSignature !== profileSynced.current;
    if (!profileChanged && !changedEntries.length) return;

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
  }, [client, entries, localReady, profile, status, userId]);

  return { status, error: errorMessage };
}

export function emptySyncedProfile(): Profile {
  return { ...emptyProfile, conditions: [] };
}
