"use client"

// components/panini/saved-username.ts — the Panini username this browser last looked up, shared by the checklists, the
// Collection tab and the Challenges page (one localStorage slot, lib/panini/username-storage.ts). Read through
// useSyncExternalStore: the server snapshot is null, so SSR and the first client render agree (no #418), and no
// setState runs inside an effect. Moved out of PaniniPlayerChecklist.tsx 2026-12-24.

import { useSyncExternalStore } from "react"
import { PANINI_USERNAME_STORAGE_KEY, normalizePaniniUsernameClient } from "@/lib/panini/username-storage"

const USERNAME_EVENT = "rpc-panini-username"

function subscribe(cb: () => void): () => void {
  window.addEventListener("storage", cb)
  window.addEventListener(USERNAME_EVENT, cb)
  return () => {
    window.removeEventListener("storage", cb)
    window.removeEventListener(USERNAME_EVENT, cb)
  }
}
function read(): string | null {
  try {
    return normalizePaniniUsernameClient(window.localStorage.getItem(PANINI_USERNAME_STORAGE_KEY) ?? "")
  } catch {
    return null
  }
}
export function savePaniniUsername(v: string | null): void {
  try {
    if (v) window.localStorage.setItem(PANINI_USERNAME_STORAGE_KEY, v)
    else window.localStorage.removeItem(PANINI_USERNAME_STORAGE_KEY)
  } catch { /* localStorage unavailable */ }
  window.dispatchEvent(new Event(USERNAME_EVENT))
}
export function useSavedPaniniUsername(): string | null {
  return useSyncExternalStore(subscribe, read, () => null)
}
