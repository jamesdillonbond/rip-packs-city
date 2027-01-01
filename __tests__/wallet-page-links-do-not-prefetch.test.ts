import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2027-01-01: one visit to the Analytics tab asked for 31 different /share/<wallet> pages in the same minute
// (Vercel request log, one browser, 8:41 AM PT; the same wallets at 10:22 AM PT the day before). Nobody had
// clicked: Next requests every visible <Link>, and here the request runs the page's reads (31 snapshot reads in
// that minute), so 31 of the heaviest per-wallet reads ran together. Three passed their 20 s limit. The Top Buyers table lists the biggest
// wallets there are, which makes it the worst list to preload. Every <Link> to a wallet's page opts out.
//
// Tree walk over app/ and components/. A wallet page is /share/<wallet> or /analytics/wallets/<wallet>, written
// out or through marketWalletHref / loanWalletHref / ownWalletHref.
const ROOTS = ["app", "components"]
const TO_WALLET_PAGE =
  /href=\{?\s*["'`]\/share\/|["'`]\/share\/["'`]\s*\+|["'`]\/analytics\/wallets\/(\$\{|["'`]\s*\+)|(market|loan|own)WalletHref\(/

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name.endsWith(".tsx")) out.push(p)
  }
}

/** Opening <Link …> tags (multi-line), up to the `>` that closes the tag at brace depth 0. */
function linkTags(src: string): string[] {
  const tags: string[] = []
  let i = 0
  while ((i = src.indexOf("<Link", i)) !== -1) {
    let depth = 0
    let j = i + 5
    for (; j < src.length; j++) {
      const c = src[j]
      if (c === "{") depth++
      else if (c === "}") depth--
      else if (c === ">" && depth === 0) break
    }
    tags.push(src.slice(i, j + 1))
    i = j
  }
  return tags
}

function offenders(files: Array<{ file: string; src: string }>): { inspected: string[]; out: string[] } {
  const inspected: string[] = []
  const out: string[] = []
  for (const { file, src } of files) {
    for (const t of linkTags(stripComments(src))) {
      if (!TO_WALLET_PAGE.test(t)) continue
      inspected.push(file)
      if (!/prefetch=\{false\}/.test(t)) out.push(file)
    }
  }
  return { inspected, out }
}

describe("links to a wallet's page do not prefetch", () => {
  const files: string[] = []
  for (const r of ROOTS) walk(path.join(process.cwd(), r), files)
  const sources = files.map((file) => ({
    file: path.relative(process.cwd(), file).split(path.sep).join("/"),
    src: readFileSync(file, "utf8"),
  }))

  it("every <Link> to a wallet's page carries prefetch={false}", () => {
    const { inspected, out } = offenders(sources)
    // The two tables behind the burst must be among what was looked at.
    expect(inspected).toContain("components/analytics/TopBuyers.tsx")
    expect(inspected).toContain("app/(collections)/[collection]/analytics/CollectionAnalyticsClient.tsx")
    expect(out).toEqual([])
  })

  it("planted defects: each way of writing the link is caught; opted-out links, other pages and prose are not", () => {
    const at = (file: string, src: string) => ({ file, src })
    const { out } = offenders([
      at("helper", `<Link href={marketWalletHref(a)}>x</Link>`),
      at("template", "<Link\n  className=\"c\"\n  href={`/analytics/wallets/${a}`}\n>x</Link>"),
      at("concat", `<Link href={"/share/" + encodeURIComponent(a)}>x</Link>`),
      at("own", `<Link href={ownWalletHref(to, w)}>x</Link>`),
      at("off", `<Link prefetch={false} href={marketWalletHref(a)}>x</Link>`),
      at("index", `<Link href="/analytics/wallets">x</Link>`),
      at("prose", `// <Link href={marketWalletHref(a)}>\n<Link href="/leagues">x</Link>`),
    ])
    expect(out).toEqual(["helper", "template", "concat", "own"])
  })
})
