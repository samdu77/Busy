"""Synthèse des sons de Busy, hors ligne et sans échantillon emprunté.

Principe : un objet qu'on frappe vibre selon quelques résonances (« modes »), chacune avec sa
hauteur et sa durée. La dureté de ce qui frappe décide des aigus. Une petite pièce stéréo relie le tout.
Tout est calculé à 96 kHz, puis ramené à 48 kHz.
"""
import numpy as np
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt, sosfiltfilt

SR = 96000
OUT = 48000
NOTE = {n: 440 * 2 ** ((i - 9) / 12 + o - 4) for o in range(1, 9) for i, n in
        [(k, f'{p}{o}') for k, p in enumerate(['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'])]}


def T(d):
    return np.arange(int(d * SR)) / SR


def db(x):
    return 10 ** (x / 20)


class Mix:
    """Piste : on y pose des sons à une date donnée."""

    def __init__(self, seconds):
        self.x = np.zeros(int(seconds * SR))

    def add(self, at, y, g=1.0):
        i = int(round(at * SR))
        n = min(len(y), len(self.x) - i)
        if n > 0:
            self.x[i:i + n] += g * y[:n]
        return self


def band(x, lo=None, hi=None, order=2):
    if lo and hi:
        return sosfilt(butter(order, [lo, hi], 'band', fs=SR, output='sos'), x)
    return sosfilt(butter(order, lo or hi, 'high' if lo else 'low', fs=SR, output='sos'), x)


def noise(d, rng, color=0.0):
    """Bruit blanc (0) à rose (1)."""
    n = int(d * SR)
    f = np.fft.rfftfreq(n, 1 / SR)
    s = np.fft.rfft(rng.standard_normal(n))
    s *= np.maximum(f, 30.0) ** (-color / 2)
    x = np.fft.irfft(s, n)
    return x / (np.std(x) + 1e-12)


def fade(y, a=0.0, r=0.0):
    y = y.copy()
    if a:
        n = int(a * SR)
        y[:n] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(n) / n)
    if r:
        n = min(len(y), int(r * SR))
        y[-n:] *= 0.5 + 0.5 * np.cos(np.pi * np.arange(n) / n)
    return y


def strike(contact, rng, rough=0.25):
    """Force d'une frappe : brève et ronde. Plus le contact est court, plus le son est brillant."""
    n = max(4, int(contact * SR))
    p = np.sin(np.pi * (np.arange(n) + 0.5) / n) ** 2
    p *= 1 + rough * band(rng.standard_normal(n + 64), hi=9000)[64:]
    return p / p.sum()


def modes(f0, table, rng, d=None, beat=0.0016, jitter=0.0):
    """Banc de résonances. table : [(rapport, force, durée en s)…]. Chaque mode est double, à peine désaccordé."""
    d = d or max(q for _, _, q in table) * 7
    t = T(d)
    y = np.zeros(len(t))
    for r, a, q in table:
        f = f0 * r * (1 + jitter * rng.uniform(-1, 1))
        if f > 0.42 * SR:
            continue
        a *= 1 + 0.25 * jitter * 100 * rng.uniform(-1, 1) if jitter else 1
        e = np.exp(-t / q)
        y += a * e * (0.74 * np.sin(2 * np.pi * f * t) + 0.26 * np.sin(2 * np.pi * f * (1 + beat) * t + rng.uniform(0, 1.2)))
    return y


def hit(y, contact, rng, rough=0.25, f=None):
    """Frappe un objet. f : fondamentale, dont la force est conservée quelle que soit la mailloche."""
    p = strike(contact, rng, rough)
    if f:
        p = p / max(0.15, abs(np.sum(p * np.exp(-2j * np.pi * f * np.arange(len(p)) / SR))))
    return fftconvolve(y, p)[:len(y) + int(contact * SR)]


def damp(y, gate, release=0.03):
    """Note étouffée au bout de `gate` secondes."""
    t = np.arange(len(y)) / SR
    return y * np.where(t < gate, 1.0, np.exp(-(t - gate) / release))


def glide(f, d, env, phase=0.0):
    """Son pur dont la hauteur suit f(t)."""
    t = T(d)
    return env(t) * np.sin(2 * np.pi * np.cumsum(f(t)) / SR + phase)


# ---------- Instruments ----------

MARIMBA = dict(d1=0.14, a2=0.035, a4=0.135, d4=0.049, a10=0.11, d10=0.0114, knock=1.45, dk=0.0143, thud=0.07, contact=0.0012)


