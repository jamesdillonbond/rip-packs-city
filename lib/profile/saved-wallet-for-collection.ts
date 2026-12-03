// lib/profile/saved-wallet-for-collection.ts
// Client-side helper: resolves the signed-in user's saved wallet address for a
// given collection (by Next.js slug like "nba-top-shot"). Returns null when
// unauthenticated (known from /api/profile/me, without calling the gated route), when the user has no saved wallet for that collection, or
// when the collection slug doesn't have a Supabase UUID mapped.

import { COLLECTION_UUID_BY_SLUG } from "@/lib/collections";
import { ownLookup } from "@/lib/safe-lookup";

export async function fetchSavedWalletForCollection(
  collectionSlug: string
): Promise<string | null> {
  const uuid = ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug);
  if (!uuid) return null;
  try {
    // 2026-10-14: ask who is signed in FIRST. /api/profile/saved-wallets is
    // session-gated and 401s for an anonymous reader, so every anonymous visit
    // to the Sets / Collection tabs logged a red "Failed to load resource: 401"
    // in the console (mobile sweep, 10-14) for a question whose answer was
    // already "no". /api/profile/me never 401s ({ user: null } when signed
    // out). A FAILED identity read is unknown, not signed-out, so it falls
    // through to the saved-wallets call as before rather than hiding a
    // signed-in reader's wallet.
    const me = await fetch("/api/profile/me", { cache: "no-store", credentials: "include" }).catch(() => null);
    if (me?.ok) {
      const body = await me.json().catch(() => null);
      if (body && typeof body === "object" && "user" in body && body.user == null) return null;
    }
    const res = await fetch(
      "/api/profile/saved-wallets?collectionId=" + encodeURIComponent(uuid),
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const wallets: Array<{ wallet_addr?: string }> | undefined = json?.wallets;
    // 2026-11-27: UFC Strike can now carry a saved Aptos account beside the Dapper wallet. The binder
    // opens on the Flow wallet when there is one (it reads that wallet's linked Aptos holdings too);
    // an Aptos-only collector opens on the Aptos account.
    const flow = wallets?.find((w) => typeof w?.wallet_addr === "string" && /^0x[0-9a-fA-F]{16}$/.test(w.wallet_addr.trim()));
    const addr = (flow ?? wallets?.[0])?.wallet_addr;
    return typeof addr === "string" && addr.trim() ? addr.trim() : null;
  } catch {
    return null;
  }
}

/**
 * The signed-in collector's saved UFC Strike Aptos account (0x + 64 hex), or null — none saved,
 * signed out, or the read failed (2026-11-27). The UFC binder adds this account's holdings to the
 * collector's OWN Flow binder; a separately saved Aptos account is not linked to the Flow wallet by
 * migration, so the linked read alone never shows it.
 */
export async function fetchSavedUfcAptosAccount(): Promise<string | null> {
  const uuid = ownLookup(COLLECTION_UUID_BY_SLUG, "ufc");
  if (!uuid) return null;
  try {
    const res = await fetch("/api/profile/saved-wallets?collectionId=" + encodeURIComponent(uuid), { cache: "no-store" });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const wallets: Array<{ wallet_addr?: string }> | undefined = json?.wallets;
    const hit = wallets?.find((w) => typeof w?.wallet_addr === "string" && /^0x[0-9a-fA-F]{64}$/.test(w.wallet_addr.trim()));
    return hit?.wallet_addr ? hit.wallet_addr.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * The signed-in collector's Dapper (Flow) wallet for an ITEM-grain Flow collection (MFL, BALLERZ),
 * or null — signed out, no Flow wallet saved, or the read failed (2026-11-29).
 *
 * Why not fetchSavedWalletForCollection: saved wallets are scoped per collection, and nobody has
 * saved a wallet "under MFL" — a collector saves their ONE Dapper wallet (one per account,
 * 2026-11-07) under Top Shot / All Day / Pinnacle. MFL and BALLERZ live in that same Dapper wallet,
 * so a wallet saved under this collection wins, and otherwise any saved Flow (0x + 16 hex) wallet.
 * Trevor, 11-29: signed in, the MFL binder asked him for a wallet address.
 */
export async function fetchSavedFlowWalletForItems(collectionSlug: string): Promise<string | null> {
  const uuid = ownLookup(COLLECTION_UUID_BY_SLUG, collectionSlug);
  try {
    const me = await fetch("/api/profile/me", { cache: "no-store", credentials: "include" }).catch(() => null);
    if (me?.ok) {
      const body = await me.json().catch(() => null);
      if (body && typeof body === "object" && "user" in body && body.user == null) return null;
    }
    const res = await fetch("/api/profile/saved-wallets", { cache: "no-store" });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const wallets: Array<{ wallet_addr?: string; collection_id?: string }> = Array.isArray(json?.wallets) ? json.wallets : [];
    const flow = wallets.filter((w) => typeof w?.wallet_addr === "string" && /^0x[0-9a-fA-F]{16}$/.test(w.wallet_addr.trim()));
    const pick = (uuid ? flow.find((w) => w.collection_id === uuid) : undefined) ?? flow[0];
    return pick?.wallet_addr ? pick.wallet_addr.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * The signed-in collector's linked Panini USERNAME (2026-12-02), or null — signed out, none linked,
 * or the read failed. Panini has no wallet: a member links a username on their profile
 * (saved_collector_identities), and 16 had, yet the Panini binder only read the URL or this browser's
 * last lookup, so a signed-in member landed on an empty "Enter a Panini username" box — the class
 * Trevor reported on the MFL binder 11-29. Asks who is signed in first (no 401 for anon readers), and
 * reads the names WITHOUT the per-username summary (`?summary=0`).
 */
export async function fetchSavedPaniniUsername(): Promise<string | null> {
  try {
    const me = await fetch("/api/profile/me", { cache: "no-store", credentials: "include" }).catch(() => null);
    if (me?.ok) {
      const body = await me.json().catch(() => null);
      if (body && typeof body === "object" && "user" in body && body.user == null) return null;
    }
    const res = await fetch("/api/profile/collector-identities?summary=0", { cache: "no-store" });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const rows: Array<{ collection?: string; username?: string }> = Array.isArray(json?.identities) ? json.identities : [];
    const hit = rows.find((r) => r?.collection === "panini-blockchain" && typeof r.username === "string" && r.username.trim());
    return hit?.username ? hit.username.trim() : null;
  } catch {
    return null;
  }
}
