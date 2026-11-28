"""Музыка и звуки для ролика: всё синтезируется кодом (numpy), чужих семплов и прав нет.

    python3 tools/sound.py reels/<слаг>.cues.json reels/out/<слаг>.wav
    (tools/render_reel.cjs вызывает его сам, если рядом с роликом лежит <слаг>.cues.json)

cues.json:
    {"dur": 15,
     "music": {"style": "groove", "bpm": 112, "key": "F",
               "sections": [{"t": 0, "name": "intro"}, {"t": 2, "name": "drop"}, {"t": 12, "name": "outro"}]},
     "sfx": [{"type": "whoosh", "t": 1.9}, {"type": "pop", "t": 2.4}]}

Стили с секциями, темпом (bpm) и тональностью (key: F, D, A, C, G):
    groove (ровный бит), halftime (медленный, тяжёлый), pulse (быстрый, энергичный),
    cinematic (без барабанов, большие удары), bounce (пружинистый).
Стили из tools/music2.py (свой темп и тональность, из секций работает только silence):
    lofi, piano, guitar, marimba, corporate, house, synthwave, trap, cinematic2.
Без музыки, только звуки: "style": "none".
Свой трек (с правами на рекламу) вместо синтеза: "music": {"file": "reels/media/trek.mp3", "volume": 1.0}
Голос владельца поверх музыки (музыка под голосом тише): "voice": {"file": "reels/media/golos.m4a", "t": 0.3, "volume": 1.0}
Пути к файлам считаются от корня проекта.
Секции: intro (приглушённое вступление), groove (полный бит), build (затишье и нарастание),
    drop (удар и полный бит), outro (мягкий финал), silence (музыка молчит, слышны только звуки).
Звуки (sfx): hit, impact, whoosh, riser, pop, click, soft, tick, ping, stamp, type, marker, unlock,
    boom, error, heart, drone. У whoosh и riser можно задать "dur".
"""
import json, sys, wave
import numpy as np

SR = 48000
rng = np.random.default_rng(7)


# ---------------- базовые блоки ----------------
def t_(sec): return np.arange(int(sec * SR)) / SR
def hz(m): return 440.0 * 2 ** ((m - 69) / 12)
def env_exp(n, dec): return np.exp(-np.arange(n) / SR * dec)
def fade(x, a=.003, r=.02):
    n = len(x); a = min(int(a * SR), n); r = min(int(r * SR), n)
    if a: x[:a] *= np.linspace(0, 1, a)
    if r: x[-r:] *= np.linspace(1, 0, r)
    return x

def fft_filter(x, lo=None, hi=None, order=2):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR) + 1e-9
    h = np.ones_like(f)
    if hi: h *= 1 / np.sqrt(1 + (f / hi) ** (2 * order))
    if lo: h *= 1 - 1 / np.sqrt(1 + (f / lo) ** (2 * order))
    return np.fft.irfft(X * h, len(x))

def sweep_lp(x, f0, f1, block=256):
    """Фильтр с плавающей частотой среза (одноплюсный каскад ×2), для свистов и нарастаний."""
    y = np.zeros_like(x); z1 = z2 = 0.0; n = len(x)
    for i in range(0, n, block):
        k = i / max(1, n - 1); fc = f0 * (f1 / f0) ** k
        a = 1 - np.exp(-2 * np.pi * fc / SR)
        seg = x[i:i + block]; out = np.empty_like(seg)
        for j, v in enumerate(seg):
            z1 += a * (v - z1); z2 += a * (z1 - z2); out[j] = z2
        y[i:i + block] = out
    return y

def stereo(x, pan=0.0, width=0.0):
    l = x * np.sqrt((1 - pan) / 2) * np.sqrt(2); r = x * np.sqrt((1 + pan) / 2) * np.sqrt(2)
    if width:
        d = int(width * SR / 1000); r = np.concatenate([np.zeros(d), r[:-d]]) if d else r
    return np.stack([l, r], 1)

def reverb_ir(sec=1.6, dec=3.2, bright=6000):
    n = int(sec * SR); e = env_exp(n, dec)
    L = fft_filter(rng.standard_normal(n), lo=200, hi=bright) * e
    R = fft_filter(rng.standard_normal(n), lo=200, hi=bright) * e
    pre = int(.012 * SR)
    L = np.concatenate([np.zeros(pre), L]); R = np.concatenate([np.zeros(pre), R])
    return np.stack([L, R], 1) / np.sqrt(np.sum(L ** 2))

