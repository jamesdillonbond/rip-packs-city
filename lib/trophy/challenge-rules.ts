// lib/trophy/challenge-rules.ts
//
// Server-side check that a pin into a CHALLENGE trophy case obeys that
// challenge's rules (trophy_challenges.rules). The first challenge is
// "Dame Time": Damian Lillard Top Shot Moments + Panini cards the collector
// holds.
//
// ⚠ EVERY INPUT HERE IS RESOLVED SERVER-SIDE, never taken from the request.
// The pin route's body carries a `playerName`, but a client can say anything;
// a challenge board where "Damian Lillard" is a request field is a board anyone
// can fill with anything. The player comes from the edition the moment resolves
// to (wallet_moments_cache.edition_key → editions.player_name), or, for Panini,
// from the card resolvePaniniTrophyCard verified against a linked username.
//
// ⚠ THREE OUTCOMES, not two (CLAUDE.md "Honesty"): eligible · NOT eligible (a
// 4xx with a reason the collector can act on) · COULD NOT CHECK (a failed read →
// a retryable 503 via apiErrorResponse). A failed read must never be reported as
// "that's not a Dame Moment".
//
// ⚠ A NAME IS NOT A PERSON (CLAUDE.md concierge rule 2). Matching is exact
// (case-insensitive, whitespace-collapsed) against the edition's own
// player_name, split on " | " for multi-player Panini cards — never a substring,
// so "Damian Lillard" cannot match a different player who shares a word.

import { PANINI_COLLECTION_ID } from "@/lib/trophy/slab-href";

/**
 * 2026-12-12 (Trevor, the CJ McCollum challenge: "3 slots with CJ on the Blazers, and 3 slots of CJ on any
 * team"): at least `count` of a case's 6 pieces must be from one team. Stored as
 *   "team_minimum": { "count": 3, "team_names": ["Portland Trail Blazers"],
 *                     "franchise_key": "NBA:blazers", "label": "his Blazers years" }
 * `team_names` is matched against the Flow edition's own team_name; `franchise_key` against the Panini team
 * walk (panini_team_listings.franchise_keys by psku — Panini `editions` rows carry no team). A piece whose team
 * we cannot place counts as an any-team piece: it never blocks a collector, it just cannot fill a team slot.
 * Enforced at pin time — once a case holds 6 - count off-team pieces, only team pieces are accepted — so "a
 * case is complete with all 6 slots pinned" stays the one completion rule.
 */
export interface TeamMinimum {
  count: number;
  teamNames: string[];
  franchiseKey: string | null;
  label: string;
}

export interface ChallengeRules {
  playerNames: string[];
  collectionSlugs: string[] | null;
  requireOwned: boolean;
  teamMinimum: TeamMinimum | null;
}

const CASE_SLOTS = 6;

/** Parse the stored jsonb, tolerating absent keys (absent = no constraint). */
export function parseChallengeRules(raw: unknown): ChallengeRules {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const strs = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : [];
  const slugs = strs(r.collection_slugs);
  return {
    playerNames: strs(r.player_names),
    collectionSlugs: slugs.length > 0 ? slugs : null,
    requireOwned: r.require_owned === true,
    teamMinimum: parseTeamMinimum(r.team_minimum, strs),
  };
}

function parseTeamMinimum(raw: unknown, strs: (v: unknown) => string[]): TeamMinimum | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Record<string, unknown>;
  const count = typeof t.count === "number" && Number.isInteger(t.count) ? t.count : 0;
  const teamNames = strs(t.team_names);
  const franchiseKey = typeof t.franchise_key === "string" && t.franchise_key.trim() ? t.franchise_key.trim() : null;
  // A rule nothing can satisfy, or that asks for more than a case holds, is no rule — never a case no one can finish.
  if (count < 1 || count > CASE_SLOTS || (teamNames.length === 0 && !franchiseKey)) return null;
  const label = typeof t.label === "string" && t.label.trim() ? t.label.trim() : teamNames[0] ?? franchiseKey!;
  return { count, teamNames, franchiseKey, label };
}

