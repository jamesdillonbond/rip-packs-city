// lib/media/stored-host-census.ts
//
// Is every image / video host we have STORED one a browser may LOAD?
//
// proxy.ts sends an enumerated img-src and media-src. A stored URL on a host outside them is
// refused before a byte moves: the page shows a blank tile and nothing is logged on the
// server. Four Candy MLB editions sat that way until a browser sweep found them (2026-12-04,
// assets.candy.io). This is the comparison nothing was making: the hosts in the database
// (get_stored_media_hosts(), one row per source column and host) against the policy
// (lib/media/avatar-proxy.ts, a mirror of proxy.ts held to it by a test).
//
// Pure, so the daily caller (/api/cron/data-integrity) and its tests share one judgement.
//
// WHAT IT DOES NOT SEE (stated so a clean result is not read wider than it is):
//   · columns outside the census function's list (its migration header names them and why);
//   · values that are not absolute URLs (same-origin paths, Panini's relative asset paths);
//   · whether the URL ANSWERS. A host in the policy can still 404.

import {
  CSP_ALLOWED_IMAGE_HOSTS,
  CSP_ALLOWED_IMAGE_HOST_SUFFIXES,
  CSP_IMAGE_ONLY_HOSTS,
  CSP_IMAGE_ONLY_HOST_SUFFIXES,
} from "@/lib/media/avatar-proxy"

/** Our own origin: `'self'` in both directives. */
const OWN_HOSTS: readonly string[] = ["www.rippackscity.com", "rippackscity.com"]

export interface StoredMediaHostRow {
  src: string
  kind: string
  host: string | null
  n: number | string | null
  n_plain_http?: number | string | null
  sample?: string | null
}

export interface StoredMediaOffender {
  src: string
  kind: "image" | "video"
  host: string
  n: number
  /** host_not_in_policy: the directive does not name the host. plain_http: the directive names https only. */
  reason: "host_not_in_policy" | "plain_http"
  sample: string | null
}

export interface StoredMediaVerdict {
  /** Source columns that returned at least one absolute URL. */
  sources: number
  /** Absolute URLs counted across them. */
  values: number
  offenders: StoredMediaOffender[]
}

/** Would the page policy let a browser load an image / a video from this host? */
export function cspAllowsStoredHost(kind: "image" | "video", rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase()
  if (host === "") return false
  if (OWN_HOSTS.includes(host)) return true
  const hostOk = CSP_ALLOWED_IMAGE_HOSTS.includes(host) && (kind === "image" || !CSP_IMAGE_ONLY_HOSTS.includes(host))
  if (hostOk) return true
  return CSP_ALLOWED_IMAGE_HOST_SUFFIXES.some(
    (suffix) => host.endsWith(suffix) && (kind === "image" || !CSP_IMAGE_ONLY_HOST_SUFFIXES.includes(suffix)),
  )
}

/**
 * Judge a census. Throws on a row it cannot read: a census that cannot be judged must not
 * come back as "no offenders".
 */
export function judgeStoredMediaHosts(rows: readonly StoredMediaHostRow[]): StoredMediaVerdict {
  const offenders: StoredMediaOffender[] = []
  const sources = new Set<string>()
  let values = 0
  for (const r of rows) {
    const n = Number(r.n)
    const host = typeof r.host === "string" ? r.host.trim().toLowerCase() : ""
    if (typeof r.src !== "string" || r.src === "" || (r.kind !== "image" && r.kind !== "video") || host === "" || !Number.isFinite(n) || n <= 0) {
      throw new Error(`stored-media census row is unreadable: ${JSON.stringify(r).slice(0, 200)}`)
    }
    sources.add(r.src)
    values += n
    const sample = typeof r.sample === "string" && r.sample !== "" ? r.sample : null
    if (!cspAllowsStoredHost(r.kind, host)) {
      offenders.push({ src: r.src, kind: r.kind, host, n, reason: "host_not_in_policy", sample })
      continue
    }
    const plain = Number(r.n_plain_http ?? 0)
    if (Number.isFinite(plain) && plain > 0) {
      offenders.push({ src: r.src, kind: r.kind, host, n: plain, reason: "plain_http", sample })
    }
  }
  offenders.sort((a, b) => b.n - a.n || a.src.localeCompare(b.src) || a.host.localeCompare(b.host))
  return { sources: sources.size, values, offenders }
}

/** One line for the ops alert. */
export function describeStoredMediaOffenders(offenders: readonly StoredMediaOffender[], limit = 6): string {
  const shown = offenders.slice(0, limit).map(
    (o) => `${o.host} (${o.n} in ${o.src}${o.reason === "plain_http" ? ", http://" : ""})`,
  )
  const more = offenders.length > limit ? `, +${offenders.length - limit} more` : ""
  return shown.join(", ") + more
}
