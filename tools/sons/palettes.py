"""Les sons de Busy : quatre ambiances qui jouent la même partition, et un son par mode de transport."""
import zlib
import numpy as np
from synth import *

# Force visée (LUFS) : discret pour les gestes, net pour les alertes.
LEVEL = dict(tap=-25, snap=-26, seg0=-22, seg1=-22, seg2=-22, main=-21, on=-21, off=-22, open=-24, close=-25, stop=-20,
             go=-17.5, ok=-17.5, error=-20, step=-15, arrive=-15, soon=-11.5,
             bus=-19, tram=-19, metro=-19, rer=-19, train=-19)
VARIANTS = dict(tap=4, snap=3, main=2)


def rng_for(*key):
    return np.random.default_rng(zlib.crc32('/'.join(map(str, key)).encode()))


class Kit:
    """Une ambiance : un instrument, un petit bruit de touche, une pièce."""
    low, mid = ['E5', 'G#5', 'B5', 'E6'], ['E5', 'G#5', 'B5', 'E6']  # gestes ; guidage
    big = ('go', 'arrive', 'ok', 'soon', 'step')

    def render(self, name, v=0):
        r = rng_for(self.name, name, v)
        m, opt = getattr(self, name)(r, v)
        big = name in self.big
        ir = room(opt.get('rt', self.hall if big else self.space), rng_for(self.name, 'piece', big), self.air)
        y = master(m.x, (self.wet_big if big else self.wet) * opt.get('wet', 1), ir, self.drive, pan=opt.get('pan'))
        return finish(y, LEVEL[name] + opt.get('level', 0))

    # ---- Partition commune ; chaque ambiance redéfinit ce qui lui est propre.
    def run(self, r, notes, gap, length=1.0, grow=0.0, d=1.6, last=1.4, **k):
        m = Mix(d)
        for i, n in enumerate(notes):
            m.add(i * gap + r.uniform(-1, 1) * 0.0015 + 0.002, self.note(n, r, length=length * (last if i == len(notes) - 1 else 1), **k), 0.82 + grow * i)
        return m

    def seg(self, r, i): return self.run(r, [self.low[i]], 0, 0.55, last=1), {}
    def seg0(self, r, v): return self.seg(r, 0)
    def seg1(self, r, v): return self.seg(r, 1)
    def seg2(self, r, v): return self.seg(r, 2)
    def on(self, r, v): return self.run(r, [self.low[0], self.low[2]], 0.068, 0.55, 0.12), {}
    def off(self, r, v): return self.run(r, [self.low[2], self.low[0]], 0.068, 0.42, -0.08), {}
    def ok(self, r, v): return self.run(r, [self.mid[0], self.mid[2], self.mid[3]], 0.08, 0.95, 0.08, 2.2), {}
    def step(self, r, v): return self.run(r, [self.mid[0], self.mid[2]], 0.13, 1.1, 0.1, 2.2), {}

    def main(self, r, v):
        m = self.run(r, [self.low[0]], 0, 0.6, last=1)
        return m.add(0, self.touch(r, v), 0.7).add(0.014, self.note(self.low[2], r, length=0.5), 0.22), {}

    def tap(self, r, v): return Mix(0.4).add(0, self.touch(r, v)), {'wet': 0.8}

    def go(self, r, v):
        m = self.run(r, self.mid, 0.085, 0.95, 0.08, 2.4)
        return m.add(0, breath(0.42, 500, 2600, r), 0.06), {}

    def arrive(self, r, v):
        m = self.run(r, self.mid, 0.108, 1.0, 0.05, 3.2)
        o = int(self.mid[0][-1])
        for i, (n, g) in enumerate([(f'E{o}', 0.6), (f'B{o}', 0.5), (f'E{o + 1}', 0.44), (f'F#{o + 1}', 0.18), (f'G#{o + 1}', 0.26)]):
            m.add(0.47 + 0.024 * i, self.note(n, r, length=1.9), g)
        return m, {}

    def soon(self, r, v):
        m = Mix(2.6)
        for at in (0.0, 0.62):
            for i, n in enumerate(['B5', 'B5', 'E6']):
                m.add(at + 0.125 * i, self.note(n, r, length=0.8 if i < 2 else 1.4, **self.loud), 0.9 + 0.1 * i)
                m.add(at + 0.125 * i, self.note(NOTE[n] * 2, r, length=0.5, **self.loud), 0.2)
        return m, {'wet': 0.7}