/** The case already holds as many off-team pieces as the rule allows, so the next piece must be on the team. */
export function teamSlotsFull(tm: TeamMinimum, offTeamInCase: number): boolean {
  return offTeamInCase >= CASE_SLOTS - tm.count;
}

export function teamRefusal(challengeTitle: string, tm: TeamMinimum): string {
  return `${challengeTitle} needs ${tm.count} of your ${CASE_SLOTS} from ${tm.label} — your other ${CASE_SLOTS - tm.count} slots are taken, so this one has to be from ${tm.label}.`;
}

/**
 * PURE. Of the `short` slots a collector still cannot fill, how many must be team pieces (2026-12-13, 3J close:
 * all three unfinished entrants were short on pieces — chillez69 held 5 CJ but 1 from his Blazers years — and
 * the panel said only "N short of 6"). `teamPieces` = team pieces already in the case plus any just proposed.
 */
export function teamSlotsStillNeeded(tm: TeamMinimum, teamPieces: number, short: number): number {
  return Math.max(0, Math.min(short, tm.count - teamPieces));
}

export type TeamRead = { ok: true; onTeam: boolean } | { ok: false; error: unknown };

/**
 * Is this piece from the rule's team? Resolved server-side only (never the stored or requested edition id of a
 * Flow pin, which the client supplies). Not placeable -> onTeam false.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function pieceOnTeam(db: any, tm: TeamMinimum, piece: { collectionId: string; momentId: string; paniniEditionId: string | null }): Promise<TeamRead> {
  try {
    if (piece.collectionId === PANINI_COLLECTION_ID) {
      if (!tm.franchiseKey || !piece.paniniEditionId) return { ok: true, onTeam: false };
      const l = await db
        .from("panini_team_listings")
        .select("sku")
        .eq("psku", piece.paniniEditionId)
        .contains("franchise_keys", [tm.franchiseKey])
        .limit(1);
      if (l.error) return { ok: false, error: l.error };
      if ((l.data ?? []).length > 0) return { ok: true, onTeam: true };
      // Not every parallel psku has a listing row of its own (12-12: CJ's 2020-21 Prizm Green Ice, a Blazers card,
      // had none). The same card number in the same set is the same player card, so a sibling parallel's team stands
      // in. `\_` keeps LIKE's one-char wildcard from matching a longer card number (_236 vs _1236).
      const m = /^packcard-(\d+)_\d+_\d+_(\d+)$/.exec(piece.paniniEditionId);
      if (!m) return { ok: true, onTeam: false };
      const sib = await db
        .from("panini_team_listings")
        .select("sku")
        .like("psku", `packcard-${m[1]}\\_%\\_${m[2]}`)
        .contains("franchise_keys", [tm.franchiseKey])
        .limit(1);
      if (sib.error) return { ok: false, error: sib.error };
      return { ok: true, onTeam: (sib.data ?? []).length > 0 };
    }
    if (tm.teamNames.length === 0) return { ok: true, onTeam: false };
    const wmc = await db
      .from("wallet_moments_cache")
      .select("edition_key")
      .eq("moment_id", piece.momentId)
      .eq("collection_id", piece.collectionId)
      .not("edition_key", "is", null)
      .limit(1);
    if (wmc.error) return { ok: false, error: wmc.error };
    const editionKey = (wmc.data?.[0]?.edition_key as string | undefined) ?? null;
    if (!editionKey) return { ok: true, onTeam: false };
    const ed = await db
      .from("editions")
      .select("team_name")
      .eq("collection_id", piece.collectionId)
      .eq("external_id", editionKey)
      .limit(1);
    if (ed.error) return { ok: false, error: ed.error };
    const team = (ed.data?.[0]?.team_name as string | undefined) ?? null;
    const wanted = new Set(tm.teamNames.map(normalizeName));
    return { ok: true, onTeam: team != null && wanted.has(normalizeName(team)) };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * How many of these case pieces are NOT from the rule's team. A Panini row's stored edition_id IS server-derived
 * (lib/trophy/panini-card.ts); a Flow row's is not, so Flow pieces re-resolve through the wallet index.
 */
