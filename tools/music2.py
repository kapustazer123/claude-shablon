"""Фоновая музыка в разных стилях (синтез numpy, без чужих семплов и прав).
Обычно вызывается из tools/sound.py, когда в cues.json стиль из этого списка.
    python3 tools/music2.py out.wav <секунды> <стиль> "" "" ""
Стили: corporate | lofi | cinematic | house | piano | marimba | trap | synthwave | guitar
"""
import sys, wave
import numpy as np

SR = 44100
out, dur, style = sys.argv[1], float(sys.argv[2]), sys.argv[3]
cuts = [tuple(map(float, x.split(":"))) for x in sys.argv[4].split(",")] if len(sys.argv) > 4 and sys.argv[4] else []
ticks = [float(x) for x in sys.argv[5].split(",")] if len(sys.argv) > 5 and sys.argv[5] else []
pings = [float(x) for x in sys.argv[6].split(",")] if len(sys.argv) > 6 and sys.argv[6] else []
rng = np.random.default_rng(abs(hash(style)) % 1000)
N = int(SR * dur)
L = np.zeros(N); R = np.zeros(N)

def hz(m): return 440 * 2 ** ((m - 69) / 12)
def tt(sec): return np.arange(int(sec * SR)) / SR
def env(n, a, r):
    e = np.ones(n); a = min(int(a * SR), n); r = min(int(r * SR), n)
    if a: e[:a] = np.linspace(0, 1, a)
    if r: e[-r:] *= np.linspace(1, 0, r) ** 2
    return e
def add(sig, start, pan=0.5, g=1.0):
    s = int(start * SR)
    if s >= N or s + len(sig) <= 0: return
    if s < 0: sig = sig[-s:]; s = 0
    e = min(N, s + len(sig))
    L[s:e] += sig[: e - s] * g * (1 - pan) * 2 ** .5 * .75
    R[s:e] += sig[: e - s] * g * pan * 2 ** .5 * .75
def lowpass(x, fc, q=0):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    h = 1 / np.sqrt(1 + (f / fc) ** 4)
    if q: h *= 1 + q * np.exp(-((f - fc) / (fc * .25)) ** 2)
    return np.fft.irfft(X * h, len(x))
def highpass(x, fc):
    X = np.fft.rfft(x); f = np.fft.rfftfreq(len(x), 1 / SR)
    return np.fft.irfft(X * (1 - 1 / np.sqrt(1 + (f / fc) ** 4)), len(x))
def saw(f, t, nh=None):
    nh = nh or max(1, int(9000 / f))
    return sum(np.sin(2 * np.pi * k * f * t) / k for k in range(1, nh + 1)) * .6
def sq(f, t):
    return sum(np.sin(2 * np.pi * k * f * t) / k for k in range(1, int(8000 / f) + 1, 2)) * .8

# ---------- инструменты ----------
def pad(chord, sec, g=.03, bright=.18):
    t = tt(sec); s = np.zeros(len(t))
    for i, m in enumerate(chord):
        for d in (-.1, .1):
            s += np.sin(2 * np.pi * hz(m) * (1 + d / 100) * t + i) + bright * np.sin(2 * np.pi * 2 * hz(m) * t)
    return s * env(len(t), .5, .6) * g
def kick(g=.25, f0=55, f1=90, dec=9):
    t = tt(.4); f = f0 + f1 * np.exp(-t * 32)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * dec) * g
def snare(g=.08, dec=18, tone=190):
    t = tt(.3); n = rng.standard_normal(len(t))
    return (highpass(n, 1500) * np.exp(-t * dec) + .5 * np.sin(2 * np.pi * tone * t) * np.exp(-t * 25)) * g
def clap(g=.07):
    t = tt(.3); n = highpass(rng.standard_normal(len(t)), 1200)
    e = sum(np.exp(-np.clip(t - o, 0, None) * 60) * (t >= o) for o in (0, .012, .024)) + np.exp(-t * 14) * .6
    return n * e * g
def hat(g=.02, dec=60, open_=False):
    t = tt(.35 if open_ else .08); n = highpass(rng.standard_normal(len(t)), 7000)
    return n * np.exp(-t * (12 if open_ else dec)) * g
def pluck(m, g=.05, dec=8, h=.25):
    t = tt(.7); f = hz(m)
    return (np.sin(2 * np.pi * f * t) + h * np.sin(2 * np.pi * 3 * f * t)) * np.exp(-t * dec) * env(len(t), .003, .05) * g
def piano(m, g=.07, sec=2.2):
    t = tt(sec); f = hz(m)
    s = sum(a * np.sin(2 * np.pi * k * f * (1 + .0004 * k * k) * t) * np.exp(-t * (1.6 + k * .9)) for k, a in ((1, 1), (2, .45), (3, .22), (4, .12), (5, .06)))
    return s * env(len(t), .004, .3) * g
