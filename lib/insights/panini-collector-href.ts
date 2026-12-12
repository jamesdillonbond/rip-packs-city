// lib/insights/panini-collector-href.ts
//
// Pure helper, kept out of lib/insights/panini-set-completers.ts (which performs Supabase reads) so a server set page
// that renders components/panini/PaniniSetCompletion.tsx does not reach an UNBOUNDED read through a value import
// (scripts/check-unbounded-server-reads.mjs, 2026-12-11). panini-set-completers re-exports it for its other importers.

export function paniniCollectorHref(owner: string): string {
  return `/panini-blockchain/collection?username=${encodeURIComponent(owner)}`
}
