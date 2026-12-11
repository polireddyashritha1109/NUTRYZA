import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { client } from "./cloud";
export function Account({ standalone = false }: { standalone?: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [user, setUser] = useState("");
  const [message, setMessage] = useState("");
  const [mode, setMode] = useState("login");
  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      setUser(session?.user.email ?? "");
      if (event === "PASSWORD_RECOVERY") setMode("update");
    });
    return () => data.subscription.unsubscribe();
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!client) return;
    try {
      const response = mode === "register" ? await client.auth.signUp({ email, password })
        : mode === "reset" ? await client.auth.resetPasswordForEmail(email, { redirectTo: location.origin })
        : mode === "update" ? await client.auth.updateUser({ password })
        : await client.auth.signInWithPassword({ email, password });
      setMessage(response.error?.message ?? ({ register: (response.data && "session" in response.data && response.data.session) ? "Account created." : "Check your email to confirm registration.",
        reset: "Check your email for the reset link.", update: "Password updated.", login: "Signed in." }[mode] ?? ""));
      if (!response.error && mode === "update") setMode("login");
      setPassword("");
    } catch { setMessage("Unable to reach the account service."); }
  }
  async function signOut() {
    if (!client) return;
    const { error } = await client.auth.signOut();
    setMessage(error?.message ?? "Signed out.");
  }
  return <article className="auth-card">{standalone ? <h1>{{ login: "Sign in to Nutryza", register: "Create an account", reset: "Reset your password", update: "Choose a new password" }[mode]}</h1> : <h2>Account</h2>}{!client ? <p>Configure Supabase before using Nutryza. Personal profile, planning, and food-log data are not stored on this device.</p> :
    user && mode !== "update" ? <><p>{user}</p><button onClick={() => void signOut()}>Sign out</button></> :
    <form onSubmit={submit} className="auth-form">
      {mode !== "update" && <label>Email<input type="email" autoComplete="email" placeholder="you@example.com" required value={email} onChange={e => setEmail(e.target.value)} /></label>}
      {mode !== "reset" && <label>Password<input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} required value={password} onChange={e => setPassword(e.target.value)} /></label>}
      <button type="submit">{{ login: "Sign in", register: "Register", reset: "Send reset link", update: "Save new password" }[mode]}</button>
      {mode !== "update" && <div className="auth-links">{[["login", "Sign in"], ["register", "Register"], ["reset", "Reset password"]].filter(([value]) => value !== mode).map(([value, label]) =>
        <button key={value} type="button" className="secondary" onClick={() => { setMode(value); setMessage(""); setPassword(""); }}>{label}</button>)}</div>}
    </form>}<p role="status">{message}</p></article>;
}