def rhodes(m, g=.05, sec=1.6):
    t = tt(sec); f = hz(m)
    s = (np.sin(2 * np.pi * f * t + 1.2 * np.sin(2 * np.pi * f * t) * np.exp(-t * 6))) * np.exp(-t * 1.4)
    return s * (1 + .25 * np.sin(2 * np.pi * 4.5 * t)) * env(len(t), .005, .3) * g
def marimba(m, g=.07):
    t = tt(.8); f = hz(m)
    return (np.sin(2 * np.pi * f * t) * np.exp(-t * 7) + .35 * np.sin(2 * np.pi * 4 * f * t) * np.exp(-t * 30)) * env(len(t), .002, .05) * g
def bell(m, g=.04):
    t = tt(1.4); f = hz(m)
    return (np.sin(2 * np.pi * f * t + 2 * np.sin(2 * np.pi * 3.5 * f * t) * np.exp(-t * 3))) * np.exp(-t * 3) * g
def bass808(m, sec, g=.2, slide_from=None):
    t = tt(sec); f = np.full(len(t), hz(m))
    if slide_from: f = hz(m) + (hz(slide_from) - hz(m)) * np.exp(-t * 18)
    s = np.sin(2 * np.pi * np.cumsum(f) / SR)
    return np.tanh(s * 1.8) * np.exp(-t * 1.2) * env(len(t), .005, .08) * g
def sawnote(m, sec, g=.03, fc=1800, q=1.5, a=.005, r=.08):
    t = tt(sec); s = saw(hz(m), t) + saw(hz(m) * 1.004, t)
    return lowpass(s, fc, q) * env(len(t), a, r) * g
def ks(m, sec=1.5, g=.12, bright=.5):
    """Karplus-Strong гитарная струна (векторизовано по периодам)."""
    P = int(SR / hz(m)); n = int(sec * SR)
    y = np.zeros(n + P + 1); y[:P] = rng.uniform(-1, 1, P)
    y[:P] = lowpass(y[:P], 2000 + 6000 * bright) if P > 32 else y[:P]
    i = P
    while i < n + P:
        j = min(i + P, n + P)
        y[i:j] = .996 * .5 * (y[i - P:j - P] + y[i - P - 1:j - P - 1] if i - P - 1 >= 0 else y[i - P:j - P] * 2)
        i = j
    return y[P:P + n] * env(n, .001, .1) * g

def every(step, start=0.0):
    t = start
    while t < dur: yield t; t += step

# ---------- стили ----------
def corporate():
    bpm = 104; b = 60 / bpm; bar = 4 * b
    ch = [[57, 60, 64, 69], [53, 57, 60, 65], [48, 55, 60, 64], [55, 59, 62, 67]]
    for i, t0 in enumerate(every(bar)): add(pad(ch[i % 4], bar * 1.15), t0)
    pat = [0, 1, 2, 3, 2, 1, 2, 3]
    for i, t0 in enumerate(every(b / 2)):
        add(pluck(ch[int(t0 / bar) % 4][pat[i % 8]] + 12), t0, .5 + .35 * np.sin(i * .7))
    for t0 in every(b, 1.0): add(kick(.18), t0); add(hat(.015), t0 + b / 2, .65)
    for i, t0 in enumerate(every(b)): add(bass808([45, 41, 48, 43][int(t0 / bar) % 4] - 12 + 12, b * .9, .12), t0)

def lofi():
    bpm = 78; b = 60 / bpm; bar = 4 * b; sw = b / 4 * .62
    ch = [[50, 53, 57, 60, 64], [55, 59, 62, 65, 69], [48, 52, 55, 59, 62], [57, 60, 64, 67, 71]]  # Dm9 G13 Cmaj9 Am9
    for i, t0 in enumerate(every(bar)):
        for k, m in enumerate(ch[i % 4]): add(rhodes(m, .028, bar * .95), t0 + k * .018, .4 + k * .05)
        add(bass808(ch[i % 4][0] - 12, b * 1.6, .1), t0); add(bass808(ch[i % 4][0] - 12, b * .8, .07), t0 + b * 2.5)
    for i, t0 in enumerate(every(b / 2)):
        off = sw if i % 2 else 0
        add(hat(.012 + .006 * (i % 2 == 0)), t0 + off * .3, .6)
    for i, t0 in enumerate(every(bar, .0)):
        for x in (0, 2.5): add(kick(.2, 50, 60, 12), t0 + x * b)
        for x in (1, 3): add(snare(.06, 14, 180), t0 + x * b, .45)
    crackle = np.zeros(N); idx = rng.integers(0, N, int(dur * 25)); crackle[idx] = rng.uniform(-.25, .25, len(idx))
    L[:] += crackle * .25; R[:] += np.roll(crackle, 300) * .25
    L[:] = lowpass(L, 5200); R[:] = lowpass(R, 5200)

