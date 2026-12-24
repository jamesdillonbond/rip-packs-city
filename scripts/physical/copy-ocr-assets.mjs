// scripts/physical/copy-ocr-assets.mjs
//
// Card scanner: copy the on-device text reader into public/ocr/ so the scan page loads it from our own origin (no
// third-party CDN in its CSP). The two networks live in assets/ocr/ (README there); the runtime that runs them comes from
// onnxruntime-web, CPU build only. A phone downloads about 7 MB once. public/ocr/ is git-ignored: the `build` and `dev`
// scripts run this first (inline, not as npm pre-hooks — Vercel skipped `prebuild` on 2026-12-22, so the first deploy
// shipped no engine). Fails loudly if a file is missing, so a build can never ship a scanner that cannot load its engine.
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs"
import path from "node:path"

const root = process.cwd()
const out = path.join(root, "public", "ocr")
const files = [
  ["node_modules/onnxruntime-web/dist/ort.wasm.min.mjs", "ort.wasm.min.mjs"],
  ["node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.mjs"],
  ["node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", "ort-wasm-simd-threaded.wasm"],
  ["assets/ocr/text-find.onnx", "text-find.onnx"],
  ["assets/ocr/text-read.onnx", "text-read.onnx"],
  ["assets/ocr/letters.txt", "letters.txt"],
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