def marimba(note, rng, soft=1.0, length=1.0, knock=1.0, p=None):
    """Lame de palissandre et mailloche. soft : 1 = laine, 0.4 = bois."""
    p = {**MARIMBA, **(p or {})}
    f = NOTE[note] if isinstance(note, str) else note
    k = (440 / f) ** 0.6 * length
    y = modes(f, [(1, 1, p['d1'] * k), (2.0, p['a2'], 0.4 * p['d1'] * k), (3.98, p['a4'], p['d4'] * k), (9.35, p['a10'], p['d10']), (15.6, 0.4 * p['a10'], 0.5 * p['d10'])], rng, jitter=0.0015)
    tok = modes(f, [(1.72, 0.5, p['dk']), (2.63, 0.45, 0.8 * p['dk']), (5.4, 0.3, 0.45 * p['dk'])], rng, d=0.12, jitter=0.02)
    thud = modes(178, [(1, 1, 0.017), (1.9, 0.6, 0.012)], rng, d=0.12)
    out = np.zeros(max(len(y), len(tok), len(thud)))
    out[:len(y)] += y
    out[:len(tok)] += p['knock'] * knock * tok
    out[:len(thud)] += p['thud'] * knock * thud
    return hit(out, p['contact'] * soft * (440 / f) ** 0.7, rng, 0.35, f)


def kalimba(note, rng, length=1.0, bright=1.0):
    """Lamelle de métal sur une caisse en bois, pincée du pouce."""
    f = NOTE[note] if isinstance(note, str) else note
    k = (523 / f) ** 0.5 * length
    y = modes(f, [(1, 1, 0.34 * k), (2.0, 0.1, 0.16 * k), (3.0, 0.045, 0.09 * k), (5.42, 0.2 * bright, 0.05), (8.2, 0.08 * bright, 0.022), (13.1, 0.05 * bright, 0.01)], rng, beat=0.0022, jitter=0.0012)
    box = modes(214, [(1, 1, 0.026), (2.05, 0.7, 0.018), (3.4, 0.35, 0.012)], rng, d=0.16)
    y[:len(box)] += 0.24 * box
    y = hit(y, 0.0009, rng, 0.3, f)
    nail = band(rng.standard_normal(int(0.012 * SR)), 1500, 5200) * np.exp(-T(0.012) / 0.0022)
    y[:len(nail)] += 0.035 * bright * nail
    return y


def block(f, rng, d=0.02, hard=1.0):
    """Petit bloc de bois creux : un « tok » sec."""
    y = modes(f, [(1, 1, d), (1.859, 0.24, 0.7 * d), (2.874, 0.41, 0.42 * d), (4.89, 0.2, 0.25 * d), (0.457, 0.66, 1.5 * d)], rng, d=0.2, jitter=0.012)
    y = hit(y, 0.00083 / hard, rng, 0.5, f)
    k = band(rng.standard_normal(int(0.01 * SR)), 2080, 6630) * np.exp(-T(0.01) / 0.0011)
    y[:len(k)] += 0.24 * hard * k
    return y


def tink(f, rng, d=0.035):
    """Bord d'un verre, touché du bout de l'ongle."""
    y = modes(f, [(1, 1, d), (1.75, 0.5, 0.75 * d), (3.8, 0.35, 0.5 * d), (6.08, 0.17, 0.3 * d)], rng, d=0.35, jitter=0.01)
    y = hit(y, 0.00025, rng, 0.4, f)
    k = band(rng.standard_normal(int(0.01 * SR)), 3000, 7000) * np.exp(-T(0.01) / 0.00105)
    y[:len(k)] += 0.08 * k
    return y


def bubble(f0, f1, rng, d=0.05, rise=0.03, attack=0.0025):
    """Bulle qui éclate : la hauteur monte en s'éteignant."""
    f = lambda t: f1 + (f0 - f1) * np.exp(-t / rise)
    env = lambda t: (1 - np.exp(-t / attack)) * np.exp(-t / d)
    y = glide(f, d * 8, env) + 0.07 * glide(lambda t: 2 * f(t), d * 8, lambda t: env(t) * np.exp(-t / (d * 0.6)), 0.4)
    lip = band(noise(0.02, rng), 500, 2600) * np.exp(-T(0.02) / 0.0032)
    y[:len(lip)] += 0.03 * lip
    return y


RUBBER = dict(d=0.062, scoop=0.58, bend=0.028, h2=0.012, h3=0.067, h5=0.09, pop=0.43, fpop=1.9, wob=1.5, attack=0.0011)


