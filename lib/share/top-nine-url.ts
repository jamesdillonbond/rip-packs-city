// Client-safe: the Top 9 share URL (lib/share/top-nine.ts reads the database and must not reach a client bundle).
export function topNineShareUrl(wallet: string, origin = "https://www.rippackscity.com"): string {
  return `${origin}/share/${encodeURIComponent(wallet.trim())}/top9`
}
