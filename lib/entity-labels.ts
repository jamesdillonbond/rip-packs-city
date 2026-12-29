// lib/entity-labels.ts
// Phase 1A foundation utility.
//
// Pinnacle uses different domain vocabulary than the sports collections.
// Instead of hardcoding label flips inside every page, components ask
// getEntityLabels(urlSlug) for a complete label set and use those strings
// throughout. The page composition is identical across collections — only
// these strings differ.
//
// Also exports slugifyName() for player/team/character/franchise URL
// generation. Must match the Postgres expression used inside the entity
// detail RPCs exactly so URLs roundtrip:
//   regexp_replace(lower(trim(name)), '[^a-z0-9]+', '-', 'g')

import { isPinnacleUrlSlug } from "./collection-slug"
import { subjectPlural, subjectSingular } from "./property-words"

export interface EntityLabels {
  /** "Player" | "Character" — singular form for hero block + breadcrumbs. */
  player: string
  /** "Players" | "Characters" — plural, for stat cells and section titles. */
  players: string
  /** "Team" | "Franchise" — singular form. */
  team: string
  /** "Roster" | "Cast" — collective noun for the team-page player grid. */
  roster: string
  /** "Headshot" | "Portrait" — alt text + image label. */
  portrait: string
  /** "Tier" | "Variant" — Pinnacle calls scarcity bands "variants". */
  tier: string
  /** "Moment" | "Pin" — the collectible itself, singular. */
  unit: string
  /** "Moments" | "Pins" — plural, for column headers and counts. */
  units: string
}

const PINNACLE: EntityLabels = {
  player: "Character",
  players: "Characters",
  team: "Franchise",
  roster: "Cast",
  portrait: "Portrait",
  tier: "Variant",
  unit: "Pin",
  units: "Pins",
}

const SPORTS: EntityLabels = {
  player: "Player",
  players: "Players",
  team: "Team",
  roster: "Roster",
  portrait: "Headshot",
  tier: "Tier",
  unit: "Moment",
  units: "Moments",
}

// ── Panini (2026-11-08) ──────────────────────────────────────────────────────
// Panini sells CARDS, not Moments, in every product — sports included. Its
// Entertainment filter adds non-sport lines whose Panini fields reuse sports
// names (`team` = the IP / brand / band, `athlete` = the figure on the card),
// so a product carries a label set (panini_products.label_set; NULL = by its grid
// sport): Bad Egg Co. / Moonbirds are Characters of a Franchise (Pinnacle's
// vocabulary); a band's members are Artists of a Band. The products bridge mints
// no players rows for either (they are not people on a roster).
export type PaniniLabelSet = "sports" | "entertainment" | "music"

const PANINI_SPORTS: EntityLabels = { ...SPORTS, unit: "Card", units: "Cards" }

const PANINI_ENTERTAINMENT: EntityLabels = {
  player: "Character",
  players: "Characters",
  team: "Franchise",
  roster: "Cast",
  portrait: "Portrait",
  tier: "Tier",
  unit: "Card",
  units: "Cards",
}

// ── UFC Strike (2026-12-06) ──────────────────────────────────────────────────
// A UFC Strike Moment shows a fighter, and UFC has no teams: "Player" on Conor McGregor's page (and "(Player)" in
// its meta description) was the sports default leaking through. URLs keep /player/<slug>; only the words change.
const UFC: EntityLabels = { ...SPORTS, player: "Fighter", players: "Fighters" }

const PANINI_MUSIC: EntityLabels = {
  player: "Artist",
  players: "Artists",
  team: "Band",
  roster: "Lineup",
  portrait: "Portrait",
  tier: "Tier",
  unit: "Card",
  units: "Cards",
}

/**
 * A sports line whose league calls its people something else (2026-12-24): a NASCAR
 * page is a Driver's, a WWE page a Superstar's. `subjectWord` is the league's
 * publisher_properties.subject_word, resolved per page by lib/panini/label-set.ts;
 * absent, "player" or a word lib/property-words.ts does not know = the base nouns.
 */
function withSubjectWord(base: EntityLabels, subjectWord: string | null | undefined): EntityLabels {
  const one = subjectSingular(subjectWord)
  if (!one || one === "Player") return base
  return { ...base, player: one, players: subjectPlural(subjectWord) }
}

/**
 * Labels for a collection's pages. `labelSet` matters only for Panini, whose one
 * collection mixes sports and entertainment products: entity pages pass the set
 * their product resolves to (lib/panini/label-set.ts); collection-wide surfaces
 * omit it and get the sports nouns with Panini's unit.
 */
