import { createClient } from "@supabase/supabase-js";
import { useEffect, useState } from "react";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const client = url && key ? createClient(url, key) : null;

export function useAccountSession() {
  const [session, setSession] = useState({
    userId: null as string | null,
    ready: !client,
    error: null as string | null,
  });
  useEffect(() => {
    if (!client) {
      setSession({ userId: null, ready: true, error: null });
      return;
    }
    let active = true;
    let authEventObserved = false;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, nextSession) => {
      authEventObserved = true;
      setSession({ userId: nextSession?.user.id ?? null, ready: true, error: null });
    });
    client.auth.getSession().then(({ data, error }) => {
      if (active && !authEventObserved) setSession({
        userId: error ? null : data.session?.user.id ?? null,
        ready: true,
        error: error ? `Could not restore account session: ${error.message}` : null,
      });
    }).catch(error => {
      if (active && !authEventObserved) setSession({
        userId: null,
        ready: true,
        error: `Could not restore account session: ${error instanceof Error ? error.message : String(error)}`,
      });
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);
  return session;
}