class Bois(Kit):
    """Marimba : chaud, boisé."""
    name, space, hall, wet, wet_big, air, drive = 'bois', 0.18, 0.57, 0.12, 0.17, 0.5, 1.4
    low, mid = ['E4', 'G#4', 'B4', 'E5'], ['E4', 'G#4', 'B4', 'E5']
    loud = {'soft': 0.6}

    def note(self, n, r, length=1.0, **k): return marimba(n, r, length=length, **k)
    def touch(self, r, v): return block([705, 684, 728, 694][v % 4], r, [0.02, 0.021, 0.019, 0.0205][v % 4])
    def snap(self, r, v): return Mix(0.4).add(0, block([498, 484, 512][v % 3], r, 0.02, 0.7)), {'wet': 0.8}

    def open(self, r, v):
        m = Mix(1.2).add(0, breath(0.2, 700, 2800, r), 0.08)
        return m.add(0.018, marimba('E4', r, 1.2, 0.6), 0.7).add(0.06, marimba('B4', r, 1.2, 0.7), 0.7), {}

    def close(self, r, v):
        m = Mix(1.0).add(0, breath(0.17, 2400, 600, r), 0.07)
        return m.add(0.006, marimba('B4', r, 1.4, 0.42), 0.6).add(0.05, marimba('E4', r, 1.4, 0.42), 0.7), {}

    def stop(self, r, v):  # on plante une épingle : bois, puis lamelle qui tinte
        return Mix(1.6).add(0, block(520, r, 0.016, 0.8), 0.6).add(0.012, marimba('B4', r, 1.0, 0.8), 0.5).add(0.014, kalimba('B5', r, 0.7), 0.55), {'wet': 1.4}

    def step(self, r, v):
        m = Kit.step(self, r, v)[0]
        return m.add(0.002, kalimba('E5', r, 0.9), 0.24).add(0.132, kalimba('B5', r, 1.0), 0.34), {}

    def soon(self, r, v):
        m = Mix(2.4)
        for at in (0.0, 0.657):
            for i, n in enumerate(['B5', 'G#5', 'E6']):
                t = at + 0.112 * i
                m.add(t, marimba(NOTE[n] / 2, r, 0.74, 1.74), 1).add(t, marimba(n, r, 0.74, 1.74), 0.22).add(t, kalimba(n, r, 1.34, 1.4), 0.45)
        return m, {'wet': 0.6, 'rt': 0.3}

    def arrive(self, r, v):
        m, o = Kit.arrive(self, r, v)
        for i, n in enumerate(['E5', 'B5', 'E6']):
            m.add(0.47 + 0.03 * i, kalimba(n, r, 1.4), 0.26)
        return m, o

    def error(self, r, v):
        m = Mix(0.9)
        for at, n, g in [(0, 'B4', 0.9), (0.12, 'G4', 1.0)]:
            m.add(at, damp(marimba(n, r, 1.5, 0.6, 1.2), 0.06, 0.02), g).add(at, block(430, r, 0.016, 0.6), 0.45)
        return m, {}


class Bulles(Kit):
    """Bulles et gouttes : rond, joueur."""
    name, space, hall, wet, wet_big, air, drive = 'bulles', 0.2, 0.42, 0.2, 0.25, 0.45, 1.5

    def note(self, n, r, length=1.0, **k): return rubber(n, r, length=length, **k)

    def touch(self, r, v):
        f = [610, 580, 645, 595][v % 4]
        return bubble(f * 0.78, f * 1.75, r, 0.017, 0.016, 0.0012)

    def snap(self, r, v):
        f = [430, 412, 446][v % 3]
        return Mix(0.4).add(0, bubble(f, f * 1.5, r, 0.02, 0.02, 0.0015)), {'wet': 0.8}

    def cluster(self, r, m, at, n, lo, hi, spread, g=0.3):
        for i in range(n):
            f = lo * (hi / lo) ** ((i + r.uniform(-0.25, 0.25)) / max(1, n - 1))
            m.add(at + spread * (i + r.uniform(-0.2, 0.2)) / n, bubble(f * 0.8, f * 1.5, r, 0.016 + 6 / f, 0.018, 0.0012), g * r.uniform(0.7, 1.1))
        return m

    def open(self, r, v): return self.cluster(r, Mix(0.9).add(0, breath(0.2, 500, 2200, r), 0.06), 0.012, 4, 420, 1250, 0.13, 0.6), {}
    def close(self, r, v): return self.cluster(r, Mix(0.9).add(0, breath(0.17, 2000, 500, r), 0.05), 0.004, 3, 1000, 430, 0.1, 0.6), {}

    def stop(self, r, v):  # une goutte
        m = Mix(1.2).add(0, bubble(430, 1290, r, 0.045, 0.034, 0.002), 1.0)
        return m.add(0.088, bubble(880, 1980, r, 0.022, 0.02, 0.001), 0.3).add(0.118, bubble(1240, 2300, r, 0.014, 0.014, 0.001), 0.13), {'wet': 1.2}

    def ok(self, r, v):
        m = Mix(1.4)
        for i, n in enumerate(['E5', 'B5', 'E6']):
            m.add(0.1 * i, rubber(n, r, 1.5, scoop=0.55, bend=0.03, p=dict(pop=1.0, wob=0.57, h2=0)), 0.85 + 0.08 * i)
        return m, {'wet': 0.7}

    def soon(self, r, v):
        m = Mix(2.2)
        for at in (0.0, 0.696):
            for i, n in enumerate(['E5', 'B5', 'E6']):
                m.add(at + 0.126 * i, rubber(n, r, 1.8, scoop=0.55, bend=0.03, p=dict(pop=1.0, wob=0.57, h2=0)), 0.9 + 0.1 * i)
        return m, {'wet': 0.7, 'rt': 0.26}

    def go(self, r, v):
        m = self.run(r, self.mid, 0.085, 1.1, 0.08, 2.0)
        return self.cluster(r, m, 0.31, 5, 900, 2600, 0.24, 0.16), {}

    def arrive(self, r, v): return self.cluster(r, Kit.arrive(self, r, v)[0], 0.5, 8, 700, 2900, 0.5, 0.15), {}

    def error(self, r, v):
        m = Mix(0.9)
        for at, n, g in [(0, 'B4', 0.9), (0.14, 'G4', 1.0)]:
            m.add(at, rubber(n, r, 1.3, scoop=1.4, bend=0.04), g)
        return m, {}