def convolve(x, ir):
    n = len(x) + len(ir) - 1; N = 1 << (n - 1).bit_length()
    out = np.zeros((n, 2))
    for c in range(2):
        out[:, c] = np.fft.irfft(np.fft.rfft(x[:, c], N) * np.fft.rfft(ir[:, c], N), N)[:n]
    return out

class Bus:
    def __init__(self, dur):
        self.n = int(dur * SR) + SR * 2; self.buf = np.zeros((self.n, 2))
    def add(self, sig, t, gain=1.0):
        if sig.ndim == 1: sig = stereo(sig)
        s = int(t * SR)
        if s < 0: sig = sig[-s:]; s = 0
        e = min(self.n, s + len(sig))
        if e > s: self.buf[s:e] += sig[:e - s] * gain


# ---------------- SFX ----------------
def sfx_hit(strength=1.0):
    t = t_(.5)
    body = np.sin(2 * np.pi * np.cumsum(90 + 260 * np.exp(-t * 40)) / SR) * env_exp(len(t), 11)
    click = fft_filter(rng.standard_normal(len(t)), lo=1500, hi=9000) * env_exp(len(t), 90)
    return fade((body * .9 + click * .35) * strength, .001, .05)

def sfx_impact():
    t = t_(1.6)
    sub = np.sin(2 * np.pi * np.cumsum(38 + 120 * np.exp(-t * 9)) / SR) * env_exp(len(t), 2.6)
    noise = fft_filter(rng.standard_normal(len(t)), hi=2500) * env_exp(len(t), 7)
    crack = fft_filter(rng.standard_normal(len(t)), lo=2000) * env_exp(len(t), 45)
    return fade(np.tanh((sub * 1.3 + noise * .5 + crack * .3) * 1.4) * .85, .001, .2)

def sfx_stamp():
    t = t_(1.2)
    thud = np.sin(2 * np.pi * np.cumsum(55 + 180 * np.exp(-t * 25)) / SR) * env_exp(len(t), 6)
    slap = fft_filter(rng.standard_normal(len(t)), lo=300, hi=5000) * env_exp(len(t), 30)
    return fade(np.tanh((thud * 1.2 + slap * .8) * 1.6) * .9, .001, .15)

def sfx_whoosh(d=.55, up=True):
    n = int(d * SR); x = rng.standard_normal(n)
    k = np.linspace(0, 1, n); shape = np.sin(np.pi * k) ** 1.6
    f0, f1 = (500, 6000) if up else (6000, 500)
    y = sweep_lp(x, f0, f1) * shape
    return fade(y / (np.max(np.abs(y)) + 1e-9) * .55, .01, .05)

def sfx_riser(d=2.0):
    t = t_(d); k = t / d
    noise = sweep_lp(rng.standard_normal(len(t)), 300, 9000) * k ** 2
    f = 110 * 2 ** (k * 2.5)
    tone = np.sin(2 * np.pi * np.cumsum(f) / SR) + .5 * np.sin(2 * np.pi * np.cumsum(f * 1.5) / SR)
    y = noise * .6 + tone * .18 * k ** 2
    return fade(y / (np.max(np.abs(y)) + 1e-9) * .5, .05, .01)

def sfx_pop():
    t = t_(.25); f = 600 + 900 * np.exp(-t * 60)
    return fade(np.sin(2 * np.pi * np.cumsum(f) / SR) * env_exp(len(t), 28) * .5, .001, .03)

def sfx_click():
    t = t_(.08)
    return fade((np.sin(2 * np.pi * 2400 * t) * .4 + fft_filter(rng.standard_normal(len(t)), lo=3000) * .3) * env_exp(len(t), 120), .0005, .01)

def sfx_soft():
    t = t_(.5)
    return fade((np.sin(2 * np.pi * hz(84) * t) + .3 * np.sin(2 * np.pi * hz(91) * t)) * env_exp(len(t), 9) * .18, .002, .05)

def sfx_tick(gain=1.0):
    t = t_(.05)
    return fade(np.sin(2 * np.pi * 3200 * t) * env_exp(len(t), 160) * .22 * gain, .0005, .005)

