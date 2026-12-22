"""Fabrique les fichiers de sons de l'appli.

    python3 tools/sons/build.py        (demande numpy, scipy et ffmpeg)

Écrit src/sounds/<ambiance>.ogg (Opus) et src/sounds/map.js, qui dit où commence chaque son.
"""
import json
import pathlib
import subprocess
import sys
import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from palettes import every
from synth import OUT

DEST = pathlib.Path(__file__).resolve().parents[2] / 'src' / 'sounds'
GAP = int(0.08 * OUT)  # silence entre deux sons : le codec ne déborde pas de l'un sur l'autre

DEST.mkdir(exist_ok=True)
tracks, where = {}, {}
for kit, name, v in every():
    y = kit.render(name, v)
    t = tracks.setdefault(kit.name, [np.zeros((2, GAP))])
    at = sum(p.shape[1] for p in t)
    where.setdefault(kit.name, {}).setdefault(name, []).append([round(at / OUT, 5), round(y.shape[1] / OUT, 4)])
    t += [y, np.zeros((2, GAP))]

for kit, parts in tracks.items():
    x = np.concatenate(parts, 1).T.astype('<f4')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'f32le', '-ar', str(OUT), '-ac', '2', '-i', '-', '-c:a', 'libopus', '-b:a', '80k', '-vbr', 'on',
                    '-compression_level', '10', '-map_metadata', '-1', '-fflags', '+bitexact', str(DEST / f'{kit}.ogg')], input=x.tobytes(), check=True)
    print(f'{kit:11} {len(x) / OUT:5.1f} s  {(DEST / f"{kit}.ogg").stat().st_size / 1024:5.0f} Ko')

lines = ['// Généré par tools/sons/build.py : pour chaque son, ses variantes [début, durée] en secondes.', 'export const MAP = {']
for kit, names in where.items():
    lines.append(f'  {kit}: {{')
    lines += [f'    {n}: {json.dumps(v)},' for n, v in names.items()]
    lines.append('  },')
(DEST / 'map.js').write_text('\n'.join(lines + ['};', '']))