class Cristal(Kit):
    """Verre et célesta : clair, aérien."""
    name, space, hall, wet, wet_big, air, drive = 'cristal', 0.4, 1.1, 0.24, 0.34, 0.6, 1.15
    low = ['E6', 'G#6', 'B6']
    loud = {'bright': 1.4}

    def note(self, n, r, length=1.0, **k): return glass(n, r, length=length, **k)
    def chime(self, r, notes, gap, length, gains, d=1.3):
        m = Mix(d)
        for i, (n, g) in enumerate(zip(notes, gains)):
            m.add(0.003 + gap * i, glass(n, r, length, p=dict(hum=0)), g)
        return m

    def seg(self, r, i): return self.chime(r, [self.low[i]], 0, 0.3, [1]), {}
    def on(self, r, v): return self.chime(r, ['B5', 'E6'], 0.07, 0.36, [0.85, 1]), {}
    def off(self, r, v): return self.chime(r, ['E6', 'B5'], 0.07, 0.28, [1, 0.8]), {}
    def touch(self, r, v): return tink([1661, 1622, 1705, 1642][v % 4], r)
    def snap(self, r, v): return Mix(0.5).add(0, tink([1318, 1290, 1352][v % 3], r, 0.028)), {}
    def tap(self, r, v): return Mix(0.6).add(0, self.touch(r, v)), {'level': -1.5}

    def main(self, r, v):
        m = self.chime(r, ['E6', 'B6'], 0.012, 0.36, [1, 0.28])
        return m.add(0, self.touch(r, v), 0.3), {}

    def open(self, r, v):
        m = self.chime(r, ['B5', 'E6', 'G#6', 'B6'], 0.032, 0.34, [0.6, 0.55, 0.4, 0.3])
        return m.add(0, breath(0.26, 1200, 5200, r, color=0.3), 0.04), {}

    def close(self, r, v):
        m = self.chime(r, ['B6', 'G#6', 'E6'], 0.034, 0.24, [0.4, 0.5, 0.65])
        return m.add(0, breath(0.2, 4200, 900, r, color=0.3), 0.035), {}

    def stop(self, r, v):
        m = self.chime(r, ['E6', 'B6'], 0.008, 0.6, [0.9, 0.22], 1.8)
        return m.add(0, bubble(620, 1500, r, 0.03, 0.022, 0.0015), 0.3), {}

    def step(self, r, v): return self.run(r, ['B5', 'E6'], 0.13, 1.0, 0.1, 2.4), {}
    def ok(self, r, v): return self.run(r, ['E5', 'B5', 'E6'], 0.08, 0.95, 0.08, 2.4), {}

    def soon(self, r, v):
        m = Mix(2.6)
        for at in (0.0, 0.64):
            for i, n in enumerate(['E6', 'E6', 'B6']):
                m.add(at + 0.12 * i, glass(n, r, 0.7 if i < 2 else 1.1, 1.3), 0.9 + 0.1 * i)
                m.add(at + 0.12 * i, glass(NOTE[n] / 2, r, 0.6), 0.45)
        return m, {'wet': 0.6}

    def error(self, r, v):
        m = Mix(1.0)
        for at, n, g in [(0, 'B4', 0.9), (0.12, 'G4', 1.0)]:
            m.add(at, damp(glass(n, r, 0.5, soft=3), 0.07, 0.03), g).add(at, block(520, r, 0.012, 0.5), 0.35)
        return m, {'wet': 0.6}