def sfx_ping():
    t = t_(1.0)
    a = np.sin(2 * np.pi * hz(88) * t) * env_exp(len(t), 5)
    b = np.sin(2 * np.pi * hz(93) * t) * env_exp(len(t), 5) * (t > .11)
    return fade((a + b) * .22, .002, .1)

def sfx_type():
    t = t_(.04)
    return fade(fft_filter(rng.standard_normal(len(t)), lo=1800, hi=5000) * env_exp(len(t), 150) * .35, .0005, .005)

def sfx_marker():
    t = t_(.38); n = fft_filter(rng.standard_normal(len(t)), lo=1500, hi=6000)
    flutter = .6 + .4 * np.sin(2 * np.pi * 38 * t) ** 2
    return fade(n * flutter * np.clip(np.sin(np.pi * t / t[-1]), 0, None) ** .5 * .35, .005, .03)

def sfx_unlock():
    out = np.zeros(int(.5 * SR))
    for o, f in ((0, 3400), (.12, 2600)):
        t = t_(.08); c = (np.sin(2 * np.pi * f * t) * .5 + fft_filter(rng.standard_normal(len(t)), lo=2500) * .4) * env_exp(len(t), 90)
        s = int(o * SR); out[s:s + len(c)] += c
    return fade(out * .6, .0005, .05)

def sfx_boom():
    return sfx_impact() * 1.1

def sfx_error():
    """Отказ/ошибка: два коротких низких «бзз»."""
    out = np.zeros(int(.45 * SR))
    for o in (0, .17):
        t = t_(.13); x = np.sign(np.sin(2 * np.pi * 140 * t)) * .5 + np.sin(2 * np.pi * 280 * t) * .5
        c = fade(fft_filter(x, hi=1800) * .3, .003, .02); s = int(o * SR); out[s:s + len(c)] += c
    return out

def sfx_heart():
    """Сердцебиение: двойной глухой удар."""
    out = np.zeros(int(.6 * SR))
    for o, g in ((0, 1.0), (.2, .7)):
        t = t_(.25); x = np.sin(2 * np.pi * np.cumsum(38 + 30 * np.exp(-t * 30)) / SR) * env_exp(len(t), 14) * g
        s = int(o * SR); out[s:s + len(x)] += x
    return fade(out * .9, .002, .05)

def sfx_drone(d=3.0):
    """Тревожный гул: низкая квинта с биением и медленным нарастанием."""
    t = t_(d); x = sum(np.sin(2 * np.pi * f * t) for f in (55, 55.7, 82.4)) / 3
    x += fft_filter(rng.standard_normal(len(t)), lo=200, hi=900) * .08
    return fade(x * np.minimum(1, t / (d * .6)) * .35, .2, .4)

SFX = {"hit": lambda o: sfx_hit(), "impact": lambda o: sfx_impact(), "stamp": lambda o: sfx_stamp(),
       "whoosh": lambda o: sfx_whoosh(o.get("dur", .55)), "riser": lambda o: sfx_riser(o.get("dur", 2.0)),
       "pop": lambda o: sfx_pop(), "click": lambda o: sfx_click(), "soft": lambda o: sfx_soft(),
       "tick": lambda o: sfx_tick(o.get("gain", 1.0)), "ping": lambda o: sfx_ping(),
       "type": lambda o: sfx_type(), "marker": lambda o: sfx_marker(), "unlock": lambda o: sfx_unlock(), "boom": lambda o: sfx_boom(),
       "error": lambda o: sfx_error(), "heart": lambda o: sfx_heart(), "drone": lambda o: sfx_drone(o.get("dur", 3.0))}
SFX_GAIN = {"hit": .8, "impact": 1.0, "stamp": 1.0, "whoosh": .55, "riser": 1.0, "pop": .55, "click": .5, "soft": .6, "tick": .55, "ping": .7, "type": .5, "marker": .7, "unlock": .8, "boom": 1.0, "error": .7, "heart": 1.0, "drone": .9}
REVERB_SEND = {"hit": .25, "impact": .35, "stamp": .3, "whoosh": .2, "pop": .25, "soft": .5, "ping": .45, "riser": .15}
DUCK = {"hit": .35, "impact": .6, "stamp": .7, "whoosh": .2, "boom": .6, "error": .4}   # насколько приглушать музыку


# ---------------- музыка ----------------
KEYS = {"F": 41, "D": 38, "A": 45, "C": 36, "G": 43}

