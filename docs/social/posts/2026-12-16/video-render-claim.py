import math, os, subprocess, sys
from PIL import Image, ImageDraw, ImageFilter, ImageChops
from render import (W, H, FPS, F, FONT_B, FONT_M, LOGO, RED, WHITE, GREY, BG, ease, prog,
                    text, rrect, base, finish, s_pool, OUT)

HEADER = "BLAZERS LEGENDS: 3J · REWARD PACK"
PW, PH = 560, 820

def make_pack():
    # foil pack: red gradient, diagonal stripes, crimped top and bottom edges
    g = Image.new("RGB", (PW, PH))
    d = ImageDraw.Draw(g)
    for y in range(PH):
        k = y / PH
        d.line([(0, y), (PW, y)], fill=(int(236 - 70 * k), int(70 - 40 * k), int(64 - 20 * k)))
    st = Image.new("L", (PW, PH), 0)
    ds = ImageDraw.Draw(st)
    for x in range(-PH, PW, 14):
        ds.line([(x, PH), (x + PH, 0)], fill=28, width=3)
    g = Image.composite(Image.new("RGB", (PW, PH), (255, 210, 200)), g, st)
    mask = Image.new("L", (PW, PH), 0)
    dm = ImageDraw.Draw(mask)
    dm.rectangle((0, 34, PW, PH - 34), fill=255)
    for x in range(0, PW, 20):  # crimp teeth
        dm.polygon([(x, 34), (x + 10, 12), (x + 20, 34)], fill=255)
        dm.polygon([(x, PH - 34), (x + 10, PH - 12), (x + 20, PH - 34)], fill=255)
    pack = g.convert("RGBA")
    dd = ImageDraw.Draw(pack)
    for yy in (44, 56, PH - 56, PH - 44):
        dd.line([(0, yy), (PW, yy)], fill=(255, 200, 190, 110), width=2)
    # emblem
    ring = Image.new("RGBA", (300, 300), (0, 0, 0, 0))
    ImageDraw.Draw(ring).ellipse((0, 0, 299, 299), fill=(20, 20, 22, 255))
    pack.alpha_composite(ring, (PW // 2 - 150, 150))
    pack.alpha_composite(LOGO.resize((270, 270), Image.LANCZOS), (PW // 2 - 135, 165))
    text(pack, (PW // 2, 500), "BLAZERS LEGENDS: 3J", F(FONT_M, 30), (255, 235, 230))
    text(pack, (PW // 2, 590), "REWARD PACK", F(FONT_B, 96), WHITE)
    rrect(pack, (PW // 2 - 150, 650, PW // 2 + 150, 696), 10, (20, 20, 22), 0.85)
    text(pack, (PW // 2, 673), "2 MOMENTS INSIDE", F(FONT_M, 28), WHITE)
    pack.putalpha(mask)
    return pack
PACK = make_pack()
PACK_MASK = PACK.getchannel("A")

def sheen(pack, pos):
    # a soft diagonal light band sweeping across at x = pos * width
    band = Image.new("L", (PW, PH), 0)
    d = ImageDraw.Draw(band)
    cx = int(-200 + pos * (PW + 400))
    d.polygon([(cx - 60, PH), (cx + 60, PH), (cx + 60 + PH // 2, 0), (cx - 60 + PH // 2, 0)], fill=120)
    band = band.resize((PW // 4, PH // 4)).filter(ImageFilter.GaussianBlur(6)).resize((PW, PH))
    band = ImageChops.multiply(band, PACK_MASK)
    out = pack.copy()
    out.alpha_composite(Image.merge("RGBA", (Image.new("L", (PW, PH), 255),) * 3 + (band,)))
    return out

GLOW = None
def glow_img():
    global GLOW
    if GLOW is None:
        g = Image.new("RGBA", (PW // 4 + 40, PH // 4 + 40), (0, 0, 0, 0))
        ImageDraw.Draw(g).rounded_rectangle((20, 20, PW // 4 + 20, PH // 4 + 20), 10, fill=(255, 70, 60, 150))
        GLOW = g.filter(ImageFilter.GaussianBlur(14)).resize((PW + 160, PH + 160))
    return GLOW

def header(im, a):
    text(im, (W // 2, 70), HEADER, F(FONT_M, 34), RED, a)

def s_open(t, dur):
    im = base(t, dur, logo=False)
    header(im, prog(t, 0.0, 0.4))
    a = prog(t, 0.1, 0.8)
    float_y = int(10 * math.sin(t * 2.2))
    shake = 0
    if 3.0 < t < 4.2:
        k = (t - 3.0) / 1.2
        shake = int(math.sin(t * 55) * 14 * k)
    tear = prog(t, 4.2, 4.9)
    cx, cy = W // 2 + shake, 700 + float_y + int(40 * (1 - a))
    g = glow_img().copy()
    g.putalpha(g.getchannel("A").point(lambda v: int(v * a)))
    im.alpha_composite(g, (cx - PW // 2 - 80, cy - PH // 2 - 80))
    p = sheen(PACK, ((t * 0.45) % 1.3))
    if a < 1:
        p.putalpha(p.getchannel("A").point(lambda v: int(v * a)))
    x0, y0 = cx - PW // 2, cy - PH // 2
    if tear > 0:
        strip = p.crop((0, 0, PW, 80))
        body = p.copy()
        ImageDraw.Draw(body).rectangle((0, 0, PW, 80), fill=(0, 0, 0, 0))
        im.alpha_composite(body, (x0, y0))
        rot = strip.rotate(-18 * tear, expand=True, resample=Image.BICUBIC)
        rot.putalpha(rot.getchannel("A").point(lambda v: int(v * (1 - tear))))
        im.alpha_composite(rot, (x0 + int(260 * tear), y0 - int(380 * tear)))
    else:
        im.alpha_composite(p, (x0, y0))
    if t < 3.0:
        b = prog(t, 1.0, 1.5) * (1 - prog(t, 2.7, 3.0))
        text(im, (W // 2, 1200), "TAP TO TEAR OPEN", F(FONT_M, 34), GREY, b)
    out = finish(im, t, dur, fin=0.3, fout=0.01)
    # white flash at the end
    f = prog(t, 4.7, dur)
    if f > 0:
        out = Image.blend(out, Image.new("RGB", (W, H), (255, 245, 240)), f)
    return out

RAYS = None
def rays():
    global RAYS
    if RAYS is None:
        D = 880
        r = Image.new("L", (D, D), 0)
        d = ImageDraw.Draw(r)
        cx, cy = D // 2, D // 2
        for i in range(24):
            a0 = i * math.pi * 2 / 24
            a1 = a0 + math.pi / 48
            d.polygon([(cx, cy), (cx + 1200 * math.cos(a0), cy + 1200 * math.sin(a0)),
                       (cx + 1200 * math.cos(a1), cy + 1200 * math.sin(a1))], fill=60)
        RAYS = r.filter(ImageFilter.GaussianBlur(3))
    return RAYS

ART = {k: Image.open(f"/home/claude/vid/art/{k}.jpg").convert("RGB") for k in ("1030774", "15160309", "4654545")}

def moment_card(im, cx, cy, w, h, alpha, label, title, sub, chaser=False, flip=1.0, art=None):
    # flip: 0..1 horizontal squash to fake a card turn
    sw = max(2, int(w * abs(flip)))
    card = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    edge = RED if chaser else (120, 120, 130)
    rrect(card, (0, 0, w - 1, h - 1), 22, (22, 22, 26), 1, outline=edge, width=6)
    text(card, (28, 40), label, F(FONT_M, 26), RED if chaser else GREY, anchor="lm")
    text(card, (w - 28, 40), "BLAZERS LEGENDS: 3J", F(FONT_M, 22), GREY, anchor="rm")
    # art panel: no player art, brand panel
    rrect(card, (28, 72, w - 28, h - 190), 14, (0, 0, 0) if art else ((40, 10, 18) if chaser else (32, 32, 38)), 1)
    if art:
        pw_, ph_ = w - 56, h - 190 - 72
        a_ = ART[art].crop((90, 100, 630, 640)).resize((pw_, pw_), Image.LANCZOS)
        card.paste(a_, (28, 72 + (ph_ - pw_) // 2))
    elif chaser:
        text(card, (w // 2, (72 + h - 190) // 2), "?", F(FONT_B, 300), RED)
    else:
        card.alpha_composite(LOGO.resize((220, 220), Image.LANCZOS), (w // 2 - 110, (72 + h - 190) // 2 - 110))
    text(card, (28, h - 140), title, F(FONT_B, 58), WHITE, anchor="lm")
    text(card, (28, h - 85), sub, F(FONT_M, 28), GREY, anchor="lm")
    card = card.resize((sw, h), Image.LANCZOS)
    if alpha < 1:
        card.putalpha(card.getchannel("A").point(lambda v: int(v * alpha)))
    im.alpha_composite(card, (cx - sw // 2, cy - h // 2))

def s_reveal(t, dur):
    im = base(t, dur, logo=False)
    header(im, 1.0)
    D = rays().size[0]
    rot = rays().rotate(t * 8, resample=Image.BILINEAR).crop((D // 2 - W // 4, D // 2 - H // 4, D // 2 + W // 4, D // 2 + H // 4)).resize((W, H))
    im.alpha_composite(Image.merge("RGBA", (Image.new("L", (W, H), 255), Image.new("L", (W, H), 120),
                                            Image.new("L", (W, H), 110), rot)))
    w, h = 600, 860
    if t < 3.1:
        a = prog(t, 0.0, 0.5)
        sc = 0.85 + 0.15 * a
        fl = 1.0 if t < 2.6 else max(0.02, 1 - (t - 2.6) / 0.5)
        moment_card(im, W // 2, 720, int(w * sc), int(h * sc), a, "SLOT 1", "CJ McCOLLUM", "S2 Base Set · Common", flip=fl, art="4654545")
        text(im, (W // 2, 1230), "1 / 2", F(FONT_M, 30), GREY, a)
    elif t < 4.45:
        if t < 4.2:
            fl = min(1.0, max(0.02, (t - 3.1) / 0.5))
        else:
            fl = max(0.02, 1 - (t - 4.2) / 0.25)
        moment_card(im, W // 2, 720, w, h, 1.0, "SLOT 2", "THE CHASER", "Who's pulling it?", chaser=True, flip=fl)
        text(im, (W // 2, 1230), "2 / 2", F(FONT_M, 30), GREY, 1.0)
    else:
        fl = min(1.0, max(0.02, (t - 4.45) / 0.25))
        moment_card(im, W // 2, 720, w, h, 1.0, "SLOT 2 · CHASER", "CJ McCOLLUM", "S2 Holo Icon · Legendary /99", chaser=True, flip=fl, art="15160309")
        text(im, (W // 2, 1230), "2 / 2", F(FONT_M, 30), GREY, 1.0)
    return finish(im, t, dur, fin=0.15)

def s_end(t, dur):
    im = base(t, dur, logo=False)
    a = prog(t, 0.1, 0.6)
    lg = LOGO.resize((300, 300), Image.LANCZOS)
    lg.putalpha(lg.getchannel("A").point(lambda v: int(v * a)))
    im.alpha_composite(lg, (W // 2 - 150, 220))
    text(im, (W // 2, 600), "BLAZERS LEGENDS: 3J · REWARD PACKS", F(FONT_M, 34), RED, prog(t, 0.3, 0.8))
    for i, line in enumerate(["FINISH THE", "CHALLENGE.", "RIP THE PACK."]):
        b = prog(t, 0.5 + i * 0.25, 1.0 + i * 0.25)
        text(im, (W // 2, 730 + i * 135 + int(30 * (1 - b))), line, F(FONT_B, 150), WHITE, b)
    c = prog(t, 1.5, 2.0)
    text(im, (W // 2, 1110), "Delivered straight to your Top Shot account.", F(FONT_M, 36), WHITE, c)
    text(im, (W // 2, 1165), "rippackscity.com", F(FONT_M, 36), GREY, c)
    return finish(im, t, dur, fout=0.6)

def s_pool2(t, dur):
    return s_pool(t * 1.25, dur * 1.25) if False else s_pool(t, dur)

SCENES = [("a1_open", s_open, 5.2), ("a2_reveal", s_reveal, 7.0),
          ("a3_pool", s_pool, 4.8), ("a4_end", s_end, 4.5)]

if __name__ == "__main__":
    from render import render
    if sys.argv[1] == "stills":
        pts = [(s_open, 1.5, 5.2), (s_open, 3.6, 5.2), (s_open, 4.6, 5.2), (s_reveal, 1.5, 6.0),
               (s_reveal, 3.4, 6.0), (s_reveal, 5.0, 6.0), (s_pool, 4.2, 4.8), (s_end, 3.5, 4.5)]
        ims = [fn(tt, dd).resize((270, 338)) for fn, tt, dd in pts]
        sh = Image.new("RGB", (1080, 676))
        for i, x in enumerate(ims):
            sh.paste(x, ((i % 4) * 270, (i // 4) * 338))
        sh.save("/home/claude/vid/sheet2.png")
        s_open(1.5, 5.2).save("/home/claude/vid/open_full.png")
    else:
        for name, fn, dur in SCENES:
            render(name, fn, dur)