export function getEntityLabels(collectionUrlSlug: string, labelSet?: PaniniLabelSet | null, subjectWord?: string | null): EntityLabels {
  if (isPinnacleUrlSlug(collectionUrlSlug)) return PINNACLE
  if (collectionUrlSlug === "panini-blockchain") {
    if (labelSet === "music") return PANINI_MUSIC
    if (labelSet === "entertainment") return PANINI_ENTERTAINMENT
    return withSubjectWord(PANINI_SPORTS, subjectWord)
  }
  // Candy MLB sells cards too (Trevor, 2026-11-25: "use "cards" for panini and candy").
  if (collectionUrlSlug === "candy-mlb") return withSubjectWord(PANINI_SPORTS, subjectWord)
  if (collectionUrlSlug === "ufc" || collectionUrlSlug === "ufc-strike") return UFC
  return SPORTS
}

/**
 * The eyebrow noun on a player / team social card (app/api/og/{player,team}).
 * 2026-12-24: both cards printed "PANINI BLOCKCHAIN · PLAYER" over a Rolling
 * Stones song and "· TEAM" over the band. A music subject takes NO noun (null):
 * it may be a song, an album, a tour or a member, and the registry cannot say
 * which. Absent / "sports" label set = the nouns the cards always used.
 */
export function ogPlayerNoun(opts: { isCharacter: boolean; teamSubject: boolean; labelSet?: PaniniLabelSet | null; subjectWord?: string | null }): string | null {
  if (opts.labelSet === "music") return null
  if (opts.isCharacter || opts.labelSet === "entertainment") return "CHARACTER"
  if (opts.teamSubject) return "TEAM"
  // A league's own word for its people (driver, superstar); unknown or absent = PLAYER.
  return (subjectSingular(opts.subjectWord) ?? "Player").toUpperCase()
}

export function ogTeamNoun(opts: { isFranchise: boolean; labelSet?: PaniniLabelSet | null }): string {
  if (opts.isFranchise || opts.labelSet === "entertainment") return "FRANCHISE"
  return opts.labelSet === "music" ? "BAND" : "TEAM"
}

/**
 * Canonical slugification matching the Postgres expression used in entity RPCs.
 * Order: trim whitespace, lowercase, replace any run of non-alphanumerics with
 * a single hyphen. Leading/trailing hyphens are intentionally NOT stripped to
 * preserve roundtrip equivalence with the SQL expression.
 */
export function slugifyName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-")
}

/**
 * Player-URL slug: `slugifyName` after stripping combining marks (NFD), so
 * "Vít Krejčí" becomes `vit-krejci` rather than `v-t-krej-`.
 *
 * ⚠ PLAYER URLs ONLY. Measured 2026-09-06: 4 of the sitemap's 1,413 Top Shot
 * player URLs 404'd because `editions.player_name` carries diacritics the
 * `players` row lacks (or vice versa), and the accented slug matches neither
 * side. The three player RPCs (`get_player_detail` / `_editions` / `_top_sales`,
 * migration `audit_20260906_player_slugs_resolve_unaccented…`) now ALSO match
 * `extensions.unaccent(p.name)`, so this slug resolves for every spelling.
 * Set and team resolvers do NOT unaccent — keep using `slugifyName` for those,
 * or an accented set/team name that resolves today stops resolving.
 *
 * 2026-12-18: NFD does not decompose ø ł đ ß æ œ ı þ ð — they are letters, not
 * letter + mark — so "Alexander Sørloth" slugged to `alexander-s-rloth` while the
 * DB side (`unaccent`) and Panini's own spelling give `alexander-sorloth`. The
 * sitemap published the broken form and the player hub could not join the two.
 * UNACCENT_LETTERS is Postgres `unaccent`'s output for exactly those letters
 * (read live 12-18), so the JS slug and the SQL match agree.
 */
const UNACCENT_LETTERS: Record<string, string> = {
  ø: "o", Ø: "O", ł: "l", Ł: "L", đ: "d", Đ: "D", ß: "ss", æ: "ae", Æ: "AE",
  œ: "oe", Œ: "OE", ı: "i", þ: "th", Þ: "TH", ð: "d", Ð: "D",
}

export function slugifyPlayerName(name: string): string {
  const folded = name.replace(/[øØłŁđĐßæÆœŒıþÞðÐ]/g, (ch) => UNACCENT_LETTERS[ch] ?? ch)
  return slugifyName(folded.normalize("NFD").replace(/\p{M}/gu, ""))
}
