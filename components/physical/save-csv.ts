/** Fetch one of our CSV files and hand it to the browser as a download (2026-12-24). Throws when it did not arrive whole. */
export async function saveCsv(url: string, name: string): Promise<void> {
  const res = await fetch(url, { cache: "no-store" })
  // A sign-in page also answers 200: only a CSV is the file.
  if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("text/csv")) throw new Error(`csv ${res.status}`)
  const at = URL.createObjectURL(await res.blob())
  const a = document.createElement("a")
  a.href = at
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(at), 60_000)
}
