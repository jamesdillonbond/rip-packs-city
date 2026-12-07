#!/usr/bin/env python3
"""Every ACCOUNT whose storage names the Gaia contract (0x8b148183c28ff88f) in a spork-root checkpoint part.
Streams a byte range; matches the contract address followed within 12 bytes by b"Gaia", walks back to the
enclosing leaf payload for its owner. Output: one owner hex per line (deduped per process) + a DONE line.
Usage: gaia_owners.py <url> <out.txt> <start> <end>   (payload_at from scripts/flow-checkpoint/ckpt_find.py)"""
import sys, re, urllib.request, time
PREFIX = bytes.fromhex("0002" "0000000a" "0000")
RX = re.compile(re.escape(bytes.fromhex("8b148183c28ff88f")) + b".{0,12}?Gaia", re.S)
CHUNK, OVER = 128 * 1024 * 1024, 8 * 1024 * 1024
def fetch(url, a, b):
    for k in range(7):
        try: return urllib.request.urlopen(urllib.request.Request(url, headers={"Range": f"bytes={a}-{b}"}), timeout=300).read()
        except Exception: time.sleep(2 ** k)
    raise RuntimeError("fetch")
def payload_at(buf, p):
    lo = p
    for _ in range(64):
        i = buf.rfind(PREFIX, max(0, p - 2_000_000), lo)
        if i < 4: return None
        try:
            klen = int.from_bytes(buf[i-4:i], "big"); q = i + 2; parts = []
            for _ in range(2):
                plen = int.from_bytes(buf[q:q+4], "big"); parts.append(buf[q+6:q+4+plen]); q += 4 + plen
            if q - i == klen:
                vlen = int.from_bytes(buf[q:q+4], "big")
                if q + 4 <= p < q + 4 + vlen: return parts[0].hex(), q + 4 + vlen
        except Exception: pass
        lo = i
    return None
def main(url, outp, a, b):
    a, b = int(a), int(b); pos = a; seen = set(); hits = 0; unowned = 0; t0 = time.time()
    with open(outp, "a") as out:
        while pos < b:
            buf = fetch(url, pos, min(pos + CHUNK + OVER, b) - 1)
            skip_to = 0
            for m in RX.finditer(buf):
                if m.start() < skip_to: continue
                hits += 1
                pl = payload_at(buf, m.start())
                if not pl: unowned += 1; continue
                owner, end = pl
                skip_to = end  # one read per payload
                if owner not in seen:
                    seen.add(owner); out.write(owner + "\n")
            out.flush(); pos += CHUNK
            print("at", pos, "owners", len(seen), "hits", hits, "unowned", unowned, round(time.time() - t0), "s", flush=True)
    print("DONE", url.rsplit(".", 1)[-1], a, b, len(seen), hits, unowned, flush=True)
if __name__ == "__main__": main(*sys.argv[1:5])
