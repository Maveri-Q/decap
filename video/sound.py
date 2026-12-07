"""Music bed and sound effects, made from scratch with numpy (no outside samples). Writes music.wav."""
import json, wave, numpy as np

SR = 48000
tl = json.load(open("timeline.json"))
T = tl["total"] + 1.6
N = int(T * SR)
t = np.arange(N) / SR
rng = np.random.default_rng(7)
L = np.zeros(N); R = np.zeros(N)

def cue(scene_id, word, n=0):
    s = next(x for x in tl["scenes"] if x["id"] == scene_id)
    k = 0
    for w in s["words"]:
        if "".join(c for c in w["w"].lower() if c.isalnum()).startswith(word):
            if k == n: return s["start"] + w["t"]
            k += 1
    return None

def add(sig, at, gain=1.0, pan=0.0):
    i = int(at * SR)
    if i >= N: return
    sig = sig[: N - i]
    L[i:i + len(sig)] += sig * gain * (1 - max(0, pan))
    R[i:i + len(sig)] += sig * gain * (1 + min(0, pan))

def env(n, a=0.005, d=0.3):
    x = np.arange(n) / SR
    return np.minimum(1, x / a) * np.exp(-x / d)

def lowpass(x, cut):
    # one-pole low-pass
    a = np.exp(-2 * np.pi * cut / SR); y = np.zeros_like(x); acc = 0.0
    for i in range(len(x)):
        acc = (1 - a) * x[i] + a * acc; y[i] = acc
    return y

# --- drone: detuned saws on A1 and E2, slow swell ---
def saw(f): return 2 * ((t * f) % 1) - 1
drone = (saw(55) + saw(55.3) + 0.6 * saw(82.4) + 0.5 * np.sin(2 * np.pi * 27.5 * t))
# cheap low-pass by averaging (fast): moving average of 40 samples twice
k = np.ones(60) / 60
drone = np.convolve(np.convolve(drone, k, "same"), k, "same")
swell = 0.55 + 0.45 * np.sin(2 * np.pi * t / 9.0)
drone *= swell * 0.16
L += drone; R += drone * 0.96

# --- kick (heartbeat) from the title onward, 92 bpm ---
def kick():
    n = int(0.45 * SR); x = np.arange(n) / SR
    f = 42 + 90 * np.exp(-x * 28)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * env(n, 0.002, 0.16)
K = kick()
beat = 60 / 92
start = tl["scenes"][1]["start"]
end = next(x for x in tl["scenes"] if x["id"] == "close")["start"] + 2.5
b = start
while b < end:
    add(K, b, 0.55)
    b += beat

# --- ticks (closed hats) on 8ths during the middle ---
def tick():
    n = int(0.05 * SR); x = rng.standard_normal(n)
    x = x - np.convolve(x, np.ones(6) / 6, "same")  # crude high-pass
    return x * env(n, 0.001, 0.012)
hs = next(x for x in tl["scenes"] if x["id"] == "how")["start"]
he = next(x for x in tl["scenes"] if x["id"] == "close")["start"]
b = hs; i = 0
while b < he:
    add(tick(), b, 0.10 if i % 2 else 0.05, pan=0.3 if i % 2 else -0.3)
    b += beat / 2; i += 1

# --- impact: sub boom + noise crack ---
def impact(size=1.0):
    n = int(1.6 * SR); x = np.arange(n) / SR
    boom = np.sin(2 * np.pi * (38 + 60 * np.exp(-x * 9)) * x) * env(n, 0.002, 0.5)
    nz = rng.standard_normal(n) * env(n, 0.001, 0.08)
    return (boom * 0.9 + nz * 0.35) * size

# --- whoosh/riser into a moment ---
def riser(dur=1.2):
    n = int(dur * SR); x = np.arange(n) / SR
    nz = rng.standard_normal(n)
    nz = np.convolve(nz, np.ones(12) / 12, "same")
    return nz * (x / dur) ** 2.5 * 0.9

# --- glitch: bit-crushed stutter ---
def glitch(dur=0.25):
    n = int(dur * SR); x = rng.standard_normal(n // 400 + 1).repeat(400)[:n]
    sq = np.sign(np.sin(2 * np.pi * 180 * np.arange(n) / SR))
    return (x * 0.5 + sq * 0.3) * env(n, 0.001, dur / 2)

for s in tl["scenes"][1:]:
    add(riser(0.6), s["start"] - 0.6, 0.18)
    add(impact(0.55), s["start"], 0.6)
    add(glitch(0.18), s["start"], 0.22)

for sid, w, size in [("cold", "who", 1.0), ("cold", "chip", 0.8), ("title", "until", 0.9), ("title", "decap", 1.3),
                     ("how", "no", 0.7), ("how", "just", 0.8), ("crunchy", "prize", 1.1), ("finding", "fell", 1.0),
                     ("human", "one", 0.8), ("close", "decap", 1.0), ("close", "crack", 1.3), ("close", "own", 1.5)]:
    c = cue(sid, w)
    if c is None: continue
    add(riser(0.9), c - 0.9, 0.22)
    add(impact(size), c, 0.75)
    add(glitch(0.22), c, 0.25)

# small digital blips for each escrows/vaults/agent and stat cards
for sid, words in [("cold", ["escrows", "vaults", "agent"]), ("crunchy", ["sixty", "over", "twenty", "two", "thirty"]), ("stack", ["eight", "answers", "whole", "every"])]:
    for w in words:
        c = cue(sid, w)
        if c is None: continue
        n = int(0.12 * SR); x = np.arange(n) / SR
        add(np.sin(2 * np.pi * 1320 * x) * env(n, 0.001, 0.04) + np.sin(2 * np.pi * 660 * x) * env(n, 0.001, 0.06), c, 0.18)

# fade out at the end
fo = int((tl["total"] + 0.2) * SR)
fade = np.ones(N); fade[fo:] = np.linspace(1, 0, N - fo)
fin = np.minimum(1, t / 1.5)
L *= fade * fin; R *= fade * fin
peak = max(np.abs(L).max(), np.abs(R).max())
L /= peak / 0.9; R /= peak / 0.9
st = np.stack([L, R], 1)
pcm = (st * 32767).astype(np.int16)
with wave.open("music.wav", "wb") as f:
    f.setnchannels(2); f.setsampwidth(2); f.setframerate(SR); f.writeframes(pcm.tobytes())
print("music.wav", round(T, 1), "s")
