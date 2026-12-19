import math, os, subprocess, sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H, FPS = 1080, 1350, 30
FONT_B = "/home/claude/rpc/public/fonts/BarlowCondensed-Black.ttf"
FONT_M = "/home/claude/rpc/public/fonts/ShareTechMono-Regular.ttf"
LOGO = Image.open("/home/claude/rpc/public/rip-packs-city-logo.png").convert("RGBA")
RED = (200, 16, 46)
WHITE = (245, 245, 245)
GREY = (150, 150, 156)
OUT = "/home/claude/vid/scenes"
os.makedirs(OUT, exist_ok=True)

_fc = {}
def F(path, size):
    k = (path, size)
    if k not in _fc:
        _fc[k] = ImageFont.truetype(path, size)
    return _fc[k]

def ease(t):
    t = max(0.0, min(1.0, t))
    return 1 - (1 - t) ** 3

def prog(t, a, b):
    return ease((t - a) / (b - a)) if b > a else float(t >= a)

# background: black with a soft red glow, drawn once
def make_bg():
    bg = Image.new("RGB", (W, H), (11, 11, 13))
    glow = Image.new("L", (W // 4, H // 4), 0)
    d = ImageDraw.Draw(glow)
    d.ellipse((W // 4 * 0.1, H // 4 * 0.25, W // 4 * 0.9, H // 4 * 0.85), fill=110)
    glow = glow.filter(ImageFilter.GaussianBlur(40)).resize((W, H))
    red = Image.new("RGB", (W, H), (90, 8, 22))
    bg = Image.composite(red, bg, glow)
    # thin stripes at the bottom
    d = ImageDraw.Draw(bg)
    for i in range(3):
        d.rectangle((0, H - 18 - i * 14, W, H - 12 - i * 14), fill=(RED if i == 1 else (40, 40, 44)))
    return bg
BG = make_bg()
LOGO_S = LOGO.resize((150, 150), Image.LANCZOS)

def text(layer, xy, s, font, fill, alpha=1.0, anchor="mm"):
    d = ImageDraw.Draw(layer)
    d.text(xy, s, font=font, fill=fill + (int(255 * alpha),), anchor=anchor)

def rrect(layer, box, r, fill, alpha=1.0, outline=None, width=0):
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle(box, r, fill=(fill + (int(255 * alpha),)) if fill else None,
                        outline=(outline + (int(255 * alpha),)) if outline else None, width=width)

def base(t, dur, logo=True):
    im = BG.copy().convert("RGBA")
    if logo:
        a = prog(t, 0.0, 0.5)
        lg = LOGO_S.copy()
        lg.putalpha(lg.getchannel("A").point(lambda v: int(v * a)))
        im.alpha_composite(lg, (W // 2 - 75, 70))
    return im

def finish(im, t, dur, fin=0.35, fout=0.35):
    f = min(1.0, t / fin if fin else 1.0, (dur - t) / fout if fout else 1.0)
    f = max(0.0, f)
    rgb = im.convert("RGB")
    if f < 1.0:
        rgb = Image.blend(Image.new("RGB", (W, H), (0, 0, 0)), rgb, f)
    return rgb

# ---------- scenes ----------
def s_title(t, dur):
    im = base(t, dur)
    a = prog(t, 0.2, 0.8); y = 40 * (1 - a)
    text(im, (W // 2, 420 + y), "BLAZERS LEGENDS", F(FONT_B, 120), WHITE, a)
    b = prog(t, 0.45, 1.05)
    text(im, (W // 2, 560), "3J", F(FONT_B, 230 + int(30 * (1 - b))), RED, b)
    c = prog(t, 0.9, 1.3)
    d = ImageDraw.Draw(im)
    half = int(260 * c)
    d.rectangle((W // 2 - half, 700, W // 2 + half, 708), fill=RED + (255,))
    e = prog(t, 1.2, 1.8); y2 = 50 * (1 - e)
    text(im, (W // 2, 820 + y2), "REWARD PACKS", F(FONT_B, 140), WHITE, e)
    g = prog(t, 1.5, 2.1); y3 = 50 * (1 - g)
    text(im, (W // 2, 960 + y3), "ARE OPEN", F(FONT_B, 140), RED, g)
    return finish(im, t, dur, fin=0.25)

def s_waiting(t, dur):
    im = base(t, dur)
    a = prog(t, 0.2, 0.7)
    text(im, (W // 2, 430), "FINISHED THE TROPHY CASE CHALLENGE?", F(FONT_M, 40), GREY, a)
    b = prog(t, 0.6, 1.2); y = 40 * (1 - b)
    text(im, (W // 2, 600 + y), "YOUR PACK", F(FONT_B, 190), WHITE, b)
    c = prog(t, 0.85, 1.45); y = 40 * (1 - c)
    text(im, (W // 2, 790 + y), "IS WAITING", F(FONT_B, 190), RED, c)
    e = prog(t, 1.5, 2.0)
    text(im, (W // 2, 990), "6 CJ McCOLLUM PIECES PINNED = 1 REWARD PACK", F(FONT_M, 36), WHITE, e)
    return finish(im, t, dur)

def pack_card(im, cx, cy, w, h, alpha, tear=0.0, shake=0.0):
    # a sealed sample pack (no number), torn from the top by `tear` (0..1)
    ox = int(math.sin(shake * 40) * 10 * shake)
    x0, y0 = cx - w // 2 + ox, cy - h // 2
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    rrect(layer, (x0, y0, x0 + w, y0 + h), 28, (24, 24, 28), alpha, outline=RED, width=6)
    d = ImageDraw.Draw(layer)
    d.rectangle((x0 + 6, y0 + h - 120, x0 + w - 6, y0 + h - 70), fill=RED + (int(255 * alpha),))
    lg = LOGO.resize((240, 240), Image.LANCZOS)
    lg.putalpha(lg.getchannel("A").point(lambda v: int(v * alpha)))
    layer.alpha_composite(lg, (x0 + w // 2 - 120, y0 + 90))
    text(layer, (x0 + w // 2, y0 + 400), "BLAZERS LEGENDS: 3J", F(FONT_B, 54), WHITE, alpha)
    text(layer, (x0 + w // 2, y0 + 455), "REWARD PACK", F(FONT_B, 44), GREY, alpha)
    text(layer, (x0 + w // 2, y0 + h - 95), "SAMPLE PACK", F(FONT_M, 30), WHITE, alpha)
    if tear > 0:
        # split the top strip off and fly it up
        strip_h = 80
        top = layer.crop((0, y0, W, y0 + strip_h))
        d.rectangle((0, y0 - 10, W, y0 + strip_h), fill=(0, 0, 0, 0))
        body = layer
        out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        out.alpha_composite(body)
        dy = int(-420 * tear)
        top.putalpha(top.getchannel("A").point(lambda v: int(v * (1 - tear))))
        out.alpha_composite(top, (0, y0 + dy))
        layer = out
    im.alpha_composite(layer)

def slot_card(im, cx, cy, label, line1, line2, alpha, big_q=False):
    w, h = 400, 540
    x0, y0 = cx - w // 2, cy - h // 2
    rrect(im, (x0, y0, x0 + w, y0 + h), 24, (30, 30, 34), alpha, outline=RED if big_q else (90, 90, 96), width=5)
    text(im, (cx, y0 + 50), label, F(FONT_M, 30), RED if big_q else GREY, alpha)
    if big_q:
        text(im, (cx, cy + 10), "?", F(FONT_B, 260), RED, alpha)
    else:
        lg = LOGO.resize((140, 140), Image.LANCZOS)
        lg.putalpha(lg.getchannel("A").point(lambda v: int(v * alpha * 0.9)))
        im.alpha_composite(lg, (cx - 70, cy - 110))
    text(im, (cx, y0 + h - 110), line1, F(FONT_B, 50), WHITE, alpha)
    text(im, (cx, y0 + h - 60), line2, F(FONT_B, 50), WHITE, alpha)

def s_pack(t, dur):
    im = base(t, dur)
    pa = prog(t, 0.1, 0.6)
    shake = max(0.0, min(1.0, (t - 0.9) / 0.6)) if t < 1.5 else 0.0
    tear = prog(t, 1.5, 2.1)
    fade_pack = 1 - prog(t, 2.0, 2.4)
    if fade_pack > 0:
        pack_card(im, W // 2, 720, 560, 780, pa * fade_pack, tear=tear, shake=shake)
    a1 = prog(t, 2.2, 2.7); y1 = int(120 * (1 - a1))
    if a1 > 0:
        slot_card(im, W // 2 - 220, 730 + y1, "SLOT 1", "BLAZERS", "FLOOR MOMENT", a1)
    a2 = prog(t, 2.6, 3.1); y2 = int(120 * (1 - a2))
    if a2 > 0:
        slot_card(im, W // 2 + 220, 730 + y2, "SLOT 2", "THE", "CHASER", a2, big_q=True)
    return finish(im, t, dur)

POOL = [
    ("CJ McCOLLUM", "S2 HOLO ICON /99"),
    ("ANFERNEE SIMONS", "S2 THROWDOWNS"),
    ("DENI AVDIJA", "2024-25 FRESH THREADS"),
    ("TERRY PORTER", "S4 THE TOUR"),
    ("CJ McCOLLUM", "S3 METALLIC GOLD LE"),
]
def s_pool(t, dur):
    im = base(t, dur)
    a = prog(t, 0.1, 0.6)
    text(im, (W // 2, 320), "SLOT 2 · THE CHASER", F(FONT_M, 40), RED, a)
    text(im, (W // 2, 410), "IN THE POOL", F(FONT_B, 120), WHITE, a)
    for i, (p, s) in enumerate(POOL):
        b = prog(t, 0.6 + i * 0.35, 1.1 + i * 0.35)
        if b <= 0:
            continue
        y = 540 + i * 135
        x = int(-60 * (1 - b))
        rrect(im, (110 + x, y, W - 110 + x, y + 112), 18, (28, 28, 32), b, outline=(70, 70, 76), width=3)
        ImageDraw.Draw(im).rectangle((110 + x, y + 10, 122 + x, y + 102), fill=RED + (int(255 * b),))
        text(im, (150 + x, y + 38), p, F(FONT_B, 54), WHITE, b, anchor="lm")
        text(im, (150 + x, y + 84), s, F(FONT_M, 32), GREY, b, anchor="lm")
    return finish(im, t, dur)

def s_claim(t, dur):
    im = base(t, dur)
    a = prog(t, 0.2, 0.8); y = 40 * (1 - a)
    text(im, (W // 2, 520 + y), "ONE CLICK", F(FONT_B, 200), WHITE, a)
    b = prog(t, 0.5, 1.1); y = 40 * (1 - b)
    text(im, (W // 2, 710 + y), "TO CLAIM", F(FONT_B, 200), RED, b)
    c = prog(t, 1.2, 1.7)
    text(im, (W // 2, 900), "LANDS IN YOUR TOP SHOT WALLET", F(FONT_M, 42), WHITE, c)
    text(im, (W // 2, 960), "WITHIN SECONDS", F(FONT_M, 42), WHITE, c)
    return finish(im, t, dur)

def s_cta(t, dur):
    im = base(t, dur, logo=False)
    a = prog(t, 0.1, 0.7)
    s = 0.85 + 0.15 * a
    lg = LOGO.resize((int(380 * s), int(380 * s)), Image.LANCZOS)
    lg.putalpha(lg.getchannel("A").point(lambda v: int(v * a)))
    im.alpha_composite(lg, (W // 2 - lg.width // 2, 330 - lg.height // 2 + 60))
    b = prog(t, 0.6, 1.1)
    pulse = 1 + 0.03 * math.sin(max(0, t - 1.1) * 6) * (t > 1.1)
    bw, bh = int(720 * pulse), int(150 * pulse)
    rrect(im, (W // 2 - bw // 2, 760 - bh // 2, W // 2 + bw // 2, 760 + bh // 2), 26, RED, b)
    text(im, (W // 2, 760), "CLAIM YOUR PACK", F(FONT_B, 96), WHITE, b)
    c = prog(t, 1.0, 1.5)
    text(im, (W // 2, 920), "rippackscity.com", F(FONT_M, 46), WHITE, c)
    text(im, (W // 2, 990), "#RipCity", F(FONT_B, 70), RED, c)
    return finish(im, t, dur, fout=0.6)

SCENES = [("01_title", s_title, 3.6), ("02_waiting", s_waiting, 3.4), ("03_pack", s_pack, 4.6),
          ("04_pool", s_pool, 5.2), ("05_claim", s_claim, 3.2), ("06_cta", s_cta, 4.0)]

def render(name, fn, dur):
    n = int(round(dur * FPS))
    tmp = f"{OUT}/{name}.tmp.mp4"
    p = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                          "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-crf", "18",
                          "-preset", "veryfast", "-pix_fmt", "yuv420p", tmp], stdin=subprocess.PIPE)
    for i in range(n):
        p.stdin.write(fn(i / FPS, dur).tobytes())
    p.stdin.close()
    if p.wait() == 0:
        os.replace(tmp, f"{OUT}/{name}.mp4")

if __name__ == "__main__":
    if sys.argv[1] == "stills":
        for name, fn, dur in SCENES:
            fn(dur - 0.5, dur).save(f"/home/claude/vid/still_{name}.png")
    else:
        for name, fn, dur in SCENES:
            render(name, fn, dur)
