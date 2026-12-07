"""Voice for each scene with edge-tts, plus word timings for captions. Writes vo/<id>.mp3 and timeline.json."""
import asyncio, json, subprocess, os
import edge_tts

VOICE = "en-US-AndrewMultilingualNeural"
here = os.path.dirname(os.path.abspath(__file__))
scenes = json.load(open(os.path.join(here, "script.json"), encoding="utf-8"))

def dur(p):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p]).decode().strip())

async def one(s):
    for k in range(6):
        try:
            return await once(s)
        except Exception as e:
            print("retry", s["id"], k, type(e).__name__)
            await asyncio.sleep(2)
    raise SystemExit("voice failed")

async def once(s):
    out = os.path.join(here, "vo", s["id"] + ".mp3")
    c = edge_tts.Communicate(s["text"], VOICE, rate="-4%", pitch="-2Hz", boundary="WordBoundary")
    words = []
    with open(out, "wb") as f:
        async for ch in c.stream():
            if ch["type"] == "audio":
                f.write(ch["data"])
            elif ch["type"] == "WordBoundary":
                words.append({"w": ch["text"], "t": ch["offset"] / 1e7, "d": ch["duration"] / 1e7})
    return out, words

async def main():
    t = 0.8  # a beat of silence before the first line
    timeline = []
    for s in scenes:
        out, words = await one(s)
        d = dur(out)
        timeline.append({"id": s["id"], "start": round(t, 3), "dur": round(d, 3), "end": round(t + d + s["gap"], 3), "words": words})
        t += d + s["gap"]
    json.dump({"total": round(t, 3), "scenes": timeline}, open(os.path.join(here, "timeline.json"), "w"), indent=1)
    print("total", round(t, 1), "s")
    for x in timeline:
        print(x["id"], x["start"], x["dur"], len(x["words"]))

asyncio.run(main())