STYLES = {
    # kick: позиции бочки в долях такта; clap: доли хлопка; hats: сколько хэтов на долю; arp: шаг арпеджио (доли) или 0
    "groove":    dict(kick=[0, 1, 2, 3], clap=[1, 3], hats=2, arp=.5, pad_hi=1400, bass_div=.5, tom=False),
    "halftime":  dict(kick=[0, 2.5], clap=[2], hats=2, arp=0, pad_hi=900, bass_div=1, tom=False),
    "pulse":     dict(kick=[0, 1, 2, 3], clap=[1, 3], hats=4, arp=.25, pad_hi=2200, bass_div=.25, tom=False),
    "cinematic": dict(kick=[], clap=[], hats=0, arp=1, pad_hi=1800, bass_div=2, tom=True),
    "bounce":    dict(kick=[0, .75, 2, 2.5], clap=[1, 3], hats=4, arp=.5, pad_hi=1600, bass_div=.5, tom=False),
}


def music(dur, sections, bpm=120, key="F", style="groove"):
    beat = 60 / bpm; bar = beat * 4; S = STYLES[style]
    root = KEYS[key]
    # i – VI – III – VII (минор, «серьёзно и уверенно»)
    prog = [[0, 3, 7, 10], [-4, 0, 3, 7], [3, 7, 10, 14], [-2, 2, 5, 10]]
    drums = Bus(dur); bass = Bus(dur); pad = Bus(dur); arp = Bus(dur)

    def sec_at(t):
        name = "groove"
        for s in sections:
            if t + 1e-6 >= s["t"]: name = s["name"]
        return name

    kick_times = []
    def kick(t0, g=.9):
        tt = t_(.45); k = np.sin(2 * np.pi * np.cumsum(46 + 110 * np.exp(-tt * 34)) / SR) * env_exp(len(tt), 7.5)
        k += fft_filter(rng.standard_normal(len(tt)), lo=2500) * env_exp(len(tt), 140) * .15
        drums.add(fade(k * g, .0005, .05), t0); kick_times.append(t0)
    def clap(t0, g=.9):
        tt = t_(.35); n = fft_filter(rng.standard_normal(len(tt)), lo=900, hi=6000)
        e = sum(np.exp(-np.clip(tt - o, 0, None) * 70) * (tt >= o) for o in (0, .011, .022)) + np.exp(-tt * 16) * .5
        drums.add(stereo(fade(n * e * .32), .0, 4), t0, g)
    def hat(t0, g=.16, pan=.3):
        tt = t_(.06); hh = fft_filter(rng.standard_normal(len(tt)), lo=7500) * env_exp(len(tt), 90) * g
        drums.add(stereo(hh, pan), t0)
    def tom(t0, f=70, g=.8):
        tt = t_(.9); x = np.sin(2 * np.pi * np.cumsum(f + 60 * np.exp(-tt * 18)) / SR) * env_exp(len(tt), 4.5)
        x += fft_filter(rng.standard_normal(len(tt)), hi=1200) * env_exp(len(tt), 20) * .3
        drums.add(stereo(fade(x * g, .001, .1), 0, 8), t0); kick_times.append(t0)
    for bi in range(int(dur / bar) + 2):
        t0 = bi * bar; s_ = sec_at(t0)
        full = s_ in ("groove", "drop", "outro")
        if full:
            for k in S["kick"]: kick(t0 + k * beat)
            for c in S["clap"]: clap(t0 + c * beat, .9 if s_ != "outro" else .6)
            if S["hats"]:
                for q in range(4 * S["hats"]):
                    if S["hats"] == 2 and q % 2 == 0: continue
                    hat(t0 + q * beat / S["hats"], .16 if S["hats"] == 2 else (.12 if q % 2 else .07))
            if S["tom"]:
                tom(t0, 62, .9); tom(t0 + 2.5 * beat, 74, .6); tom(t0 + 3.5 * beat, 86, .45)
        if s_ == "build":
            for q in range(16): hat(t0 + q * beat / 4, .1, -.2)
    # аккорды и бас по тактам
    for b in range(int(dur / bar) + 1):
        t0 = b * bar; ch = prog[b % 4]; s = sec_at(t0)
        tt = t_(bar * 1.15); sig = np.zeros(len(tt))
        for j, iv in enumerate(ch):
            f = hz(root + 24 + iv)
            for det in (-.08, .08):
                ph = 2 * np.pi * f * (1 + det / 100) * tt
                sig += sum(np.sin(ph * h) / h for h in range(1, 7)) * .5
        sig = fft_filter(sig, hi=S["pad_hi"] if s != "intro" else 700) * np.minimum(1, tt / .35) * np.minimum(1, (tt[-1] - tt) / .4)
        pad.add(stereo(sig * .035, -.15, 14), t0)
        # бас восьмыми
        nq = int(4 / S["bass_div"])
        for q in range(nq):
            tq = t0 + q * beat * S["bass_div"]
            if sec_at(tq) in ("intro", "build") and (q * S["bass_div"]) % 2: continue
            tt = t_(beat * S["bass_div"] * .9); f = hz(root + ch[0] - (12 if ch[0] > 0 else 0))
            bs = np.tanh(np.sin(2 * np.pi * f * tt) * 1.6 + .3 * np.sin(2 * np.pi * 2 * f * tt)) * env_exp(len(tt), 3)
            bass.add(fade(bs * .3, .004, .03), tq)
        # арпеджио шестнадцатыми (в groove/drop)
        if s in ("groove", "drop") and S["arp"]:
            pat = [0, 2, 1, 3, 2, 1, 3, 2]
            for q in range(int(4 / S["arp"])):
                tq = t0 + q * beat * S["arp"]; f = hz(root + 48 + ch[pat[q % 8]])
                tt = t_(.4); x = sum(np.sin(2 * np.pi * f * h * tt) / h for h in (1, 3, 5)) * env_exp(len(tt), 11)
                arp.add(stereo(fade(fft_filter(x, hi=3500) * .05, .002, .05), .35 * (1 if q % 2 else -1)), tq)
    # дилэй на арпеджио
    d = int(beat * .75 * SR); arp.buf[d:] += arp.buf[:-d] * .35
    # сайдчейн: бас и пэд «качаются» от бочки
    pump = np.ones(drums.n)
    for kt in kick_times:
        s = int(kt * SR); L = int(beat * SR * .9); e = min(drums.n, s + L)
        pump[s:e] = np.minimum(pump[s:e], 1 - .6 * np.exp(-np.arange(e - s) / SR * 9))
    mix = drums.buf * 1.0 + bass.buf * pump[:, None] + pad.buf * pump[:, None] * .9 + arp.buf
    # вступление: всё приглушено фильтром
    for s in sections:
        if s["name"] == "intro":
            nxt = [x["t"] for x in sections if x["t"] > s["t"]]; e = int((nxt[0] if nxt else dur) * SR)
            a = int(s["t"] * SR)
            for c in range(2): mix[a:e, c] = fft_filter(mix[a:e, c], hi=600)
        if s["name"] == "silence":
            nxt = [x["t"] for x in sections if x["t"] > s["t"]]; e = int((nxt[0] if nxt else dur) * SR)
            a = int(s["t"] * SR); r = int(.08 * SR)
            mix[a:a + r] *= np.linspace(1, 0, r)[:, None]; mix[a + r:e] = 0
    return mix


