// lib/api/page-beyond-the-end.ts
//
// A COUNTED `.range()` whose offset is at or past the end of the list is answered by PostgREST with
// HTTP 416 / code PGRST103 ("Requested range not satisfiable"), not with an empty page. The read did
// not fail: the page does not exist. A reader that pages by offset returns an EMPTY page for it, so its
// caller can say "nothing on page N" and not "couldn't load, try again in a minute", which no retry
// would cure (2026-12-25: `/ballerz/market?number=5&page=2` read "Couldn't load the catalog right now").
// The total is unknown there: supabase-js reads the count on the success path only.
//
// Offset 0 is never this case (an empty list is a 200), so a PGRST103 at offset 0 stays a failed read.
// The same query WITHOUT the count option answers `[]`, so only counted ranges need this.

export function isPageBeyondTheEnd(error: unknown, offset: number): boolean {
  return offset > 0 && !!error && typeof error === "object" && (error as { code?: unknown }).code === "PGRST103"
}
