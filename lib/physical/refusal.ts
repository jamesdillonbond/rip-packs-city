/** What a physical-cards route said when it refused: its own words, or the fallback when it sent none. */
export async function refusal(res: Response, fallback: string): Promise<{ message: string; disputable: boolean }> {
  try {
    const b = (await res.json()) as { error?: unknown; disputable?: unknown }
    return { message: typeof b?.error === "string" ? b.error : fallback, disputable: b?.disputable === true }
  } catch {
    return { message: fallback, disputable: false }
  }
}
