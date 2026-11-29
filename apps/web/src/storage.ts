import { useEffect, useState } from "react";

function open() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("nutryza", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("state");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export function useLocalState<T>(key: string, initial: T) {
  const [value, set] = useState(initial);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    open().then(db => {
      const tx = db.transaction("state");
      const request = tx.objectStore("state").get(key);
      request.onsuccess = () => { if (request.result !== undefined) set(request.result as T); };
      request.onerror = () => setError("Could not read local data.");
      tx.oncomplete = () => { db.close(); setReady(true); };
      tx.onabort = () => { db.close(); setReady(true); };
    }).catch(() => { setError("Local storage is unavailable."); setReady(true); });
  }, [key]);
  useEffect(() => {
    if (!ready) return;
    open().then(db => {
      const tx = db.transaction("state", "readwrite");
      tx.objectStore("state").put(value, key);
      tx.oncomplete = () => db.close();
      tx.onabort = () => { db.close(); setError("Could not save changes."); };
    }).catch(() => setError("Could not save changes."));
  }, [key, ready, value]);
  return [value, set, ready, error] as const;
}