def rubber(note, rng, length=1.0, scoop=None, bend=None, edge=1.0, p=None):
    """Note ronde et élastique : elle démarre plus bas et rebondit à sa hauteur."""
    q = {**RUBBER, **(p or {})}
    scoop, bend = scoop or q['scoop'], bend or q['bend']
    f = NOTE[note] if isinstance(note, str) else note
    d = q['d'] * length * (600 / f) ** 0.3
    h = lambda t: f * (1 - (1 - scoop) * np.exp(-t / bend) * np.cos(2 * np.pi * t / 0.06 * q['wob']))
    env = lambda t, c=1.0: (1 - np.exp(-t / q['attack'])) * np.exp(-t / (d * c))
    n = d * 8
    y = glide(h, n, env)
    y += q['h2'] * edge * glide(lambda t: 2 * h(t), n, lambda t: env(t, 0.55), 0.3)
    y += q['h3'] * edge * glide(lambda t: 3 * h(t), n, lambda t: env(t, 0.3), 0.9)
    y += q['h5'] * edge * glide(lambda t: 5.1 * h(t), n, lambda t: env(t, 0.1), 0.2)
    pop = block(f * q['fpop'], rng, 0.005, 0.8)[:len(y)]
    y[:len(pop)] += q['pop'] * edge * pop
    return y


GLASS = dict(d1=0.48, a2=0.07, a3=0.17, d3=0.11, a5=0.25, d5=0.075, a9=0.055, hum=0.135, contact=0.00035, beat=0.001, air=0.0145)


def glass(note, rng, length=1.0, bright=1.0, soft=1.0, p=None):
    """Verre fin, frappé doucement."""
    p = {**GLASS, **(p or {})}
    f = NOTE[note] if isinstance(note, str) else note
    k = (900 / f) ** 0.45 * length
    y = modes(f, [(1, 1, p['d1'] * k), (2.0, p['a2'], 0.5 * p['d1'] * k), (2.756, p['a3'] * bright, p['d3'] * k), (5.404, p['a5'] * bright, p['d5'] * k), (8.93, p['a9'] * bright, 0.02), (0.5, p['hum'], 0.12 * k)], rng, beat=p['beat'], jitter=0.0008)
    y = hit(y, p['contact'] * soft, rng, 0.2, f)
    air = band(rng.standard_normal(int(0.03 * SR)), 5200, 11000) * np.exp(-T(0.03) / 0.006)
    y[:len(air)] += p['air'] * bright * air
    return y


def gong(f, rng, length=0.8, soft=1.0, tick=0.29):
    """Timbre de tramway : une coupelle d'acier, aux partiels désaccordés qui battent."""
    y = modes(f, [(0.5, 0.108, 0.3 * length), (1, 1, 0.42 * length), (1.0029, 0.5, 0.36 * length), (2.186, 0.98, 0.26 * length), (2.201, 0.39, 0.22 * length),
                  (3.34, 0.69, 0.14 * length), (5.31, 0.164, 0.08 * length), (7.54, 0.082, 0.04 * length)], rng, beat=0.004, jitter=0.002)
    y = hit(y, 0.00033 * soft, rng, 0.35, f)
    k = band(rng.standard_normal(int(0.02 * SR)), 2500, 11000) * np.exp(-T(0.02) / 0.004)
    y[:len(k)] += tick * k
    return y


def chip(notes, length=1.0, duty=0.25, hold=0.0, gap=0.02, soft=6500, slide=1.0):
    """Puce sonore d'une vieille console : onde rectangulaire, volume en marches d'escalier.

    notes : une note, ou plusieurs jouées en boucle très vite (l'« accord » des machines à une voix).
    duty : part haute de l'onde (0.5 = creux, 0.125 = nasillard) ; hold : maintien avant la chute, en s ;
    slide : la hauteur file jusqu'à ce rapport pendant le maintien.
    """
    notes = [notes] if isinstance(notes, (str, int, float)) else list(notes)
    fs = np.array([NOTE[n] if isinstance(n, str) else n for n in notes], float)
    d = hold + 0.34 * length + 0.02
    t = T(d)
    f = fs[(t / gap).astype(int) % len(fs)] * slide ** np.clip(t / max(hold, 0.001), 0, 1)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.zeros(len(t))
    for k in range(1, int(12000 / fs.min() / min(1, slide)) + 1):  # bande limitée : pas de repliement
        y += np.sin(np.pi * k * duty) / k * np.cos(k * ph) * np.exp(-((k * f) / soft) ** 2)
    frame = np.floor(t * 60) / 60
    env = np.round(15 * np.exp(-np.maximum(0, frame - hold) / (0.075 * length))) / 15
    env = np.convolve(env, np.hanning(int(0.0022 * SR)) / np.hanning(int(0.0022 * SR)).sum(), 'same')
    return fade(y * env, 0.0008, 0.004)


