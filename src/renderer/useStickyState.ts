import { useCallback, useState } from "react";

/**
 * Like useState, but the value survives the component unmounting/remounting
 * within a session (e.g. switching tabs). Backed by a module-level Map keyed by
 * a stable string, so two components sharing a key share a draft. Not persisted
 * to disk — purely an in-memory guard against losing typed input on tab switch.
 *
 * The setter is API-compatible with React's Dispatch<SetStateAction<T>>, so it
 * drops in for useState with no call-site changes beyond the key.
 */
const store = new Map<string, unknown>();

export function useStickyState<T>(
  key: string,
  initial: T,
): [T, (value: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() =>
    store.has(key) ? (store.get(key) as T) : initial,
  );

  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const resolved =
          typeof next === "function" ? (next as (p: T) => T)(prev) : next;
        store.set(key, resolved);
        return resolved;
      });
    },
    [key],
  );

  return [value, set];
}