def cinematic():
    bpm = 92; b = 60 / bpm; bar = 4 * b
    roots = [45, 41, 43, 40]  # A F G E
    for i, t0 in enumerate(every(bar)):
        r = roots[i % 4]
        for m in (r + 12, r + 19, r + 24): add(sawnote(m, bar * 1.1, .007, 1400, 0, .8, .8), t0, .3 + (m % 3) * .2)
        add(kick(.3, 40, 50, 4), t0)  # «литавра»
        add(lowpass(rng.standard_normal(int(.6 * SR)), 300) * np.exp(-tt(.6) * 7) * .5, t0)
    for i, t0 in enumerate(every(b / 2)):
        r = roots[int(t0 / bar) % 4]
        add(sawnote(r if i % 2 == 0 else r + 12, b / 2 * .85, .02, 900, 1.2, .004, .04), t0, .5)
    for t0 in every(b, 2.0): add(hat(.01, 40), t0 + b / 2, .7)
    for i, t0 in enumerate(every(bar * 2, bar)): add(bell(roots[i % 4] + 36, .02), t0, .7)

def house():
    bpm = 122; b = 60 / bpm; bar = 4 * b
    ch = [[57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65], [52, 55, 59, 62]]
    for t0 in every(b, .0): add(kick(.26, 50, 110, 10), t0)
    for t0 in every(b, b / 2): add(hat(.014, 0, True), t0, .62)
    for t0 in every(b / 4): add(hat(.003, 90), t0, .4)
    for t0 in every(2 * b, b): add(clap(.06), t0, .5)
    for i, t0 in enumerate(every(b, b / 2)):
        r = ch[int(t0 / bar) % 4][0] - 24
        add(sawnote(r, b * .4, .05, 500, 2, .003, .05), t0)
    for i, t0 in enumerate(every(bar)):
        for x in (0.5, 1.75, 3.0):
            for m in ch[i % 4]: add(sawnote(m, b * .35, .009, 2600, 1, .003, .06), t0 + x * b, .5)

def piano_s():
    bpm = 70; b = 60 / bpm; bar = 4 * b
    ch = [[48, 55, 60, 64, 67], [45, 52, 57, 60, 64], [41, 48, 53, 57, 60], [43, 50, 55, 59, 62]]
    for i, t0 in enumerate(every(bar)):
        c = ch[i % 4]; add(piano(c[0] - 12, .07, bar), t0, .45)
        for k, x in enumerate([0, .5, 1, 1.5, 2, 2.5, 3, 3.5]):
            add(piano(c[1 + (k * 3) % 4] + 12, .035, 1.8), t0 + x * b, .35 + .3 * (k % 2))
        add(pad(c[1:], bar * 1.1, .012, .05), t0)
    for i, t0 in enumerate(every(bar * 2, bar)): add(piano([79, 76, 77, 74][i % 4], .04, 2.5), t0 + b * 1.5, .6)

def marimba_s():
    bpm = 108; b = 60 / bpm; bar = 4 * b
    ch = [[60, 64, 67, 72], [57, 60, 64, 69], [53, 57, 60, 65], [55, 59, 62, 67]]
    rhythm = [0, .75, 1.5, 2, 2.75, 3.5]
    for i, t0 in enumerate(every(bar)):
        c = ch[i % 4]
        for k, x in enumerate(rhythm): add(marimba(c[k % 4] + (12 if k == 4 else 0), .06), t0 + x * b, .3 + .1 * k)
        add(marimba(c[0] - 12, .09), t0); add(marimba(c[0] - 12, .07), t0 + 2.5 * b)
    for t0 in every(b / 2): add(hat(.012, 35), t0 + .02, .7)  # шейкер
    for t0 in every(b, 1.0): add(kick(.14, 60, 60, 14), t0)
    for t0 in every(bar, b * 3 + 1): add(snare(.03, 30, 400), t0, .35)

def trap():
    bpm = 140; b = 60 / bpm; bar = 4 * b
    roots = [42, 42, 45, 40]
    for i, t0 in enumerate(every(bar)):
        r = roots[i % 4]
        add(bass808(r - 12, b * 1.4, .22, r - 7), t0); add(bass808(r - 12, b * .9, .16), t0 + b * 1.75); add(bass808(r - 12 + 3, b, .16), t0 + b * 2.75)
        add(kick(.2, 50, 70, 10), t0); add(kick(.16, 50, 70, 10), t0 + b * 1.75)
        add(clap(.07), t0 + b * 2, .5)
        for k, m in enumerate([r + 31, r + 34, r + 36, r + 34]): add(bell(m, .02), t0 + k * b, .65)
    for i, t0 in enumerate(every(b / 2)):
        add(hat(.014, 70), t0, .6)
        if i % 8 == 7: [add(hat(.01, 90), t0 + k * b / 8, .6) for k in range(1, 4)]
    add(pad([66, 69, 73], dur, .008, 0), 0)