def breath(d, f0, f1, rng, q=1.3, color=0.6, peak=0.45):
    """Souffle : bruit filtré autour d'une hauteur qui glisse de f0 à f1."""
    n = noise(d, rng, color)
    t = np.linspace(0, 1, len(n))
    out = np.zeros(len(n))
    # Balayage : fondu entre quelques filtres fixes, sans à-coup.
    K = 9
    c = f0 * (f1 / f0) ** (np.arange(K) / (K - 1))
    pos = t * (K - 1)
    for k in range(K):
        w = np.clip(1 - np.abs(pos - k), 0, 1)
        lo, hi = c[k] / 2 ** (0.5 / q), c[k] * 2 ** (0.5 / q)
        out += np.sqrt(w) * band(n, lo, min(hi, 40000), 1)
    env = np.where(t < peak, np.sin(np.pi / 2 * t / peak) ** 2, np.cos(np.pi / 2 * (t - peak) / (1 - peak)) ** 2)
    out *= env
    return out / (np.abs(out).max() + 1e-9)


RAIL = dict(f=1.116, low=0.1, ring=0.46, burst=0.254, decay=0.0046, hi=5760)
HEAVY = dict(f=1.05, low=0.2, ring=0.97, burst=0.86, decay=0.0198, hi=4560)
DOOR = dict(f=1.3, low=0.5, ring=0.3, burst=0.25, decay=0.006, hi=2400)


def clack(rng, f, low, ring, burst, decay, hi):
    """Un choc de roue sur un joint de rail : coup sourd, bois de la traverse, acier du rail."""
    y = low * modes(74 * f, [(1, 1.0, 0.045), (1.83, 0.9, 0.034), (3.1, 0.6, 0.02)], rng, d=0.35, jitter=0.03)
    a = modes(410 * f, [(1, 1, 0.016), (1.9, 0.8, 0.011), (3.3, 0.6, 0.007)], rng, d=0.12, jitter=0.04)
    y[:len(a)] += 0.75 * a
    a = modes(1720 * f, [(1, 1, 0.04), (1.57, 0.8, 0.032), (2.36, 0.6, 0.022), (3.4, 0.35, 0.013)], rng, d=0.3, jitter=0.03)
    y[:len(a)] += 0.17 * ring * a
    b = band(noise(0.06, rng, 0.6) * np.exp(-T(0.06) / decay), 180, hi)
    y[:len(b)] += burst * b
    return hit(y, 0.0007, rng, 0.6)


def rolling(d, rng, lo=70, hi=2100, color=1.2, wave=10.5):
    """Roulement : souffle grave des roues, un peu irrégulier."""
    t = T(d)
    return band(noise(d, rng, color), lo, hi, 1) * (1 + 0.35 * np.sin(2 * np.pi * wave * t + 1)) * np.sin(np.pi * t / d) ** 0.65


def reed(f, d, env, rng, tilt=0.65, hi=2100, n=13):
    """Anche ou moteur : une série d'harmoniques, filtrée. f : hauteur, ou fonction du temps."""
    t = T(d)
    ph = 2 * np.pi * np.cumsum(f(t) if callable(f) else np.full(len(t), f) * (1 + 0.0009 * np.sin(2 * np.pi * 4.7 * t))) / SR
    y = sum(np.sin(k * ph + rng.uniform(0, 6)) / k ** tilt for k in range(1, n + 1))
    return band(y, 200, hi) * env(t)


def swell(a, hold, r):
    return lambda t: (0.5 - 0.5 * np.cos(np.pi * np.clip(t / a, 0, 1))) * np.exp(-np.clip(t - hold, 0, None) / r)


def puff(d, rng, up=0.025, q=0.3, hi0=11000, hi1=4500, lo=1500):
    """Air comprimé des portes : il jaillit, frémit, et s'assourdit en s'échappant."""
    t = T(d)
    n = noise(d, rng, 0.2)
    k = 8
    pos = np.linspace(0, 1, len(t)) ** 0.7 * (k - 1)
    y = sum(np.sqrt(np.clip(1 - np.abs(pos - i), 0, 1)) * band(n, lo, hi0 * (hi1 / hi0) ** (i / (k - 1))) for i in range(k))
    y += 0.5 * band(n, 700, 1500, 1) * np.exp(-t / 0.05)
    flutter = np.interp(t * 34, np.arange(int(d * 34) + 3), rng.standard_normal(int(d * 34) + 3))
    return y * (1 - np.exp(-(t / up) ** 2)) * np.exp(-t / q) * (1 + 0.18 * flutter) * np.clip((d - t) / 0.08, 0, 1)