class Arcade(Kit):
    """Vieille borne de jeu : puce sonore et arpèges (ambiance réservée aux Supporters)."""
    name, space, hall, wet, wet_big, air, drive = 'arcade', 0.12, 0.26, 0.07, 0.12, 0.4, 1.2
    loud = {'duty': 0.5}

    def note(self, n, r, length=1.0, **k): return chip(n, length, **k)
    def touch(self, r, v): return chip([NOTE['B5'], NOTE['E6'] * [1, 0.97, 1.03, 0.985][v % 4]], 0.1, 0.5, hold=0.028, gap=0.014)
    def snap(self, r, v): return Mix(0.3).add(0, chip([NOTE['E5'] * [1, 0.97, 1.03][v % 3]], 0.12, 0.5)), {}
    def seg(self, r, i): return Mix(0.4).add(0, chip(self.low[i], 0.34, 0.25, hold=0.03)), {}

    def run(self, r, notes, gap, length=1.0, grow=0.0, d=1.6, last=1.4, **k):
        m = Mix(d)
        for i, n in enumerate(notes):  # chaque note s'arrête net quand la suivante part
            end = i == len(notes) - 1
            m.add(i * gap, chip(n, length * (last if end else 0.6), 0.25, hold=0.02 if end else gap * 0.6), 0.82 + grow * i)
        return m

    def open(self, r, v): return self.run(r, ['E5', 'G#5', 'B5'], 0.034, 0.3, 0.04, last=1), {}
    def close(self, r, v): return self.run(r, ['B5', 'G#5', 'E5'], 0.034, 0.26, -0.06, last=1), {}
    def ok(self, r, v): return self.run(r, ['E5', 'B5', 'G#5', 'E6'], 0.075, 0.5, 0.05, last=1.7), {}

    def stop(self, r, v):  # un curseur qui se pose
        return Mix(0.8).add(0, chip('G#5', 0.2, 0.5, hold=0.03)).add(0.055, chip('E6', 0.62, 0.25, hold=0.03), 0.9), {}

    def step(self, r, v):  # un saut, puis l'accord
        m = Mix(1.4).add(0, chip('E5', 0.3, 0.5, hold=0.09, slide=1.5), 0.9)
        return m.add(0.13, chip(['E5', 'B5', 'E6', 'G#6'], 1.1, 0.25, hold=0.1, gap=0.017), 1), {}

    def go(self, r, v):  # départ : la gamme grimpe, puis l'accord
        m = self.run(r, ['E5', 'G#5', 'B5', 'E5', 'G#5', 'B5', 'E6'], 0.05, 0.4, 0.03, 1.8, last=1)
        return m.add(0.35, chip(['E6', 'G#6', 'B6'], 1.2, 0.25, hold=0.12), 0.8).add(0, chip('E4', 2.6, 0.5, hold=0.35), 0.35), {}

    def soon(self, r, v):  # alerte : trois sauts et un accord, deux fois
        m = Mix(2.2)
        for at in (0.0, 0.74):
            for i in range(3):
                m.add(at + 0.115 * i, chip('E5', 0.22, 0.5, hold=0.075, slide=1.5), 0.95)
            m.add(at + 0.35, chip(['E5', 'B5', 'E6', 'G#6'], 0.9, 0.25, hold=0.12, gap=0.017), 1).add(at + 0.35, chip('E4', 0.9, 0.5, hold=0.12), 0.5)
        return m, {}

    def arrive(self, r, v):  # fanfare de fin de niveau
        m = Mix(3.0)
        for at, n, g in [(0, 'E5', .8), (0.1, 'E5', .8), (0.2, 'E5', .8), (0.3, 'G#5', .9), (0.45, 'E5', .85), (0.6, 'G#5', .9)]:
            m.add(at, chip(n, 0.5, 0.25, hold=0.07), g).add(at, chip(NOTE[n] / 2, 0.5, 0.5, hold=0.07), g * 0.45)
        return m.add(0.75, chip(['B5', 'E6', 'G#6'], 2.6, 0.25, hold=0.34, gap=0.026), 0.95).add(0.75, chip('E4', 2.6, 0.5, hold=0.34), 0.5), {}

    def error(self, r, v):
        m = Mix(0.8)
        for at, n in [(0, 'E4'), (0.12, 'C4')]:
            m.add(at, chip(n, 0.5, 0.125, hold=0.07, soft=3600))
        return m, {}


