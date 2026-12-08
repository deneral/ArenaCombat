"""Generates the seamless hub textures (public/img/tex). Run: python3 tools/build-textures.py (needs numpy + pillow)."""
import numpy as np
from PIL import Image

N = 256
rng = np.random.default_rng(7)

def fbm(octaves, seed):
    """Seamless fractal noise via FFT-filtered white noise (wraps by construction)."""
    r = np.random.default_rng(seed)
    out = np.zeros((N, N))
    for i, (sigma, amp) in enumerate(octaves):
        n = r.standard_normal((N, N))
        f = np.fft.fft2(n)
        fx = np.fft.fftfreq(N)[:, None]; fy = np.fft.fftfreq(N)[None, :]
        g = np.exp(-(fx**2 + fy**2) * (2 * np.pi**2) * sigma**2)
        o = np.real(np.fft.ifft2(f * g))
        o = (o - o.mean()) / (o.std() + 1e-9)
        out += o * amp
    return out

def tint(base, lo, hi):
    t = (base - base.min()) / (base.max() - base.min())
    lo = np.array(lo, float); hi = np.array(hi, float)
    return (lo + (hi - lo) * t[..., None]).clip(0, 255).astype(np.uint8)

# dark stone / forge wall: coarse mottling + grain + faint cracks
coarse = fbm([(14, 1.0), (6, 0.7), (2.2, 0.35)], 1)
grain = fbm([(0.8, 1.0)], 2)
stone = coarse + grain * 0.35
img = tint(stone, (20, 17, 15), (44, 37, 31))
Image.fromarray(img).save('public/img/tex/stone.png', optimize=True)

# parchment / leather panel: warm fibres + stains
fib = fbm([(9, 0.8), (3, 0.6), (1.0, 0.5)], 3)
# stretch noise horizontally for a fibrous feel
fib2 = (fib + np.roll(fib, 5, axis=1) * 0.5)
img = tint(fib2, (92, 74, 52), (128, 104, 72))
Image.fromarray(img).save('public/img/tex/parchment.png', optimize=True)
print('textures ok')