# ---------- Espace et finition ----------

def room(rt, rng, bright=0.6, pre=0.006, size=1.0):
    """Réponse d'une petite pièce (stéréo) : premiers échos, puis queue diffuse, plus courte dans l'aigu."""
    n = int((rt * 1.3 + 0.06) * SR)
    t = np.arange(n) / SR
    out = np.zeros((2, n))
    for ch in range(2):
        w = rng.standard_normal(n)
        for lo, hi, q, g in [(180, 450, 0.85, 0.7), (450, 1600, 1.0, 1.0), (1600, 5000, 0.72, 0.8 * (0.5 + bright)), (5000, 13000, 0.4, 0.8 * bright)]:
            out[ch] += g * band(w, lo, hi) * 10 ** (-3 * t / (rt * q))
        out[ch] *= 1 - np.exp(-t / 0.007)
        for k in range(7):
            at = size * (0.0045 + 0.0036 * k + rng.uniform(0, 0.0022))
            i = int(at * SR)
            out[ch, i:i + 40] += np.hanning(40) * 3.2 * 0.78 ** k * rng.choice([-1, 1])
    p = int(pre * SR)
    out = np.pad(out, ((0, 0), (p, 0)))[:, :n]
    return out / np.sqrt((out ** 2).sum(1).mean())


def master(x, wet, ir, drive=1.35, width=0.38, pan=None):
    """Mélange avec la pièce, légère chaleur, coupe des extrêmes.

    width : largeur stéréo de la pièce. Modérée, pour que rien ne s'annule quand les deux
    haut-parleurs d'un téléphone se mélangent.
    """
    x = np.atleast_2d(fade(x, r=0.05))
    if x.shape[0] == 1:
        x = np.repeat(x, 2, 0)
    if pan is not None:
        g = np.pi / 4 * (1 + np.asarray(pan))
        x = np.stack([x[0] * np.cos(g), x[1] * np.sin(g)]) * np.sqrt(2)
    pad = ir.shape[1]
    dry = np.pad(x, ((0, 0), (0, pad)))
    mono = x.mean(0)
    tail = np.stack([fftconvolve(mono, ir[c]) for c in range(2)])[:, :dry.shape[1]]
    tail = np.pad(tail, ((0, 0), (0, max(0, dry.shape[1] - tail.shape[1]))))
    mid, side = tail.mean(0), width * (tail[0] - tail[1]) / 2
    y = dry + wet * np.stack([mid + side, mid - side])
    y = np.stack([band(c, lo=95) for c in y])
    p = np.abs(y).max() + 1e-12
    y = np.tanh(drive * y / p) / np.tanh(drive)
    y = np.stack([resample_poly(c, OUT, SR) for c in y])
    shelf = butter(1, 7500, 'low', fs=OUT, output='sos')
    return np.stack([0.6 * c + 0.4 * sosfilt(shelf, c) for c in y])


_hp = butter(2, 420, 'high', fs=OUT, output='sos')
_k = [[1.53512485958697, -2.69169618940638, 1.19839281085285, 1, -1.69065929318241, 0.73248077421585],
      [1, -2, 1, 1, -1.99004745483398, 0.99007225036621]]


def loudness(y):
    """Force perçue (LUFS, meilleure fenêtre de 100 ms) : moyenne entre écouteurs et haut-parleur de téléphone."""
    out = []
    for phone in (True, False):
        e = 0
        for c in np.atleast_2d(y):
            c = np.pad(c, (0, OUT // 2))
            c = sosfilt(_k, sosfilt(_hp, c) if phone else c)
            e = e + np.convolve(c * c, np.ones(OUT // 10) / (OUT // 10), 'valid')
        out.append(-0.691 + 10 * np.log10(e.max() + 1e-12))
    return sum(out) / 2


def finish(y, lufs, peak=0.85):
    """Coupe les silences, cale la force, adoucit la fin."""
    a = np.abs(y).max(0)
    top = a.max()
    start = max(0, np.argmax(a > top * 0.004) - 24)
    end = min(len(a), len(a) - np.argmax(a[::-1] > top * db(-50)) + int(0.04 * OUT))
    y = y[:, start:end].copy()
    k = min(y.shape[1], int(0.05 * OUT))
    y[:, -k:] *= 0.5 + 0.5 * np.cos(np.pi * np.arange(k) / k)
    y *= db(lufs - loudness(y))
    m = np.abs(y).max()
    return y * min(1.0, peak / m)
