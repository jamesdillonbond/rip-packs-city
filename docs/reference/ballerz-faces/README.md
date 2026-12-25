# Ballerz faces

`faces.json`: the face trait of 9,879 Ballerz, as `{ face: [Gaia template ids] }`. Loaded into
`ballerz_templates.face` on 2026-12-24 (migration `audit_20261224_ballerz_faces`).

**Where it comes from.** The BALLERZ project's own dataset, https://github.com/Ballerz-NFT/ballerz-data
(`ballerz.json`, MIT License, notice below). Gaia's on-chain metadata has no face field.

**How it was checked, 2026-12-24.**

- The file against the chain: 9,769 Ballerz matched by NFT id. Team, role, body, hair, jersey, jersey
  number, accessories and all four ratings agree on every one (one row carries the wrong Baller number).
- The faces against the art: every picture was read from the address in the chain's own metadata. Ballerz of
  one body with the same mouth pixels carry the same face label: 9,495 of 9,498 that share a mouth with
  another Baller. The three exceptions have no label in the file but plainly show a face. Two are set from
  the art (main set #1119, Smirk; #9819, Big Smile); the third, #9870, is hand-drawn (below).
- The 133 Ballerz the file could not be matched to: 131 read from the art, each an exact match of mouth and body.

**Left empty, 23.** The 22 hand-drawn Ballerz (hair "Custom" on chain), which no standard face describes, and
#290 (template 388), whose picture matches no other Baller.

## Notice for the source dataset

MIT License

Copyright (c) 2024 Ballerz NFT

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
