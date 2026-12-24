# The card scanner's text reader

Two small networks from PaddleOCR (PP-OCRv3 mobile), run in the collector's own browser by `lib/physical/text-reader.ts`. The photo never leaves the phone.

| File | What it does | From |
|---|---|---|
| `text-find.onnx` | finds each line of text in the picture | `ch_PP-OCRv3_det_infer.onnx` |
| `text-read.onnx` | reads one line | `ch_PP-OCRv3_rec_infer.onnx` |
| `letters.txt` | the characters `text-read` can answer, one a line, in its order | the same file's `character` metadata |

- **Source:** the `rapidocr-onnxruntime` 1.2.3 package on PyPI, which carries PaddlePaddle's released weights as ONNX. Copyright PaddlePaddle Authors, Apache License 2.0 (`LICENSE`).
- **Changed from the original:** only how the weights are stored. `scripts/physical/shrink-ocr-model.py` keeps them in 8 bits and turns them back into floats on load, which takes 13.1 MB to 3.6 MB. On 94 simulated phone photos the small pair found 82 cards and the original pair 83 (2026-12-24).
- `scripts/physical/copy-ocr-assets.mjs` copies these and the ONNX runtime into `public/ocr/` at build.
