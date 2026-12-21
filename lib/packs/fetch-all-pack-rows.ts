// The Packs board reads the WHOLE board, page by page (2026-11-14, packs review).
//
// It used to fetch ONE page of 500 and sort / filter it in the browser as if it were the whole
// board (3,202 Top Shot and 3,228 All Day packs that day): the cheapest-first default and every
// price / +EV filter ran over the 500 packs with the best value ratio. A board that cannot be read
// whole is an ERROR, never a shorter board.

export const PACK_BOARD_PAGE = 1000
export const PACK_BOARD_MAX_PAGES = 10

export async function fetchAllPackRows<R, T extends { rows: R[]; total: number }>(
  fetchPage: (offset: number, limit: number) => Promise<T>,
  page = PACK_BOARD_PAGE,
  maxPages = PACK_BOARD_MAX_PAGES,
): Promise<T> {
  // 2026-12-20 (visitor check): the pages used to load ONE AFTER ANOTHER — four ~1 s requests for
  // 3,296 Top Shot packs, so the board sat on "Loading" for ~3.4 s. The first page states `total`,
  // so every remaining page is known up front and is requested AT ONCE. Same rules as before: any
  // failed page fails the read, and a board past the page ceiling is refused, never shortened.
  const first = await fetchPage(0, page)
  const all: R[] = [...(first.rows ?? [])]
  if ((first.rows ?? []).length < page || all.length >= (first.total ?? 0)) return { ...first, rows: all }

  const pagesNeeded = Math.ceil((first.total ?? 0) / page)
  if (pagesNeeded > maxPages) throw tooMany()
  const rest = await Promise.all(
    Array.from({ length: pagesNeeded - 1 }, (_, i) => fetchPage((i + 1) * page, page)),
  )
  let last: R[] = first.rows ?? []
  for (const json of rest) {
    last = json.rows ?? []
    all.push(...last)
  }
  // The board can grow between the first page and the rest: while the last page came back full,
  // keep walking one page at a time, exactly as the old loop did.
  for (let p = pagesNeeded; last.length >= page; p++) {
    if (p >= maxPages) throw tooMany()
    last = (await fetchPage(p * page, page)).rows ?? []
    all.push(...last)
  }
  return { ...first, rows: all }
}

function tooMany(): Error {
  return new Error("Too many packs to load at once — narrow the filter and try again.")
}