# ---------------- сборка ----------------
def master(x, target_rms=.16):
    x = np.nan_to_num(x)
    x = x - x.mean(0)
    x *= target_rms / (np.sqrt(np.mean(x ** 2)) + 1e-9)
    return .95 * np.tanh(x / .95)

MUSIC2 = {"lofi", "piano", "guitar", "marimba", "corporate", "house", "synthwave", "trap", "cinematic2"}

def music2(dur, sections, style):
    """Подложка из tools/music2.py: свой темп и тональность у каждого стиля."""
    import os, subprocess, tempfile
    tmp = tempfile.mktemp(suffix=".wav")
    here = os.path.dirname(os.path.abspath(__file__))
    subprocess.run([sys.executable, os.path.join(here, "music2.py"), tmp, str(dur + .1),
                    "cinematic" if style == "cinematic2" else style, "", "", ""], check=True, capture_output=True)
    with wave.open(tmp) as w:
        sr = w.getframerate(); raw = np.frombuffer(w.readframes(w.getnframes()), np.int16).reshape(-1, 2) / 32768
    os.remove(tmp)
    n = int(dur * SR); src = np.arange(len(raw)) / sr; dst = np.arange(n) / SR
    m = np.stack([np.interp(dst, src, raw[:, c]) for c in range(2)], 1)
    m *= .22 / (np.sqrt(np.mean(m ** 2)) + 1e-9)
    return silence_sections(m, sections, dur)