class Transports(Kit):
    """Un son par mode de transport : le vrai bruit, court et adouci."""
    name, space, hall, wet, wet_big, air, drive = 'transports', 0.45, 0.45, 0.3, 0.3, 0.5, 1.4
    big = ()

    def bus(self, r, v):  # les portes qui soufflent, puis la sonnette
        m = Mix(2.0).add(0, puff(0.5, r), 0.26).add(0.37, clack(r, **DOOR), 0.12)
        return m.add(0.4, gong(NOTE['E5'], r, 0.7, 2.0, 0.1), 0.3).add(0.4, marimba('E5', r), 0.12), {'wet': 0.53, 'rt': 0.4}

    def tram(self, r, v):  # deux coups de timbre
        return Mix(2.6).add(0, gong(NOTE['B5'], r, 1.1, 1.0, 0.1), 0.85).add(0.179, gong(NOTE['B5'], r, 1.1, 1.0, 0.1), 1.0), {'wet': 1.2, 'rt': 0.28}

    def metro(self, r, v):  # la rame qui part : moteur qui monte dans le tunnel, roues sur les joints
        d = 1.2
        m = Mix(2.4).add(0, rolling(d, r, 359, 1171, 1.363, 5.63), 0.35)
        m.add(0, reed(lambda t: NOTE['F#3'] * 2 ** (1.228 * np.clip(t / 0.95, 0, 1) ** 0.782), d, swell(0.2, 0.72, 0.13), r, 1.425, 1535), 0.071)
        m.add(0, band(noise(d, r), 4433, 4655) * swell(0.25, 0.75, 0.12)(T(d)), 0.2)  # léger crissement
        for at, g in [(0.18, 0.68), (0.266, 0.8), (0.4595, 0.85), (0.5455, 1.0)]:
            m.add(at, clack(r, **RAIL), 0.3465 * g)
        return m, {'wet': 0.85, 'rt': 1.19}

    def rer(self, r, v):  # passage à quai : ça arrive d'un côté, ça passe, ça file de l'autre
        d = 1.25
        m = Mix(d + 0.9).add(0, rolling(d, r, 359, 1171, 1.363, 5.63), 0.35)
        m.add(0, band(noise(d, r), 4433, 4655) * swell(0.35, 0.65, 0.2)(T(d)), 0.2)
        m.add(0, breath(d, 600, 1500, r, 0.9, 0.8, 0.45), 0.1)
        # La note baisse au moment où il passe devant nous.
        m.add(0, reed(lambda t: NOTE['B3'] * (1 - 0.085 * np.tanh((t - 0.58) / 0.12)), d, swell(0.35, 0.62, 0.2), r, 1.3, 1700), 0.05)
        for i in range(3):
            for k in range(2):
                m.add(0.22 + 0.26 * i + 0.075 * k, clack(r, **RAIL), 0.35 * [0.6, 1, 0.7][i] * [0.85, 1][k])
        pan = np.interp(np.arange(len(m.x)) / SR, [0, 0.25, 0.95, d], [-0.6, -0.5, 0.5, 0.6])
        return m, {'pan': pan, 'rt': 1.0}

    def train(self, r, v):  # un avertisseur au loin, et le ta-tac… ta-tac des joints
        d = 1.3
        m = Mix(2.6).add(0, rolling(d, r), 0.1)
        for f, g in [(NOTE['G#4'], 0.17), (NOTE['B4'], 0.08)]:
            m.add(0, reed(f, d, swell(0.06, 0.78, 0.14), r), g)
        for at, g in [(0.18, 0.7), (0.244, 0.9), (0.715, 1), (0.779, 1)]:
            m.add(at, clack(r, **HEAVY), 0.38 * g)
        return m, {'wet': 1.6, 'rt': 0.55}


KITS = [Bois(), Bulles(), Cristal(), Arcade()]
COMMON = ['tap', 'main', 'seg0', 'seg1', 'seg2', 'on', 'off', 'open', 'close', 'snap', 'stop', 'go', 'step', 'soon', 'arrive', 'ok', 'error']
MODES = ['bus', 'tram', 'metro', 'rer', 'train']


def every():
    for kit in KITS:
        for n in COMMON:
            for v in range(VARIANTS.get(n, 1)):
                yield kit, n, v
    t = Transports()
    for n in MODES:
        yield t, n, 0
