// scripts/physical/copy-ocr-assets.mjs
//
// Card scanner (2026-12-22): copy the on-device OCR engine into public/ocr/ so the scan page loads it from our own
// origin (no third-party CDN in its CSP). Only the files a phone can use are copied — the LSTM engine in three CPU
// variants (the library picks one; a phone downloads ~3.8 MB once) and the compact English model (2.9 MB) — not the
// ~45 MB the packages ship. public/ocr/ is git-ignored: the `build` and `dev` scripts run this first (inline, not as
// npm pre-hooks — Vercel skipped `prebuild` on 2026-12-22, so the first deploy shipped no engine).
// Fails loudly if a file is missing, so a build can never ship a scanner that cannot load its engine.
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs"
import path from "node:path"

const root = process.cwd()
const out = path.join(root, "public", "ocr")
const files = [
  ["node_modules/tesseract.js/dist/worker.min.js", "worker.min.js"],
  ["node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js", "tesseract-core-lstm.wasm.js"],
  ["node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js"],
  ["node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js", "tesseract-core-relaxedsimd-lstm.wasm.js"],
  ["node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz", "eng.traineddata.gz"],
]

mkdirSync(out, { recursive: true })
let bytes = 0
for (const [from, to] of files) {
  const src = path.join(root, from)
  if (!existsSync(src)) {
    console.error(`[copy-ocr-assets] missing ${from} — run npm ci`)
    process.exit(1)
  }
  copyFileSync(src, path.join(out, to))
  bytes += statSync(src).size
}
console.log(`[copy-ocr-assets] copied ${files.length} files (${(bytes / 1e6).toFixed(1)} MB) to public/ocr/`)
