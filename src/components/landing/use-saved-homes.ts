"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Saved homes, persisted per browser.
 *
 * Backed by a module-level store rather than component state so every card on
 * a page — plus the browser's "Saved homes" counter — reflects a toggle
 * immediately, and so a second tab picks the change up through `storage`.
 */

const STORAGE_KEY = "propertypro:saved-homes";
const EMPTY: string[] = [];

let snapshot: string[] = EMPTY;
let hydrated = false;
const listeners = new Set<() => void>();

function readStorage(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : EMPTY;
  } catch {
    // Malformed or unavailable storage (private mode) — start empty.
    return EMPTY;
  }
}

function emit() {
  for (const listener of listeners) listener();
}

function handleStorageEvent(event: StorageEvent) {
  if (event.key !== null && event.key !== STORAGE_KEY) return;
  snapshot = readStorage();
  emit();
}

function subscribe(listener: () => void) {
  if (!hydrated) {
    snapshot = readStorage();
    hydrated = true;
  }
  listeners.add(listener);
  window.addEventListener("storage", handleStorageEvent);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("storage", handleStorageEvent);
    }
  };
}

const getSnapshot = () => snapshot;
// The server has no storage, so nothing is saved during SSR. React reconciles
// on hydration, which is why the count badge only appears client-side.
const getServerSnapshot = () => EMPTY;

export function useSavedHomes() {
  const savedIds = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const toggle = useCallback((id: string) => {
    const next = snapshot.includes(id)
      ? snapshot.filter((saved) => saved !== id)
      : [...snapshot, id];
    snapshot = next;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Saving is best-effort; the in-memory toggle still works this session.
    }
    emit();
  }, []);

  const isSaved = useCallback((id: string) => savedIds.includes(id), [savedIds]);

  return { savedIds, isSaved, toggle };
}