def synthwave():
    bpm = 100; b = 60 / bpm; bar = 4 * b
    ch = [[45, 52, 57, 60, 64], [41, 48, 53, 57, 60], [48, 55, 60, 64, 67], [43, 50, 55, 59, 62]]
    for i, t0 in enumerate(every(b / 2)):
        c = ch[int(t0 / bar) % 4]; add(sawnote(c[0] - 12 + 12 * (i % 2 == 1), b / 2 * .9, .035, 700, 1.5, .003, .04), t0)
    arp = [1, 2, 3, 4, 3, 2]
    for i, t0 in enumerate(every(b / 4)):
        c = ch[int(t0 / bar) % 4]; add(sawnote(c[arp[i % 6]] + 12, b / 4 * .8, .012, 3000, 2, .002, .03), t0, .5 + .3 * np.sin(i * .5))
    for i, t0 in enumerate(every(bar)): add(pad(ch[i % 4][1:], bar * 1.1, .016, .4), t0)
    for t0 in every(b): add(kick(.22, 50, 90, 9), t0)
    for t0 in every(2 * b, b): add(lowpass(snare(.06, 9, 200), 6000), t0, .5)

def guitar():
    bpm = 96; b = 60 / bpm; bar = 4 * b
    ch = [[43, 47, 50, 55, 59, 67], [40, 47, 52, 55, 59, 64], [36, 43, 48, 52, 55, 64], [38, 45, 50, 54, 57, 62]]  # G Em C D
    strum = [(0, 1, .12), (1, .7, .09), (1.5, -1, .07), (2.5, -1, .07), (3, 1, .09), (3.5, -1, .06)]
    for i, t0 in enumerate(every(bar)):
        c = ch[i % 4]
        for x, d, g in strum:
            notes = c if d > 0 else c[::-1][:4]
            for k, m in enumerate(notes): add(ks(m, 1.3, g * .6, .4), t0 + x * b + k * .012, .35 + .05 * k)
    for t0 in every(b): add(kick(.13, 55, 50, 16), t0)
    for t0 in every(2 * b, b): add(snare(.035, 25, 230), t0, .55)
    for t0 in every(b / 2): add(hat(.006, 30), t0, .7)
    L[:] = lowpass(L, 6500); R[:] = lowpass(R, 6500)

{"corporate": corporate, "lofi": lofi, "cinematic": cinematic, "house": house, "piano": piano_s,
 "marimba": marimba_s, "trap": trap, "synthwave": synthwave, "guitar": guitar}[style]()

# --- подложка нормализуется отдельно, потом добавляются SFX ---
mus = np.stack([L, R], 1); mus *= 0.11 / (np.sqrt(np.mean(mus ** 2)) + 1e-9)
L[:] = 0; R[:] = 0
for out_t, in_t in cuts:
    n = int((in_t - out_t + .45) * SR); t = np.arange(n) / SR
    k = np.convolve(rng.standard_normal(n), np.ones(10) / 10, mode="same")
    x = t / t[-1]; pk = (in_t - out_t + .05) / t[-1]
    add(k * np.where(x < pk, (x / pk) ** 2, np.exp(-(x - pk) * 14)) * .16, out_t, .45)
    t3 = tt(1.2); add((np.sin(2 * np.pi * hz(81) * t3) + .4 * np.sin(2 * np.pi * hz(88) * t3)) * np.exp(-t3 * 4) * .045, in_t + .12, .55)
for tk in ticks:
    t = tt(.15); add((np.sin(2 * np.pi * 1800 * t) * np.exp(-t * 70) * .09 + np.sin(2 * np.pi * 900 * t) * np.exp(-t * 40) * .07), tk + .1)
for pg in pings:
    t = tt(.9); add((np.sin(2 * np.pi * hz(84) * t) * np.exp(-t * 6) + np.sin(2 * np.pi * hz(91) * t) * np.exp(-np.clip(t - .12, 0, None) * 6) * (t > .12)) * .09, pg)
mix = mus + np.stack([L, R], 1)
mix *= env(N, .3, 1.2)[:, None]
mix *= 0.17 / (np.sqrt(np.mean(mix ** 2)) + 1e-9)
mix = 0.95 * np.tanh(mix / 0.95)
with wave.open(out, "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((mix * 32767).astype(np.int16).tobytes())
print("ok", style, out)