def load_audio(path):
    """Любой аудиофайл (mp3, m4a, wav…) → массив (n, 2) с частотой SR, через ffmpeg."""
    import os, subprocess
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    full = path if os.path.isabs(path) else os.path.join(root, path)
    if not os.path.exists(full): sys.exit("Нет файла " + path)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", full, "-f", "s16le", "-ac", "2", "-ar", str(SR), "-"], check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.int16).reshape(-1, 2) / 32768

def silence_sections(m, sections, dur):
    for s in sections:
        if s["name"] == "silence":
            nxt = [x["t"] for x in sections if x["t"] > s["t"]]; e = int((nxt[0] if nxt else dur) * SR)
            a = int(s["t"] * SR); r = int(.08 * SR)
            m[a:a + r] *= np.linspace(1, 0, r)[:, None]; m[a + r:e] = 0
    return m

def build(cues_path, out_path, key="F"):
    meta = json.load(open(cues_path)); dur = meta["dur"]
    mu = meta.get("music") or {}
    secs = mu.get("sections") or [{"t": 0, "name": "groove"}]
    style = mu.get("style", "groove")
    n_all = int(dur * SR)
    if mu.get("file"):
        tr = load_audio(mu["file"])
        reps = int(np.ceil(n_all / max(1, len(tr))))
        m = np.concatenate([tr] * reps)[:n_all].copy()
        m *= .22 * mu.get("volume", 1.0) / (np.sqrt(np.mean(m ** 2)) + 1e-9)
        m = silence_sections(m, secs, dur); style = mu["file"]
    elif style == "none": m = np.zeros((n_all, 2))
    elif style in MUSIC2: m = music2(dur, secs, style)
    elif style in STYLES: m = music(dur, secs, mu.get("bpm", 120), mu.get("key", key), style)
    else: sys.exit("Нет стиля " + style + ". Есть: " + ", ".join(list(STYLES) + sorted(MUSIC2) + ["none"]))
    vo = meta.get("voice")
    if vo:
        v = load_audio(vo["file"]) * vo.get("volume", 1.0)
        v *= .25 / (np.sqrt(np.mean(v[np.abs(v).max(1) > .01] ** 2)) + 1e-9) if np.any(np.abs(v) > .01) else 1
        a = int(vo.get("t", 0) * SR); v = v[:max(0, n_all - a)]
        voice = np.zeros((n_all, 2)); voice[a:a + len(v)] = v
        # музыка под голосом тише: огибающая голоса, сглаженная на 0,3 с
        env = np.convolve(np.abs(voice).max(1), np.ones(int(.3 * SR)) / (.3 * SR), mode="same")
        m = m[:n_all] * (1 - .6 * np.clip(env / (env.max() + 1e-9) * 3, 0, 1))[:, None]
    fx = Bus(dur); send = Bus(dur); duck = np.ones(fx.n)
    for c in meta.get("sfx", []):
        typ = c["type"]
        if typ not in SFX: continue
        sig = SFX[typ](c) * SFX_GAIN[typ]
        st = stereo(sig, 0.0, 6 if typ in ("whoosh", "riser") else 0)
        fx.add(st, c["t"]); send.add(st, c["t"], REVERB_SEND.get(typ, .15))
        if typ in DUCK:
            s = int(c["t"] * SR); L = int(.6 * SR); e = min(fx.n, s + L)
            duck[s:e] = np.minimum(duck[s:e], 1 - DUCK[typ] * np.exp(-np.arange(e - s) / SR * 5))
    wet = convolve(send.buf, reverb_ir())[:fx.n]
    n = min(len(m), fx.n)
    mix = m[:n] * duck[:n, None] * .55 + fx.buf[:n] + wet[:n] * .5
    if vo: mix += voice[:n] * 1.6
    mix = mix[:int((dur + .05) * SR)]
    k = int(.8 * SR); mix[-k:] *= np.linspace(1, 0, k)[:, None] ** 1.5
    mix = master(mix)
    with wave.open(out_path, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((mix * 32767).astype(np.int16).tobytes())
    print("ok", out_path, round(dur, 2), "s,", style + ",", len(meta.get("sfx", [])), "sfx")


if __name__ == "__main__":
    a = sys.argv[1:]
    key = a[a.index("--key") + 1] if "--key" in a else "F"
    build(a[0], a[1], key)