export async function countOffTeamPieces(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  tm: TeamMinimum,
  pieces: readonly { collection_id: string; moment_id: string; edition_id?: string | null }[],
): Promise<{ ok: true; n: number } | { ok: false; error: unknown }> {
  let n = 0;
  for (const p of pieces) {
    const r = await pieceOnTeam(db, tm, {
      collectionId: p.collection_id,
      momentId: String(p.moment_id),
      paniniEditionId: p.collection_id === PANINI_COLLECTION_ID ? (p.edition_id ?? null) : null,
    });
    if (!r.ok) return r;
    if (!r.onTeam) n += 1;
  }
  return { ok: true, n };
}

export function normalizeName(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Does an edition's player label name one of the challenge's players?
 * Multi-player Panini cards are labelled "A | B"; each part is a person.
 */
export function playerLabelMatches(label: string | null | undefined, playerNames: string[]): boolean {
  if (!label || playerNames.length === 0) return false;
  const wanted = new Set(playerNames.map(normalizeName));
  return label
    .split("|")
    .map(normalizeName)
    .some((part) => part.length > 0 && wanted.has(part));
}

/**
 * Main-case pins that LOOK eligible for a challenge — by player name only, the
 * client-side hint behind "Enter with my N Dame pieces" (2026-11-07). The
 * server re-checks every pin (ownership, collection) before copying; this only
 * decides whether to offer. Pieces already in the entry are not counted.
 */
export function mainCaseCandidates<T extends { player_name: string | null; moment_id: string }>(
  mainPins: T[] | null | undefined,
  rules: unknown,
  alreadyIn: ReadonlySet<string> = new Set(),
): T[] {
  if (!mainPins) return [];
  const { playerNames } = parseChallengeRules(rules);
  if (playerNames.length === 0) return [];
  return mainPins.filter((p) => !alreadyIn.has(p.moment_id) && playerLabelMatches(p.player_name, playerNames));
}

/** Human list for an error message: "Damian Lillard" / "A or B". */
export function describePlayers(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "this challenge's players";
  return names.slice(0, -1).join(", ") + " or " + names[names.length - 1];
}

export type ChallengeCheck =
  /** `onTeam` is set only when the challenge has a team_minimum — callers that add several pieces count with it. */
  | { kind: "eligible"; onTeam?: boolean }
  | { kind: "ineligible"; status: number; error: string }
  | { kind: "unchecked"; error: unknown };

export interface ChallengePinInput {
  userId: string;
  momentId: string;
  collectionId: string;
  /** The Panini card's server-derived player label (null when not Panini). */
  paniniPlayerName: string | null;
  /** The Panini card's server-derived edition (psku) — its team comes from the Panini team walk. */
  paniniEditionId?: string | null;
  /**
   * Off-team pieces ALREADY in the case, not counting the slot this pin replaces (countOffTeamPieces).
   * Required when the challenge has a team_minimum: a caller that forgets it gets "unchecked" (a retryable
   * 503), never a silent pass.
   */
  offTeamInCase?: number;
}

/**
 * Check one pin against one challenge's rules. `db` is the service-role client.
 */
export async function checkChallengePin(
  db: any,
  rules: ChallengeRules,
  challengeTitle: string,
  input: ChallengePinInput
): Promise<ChallengeCheck> {
  const player = await checkChallengePlayer(db, rules, challengeTitle, input);
  if (player.kind !== "eligible" || !rules.teamMinimum) return player;
  const tm = rules.teamMinimum;
  if (typeof input.offTeamInCase !== "number") {
    return { kind: "unchecked", error: new Error("team_minimum challenge checked without offTeamInCase") };
  }
  const team = await pieceOnTeam(db, tm, {
    collectionId: input.collectionId,
    momentId: input.momentId,
    paniniEditionId: input.paniniEditionId ?? null,
  });
  if (!team.ok) return { kind: "unchecked", error: team.error };
  if (!team.onTeam && teamSlotsFull(tm, input.offTeamInCase)) {
    return { kind: "ineligible", status: 422, error: teamRefusal(challengeTitle, tm) };
  }
  return { kind: "eligible", onTeam: team.onTeam };
}

async function checkChallengePlayer(
  db: any,
  rules: ChallengeRules,
  challengeTitle: string,
  input: ChallengePinInput
): Promise<ChallengeCheck> {
  try {
    // ── Collection ──────────────────────────────────────────────────────────
    if (rules.collectionSlugs) {
      const col = await db.from("collections").select("slug").eq("id", input.collectionId).limit(1);
      if (col.error) return { kind: "unchecked", error: col.error };
      const slug = (col.data?.[0]?.slug as string | undefined) ?? null;
      if (!slug || !rules.collectionSlugs.includes(slug)) {
        return {
          kind: "ineligible",
          status: 422,
          error: `${challengeTitle} only takes pieces from its own collections.`,
        };
      }
    }

    if (rules.playerNames.length === 0) return { kind: "eligible" };
    const who = describePlayers(rules.playerNames);

    // ── Panini: the card was already verified as held under a linked username
    // by resolvePaniniTrophyCard (the route 403s before reaching here if not).
    if (input.collectionId === PANINI_COLLECTION_ID) {
      return playerLabelMatches(input.paniniPlayerName, rules.playerNames)
        ? { kind: "eligible" }
        : { kind: "ineligible", status: 422, error: `${challengeTitle} is ${who} only — that card isn't one.` };
    }

    // ── Flow / Solana: resolve the moment through the wallet index ──────────
    let wallets: string[] | null = null;
    if (rules.requireOwned) {
      const sw = await db.from("saved_wallets").select("wallet_addr").eq("user_id", input.userId);
      if (sw.error) return { kind: "unchecked", error: sw.error };
      wallets = ((sw.data ?? []) as { wallet_addr: unknown }[])
        .map((r) => (typeof r.wallet_addr === "string" ? r.wallet_addr : null))
        .filter((w): w is string => w != null);
      if (wallets.length === 0) {
        return {
          kind: "ineligible",
          status: 403,
          error: `${challengeTitle} only takes pieces you hold — add your wallet to your profile first.`,
        };
      }
    }

    let q = db
      .from("wallet_moments_cache")
      .select("edition_key")
      .eq("moment_id", input.momentId)
      .eq("collection_id", input.collectionId)
      .not("edition_key", "is", null)
      .limit(1);
    if (wallets) q = q.in("wallet_address", wallets);
    const wmc = await q;
    if (wmc.error) return { kind: "unchecked", error: wmc.error };
    const editionKey = (wmc.data?.[0]?.edition_key as string | undefined) ?? null;
    if (!editionKey) {
      return rules.requireOwned
        ? {
            kind: "ineligible",
            status: 403,
            error: `${challengeTitle} only takes pieces you hold, and that one isn't in your saved wallets.`,
          }
        : { kind: "ineligible", status: 422, error: `We couldn't identify that Moment's player.` };
    }

    const ed = await db
      .from("editions")
      .select("player_name")
      .eq("collection_id", input.collectionId)
      .eq("external_id", editionKey)
      .limit(1);
    if (ed.error) return { kind: "unchecked", error: ed.error };
    const label = (ed.data?.[0]?.player_name as string | undefined) ?? null;
    if (label == null) {
      // The edition row is missing — we cannot say whose Moment it is, so we
      // say that rather than "it isn't Dame".
      return { kind: "ineligible", status: 422, error: `We couldn't identify that Moment's player yet.` };
    }
    return playerLabelMatches(label, rules.playerNames)
      ? { kind: "eligible" }
      : { kind: "ineligible", status: 422, error: `${challengeTitle} is ${who} only — that Moment is ${label}.` };
  } catch (error) {
    return { kind: "unchecked", error };
  }
}
