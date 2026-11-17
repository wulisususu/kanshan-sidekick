"""为 content.json 里每一句台词（含追问回答）生成刘看山配音和逐词时间轴。

用法：python scripts/gen_tts.py [--voice zh-CN-YunxiaNeural] [--force] [--proxy http://127.0.0.1:18080]
输出：public/audio/<lineId>.mp3 与 src/audio.json（{lineId: {duration, words:[[startMs, endMs, text], ...]}}）
免费的 Edge 在线神经语音，无需 API Key；已有且文本未变的句子会跳过。
"""
import argparse
import asyncio
import hashlib
import json
import os
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "src" / "content.json"
OUT_DIR = ROOT / "public" / "audio"
MANIFEST = ROOT / "src" / "audio.json"


def iter_lines(content):
    for scene in content["scenes"].values():
        for line in scene["lines"]:
            yield line
        for fu in scene.get("followups", []):
            yield fu["a"]


async def synth(line, voice, rate, pitch, proxy=None):
    text = line.get("say") or line["text"]
    comm = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch, boundary="WordBoundary", proxy=proxy)
    audio = bytearray()
    words = []
    async for chunk in comm.stream():
        if chunk["type"] == "audio":
            audio.extend(chunk["data"])
        elif chunk["type"] == "WordBoundary":
            start = chunk["offset"] / 10_000  # 100ns -> ms
            words.append([round(start), round(start + chunk["duration"] / 10_000), chunk["text"]])
    return bytes(audio), words


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--voice", default="zh-CN-YunxiaNeural")
    ap.add_argument("--rate", default="+4%")
    ap.add_argument("--pitch", default="+6Hz")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--proxy", default=os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy"), help="访问 Edge 语音服务的 HTTP 代理（默认读 HTTPS_PROXY）")
    args = ap.parse_args()

    content = json.loads(CONTENT.read_text(encoding="utf-8"))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {}

    for line in iter_lines(content):
        text = line.get("say") or line["text"]
        key = hashlib.sha1(f"{args.voice}|{args.rate}|{args.pitch}|{text}".encode()).hexdigest()[:12]
        mp3 = OUT_DIR / f"{line['id']}.mp3"
        if not args.force and mp3.exists() and manifest.get(line["id"], {}).get("key") == key:
            continue
        for attempt in range(3):
            try:
                audio, words = await synth(line, args.voice, args.rate, args.pitch, args.proxy)
                break
            except Exception as e:  # 网络抖动重试
                print(f"retry {line['id']}: {e}")
                await asyncio.sleep(2)
        else:
            raise SystemExit(f"TTS failed: {line['id']}")
        mp3.write_bytes(audio)
        duration = words[-1][1] + 250 if words else 0
        manifest[line["id"]] = {"key": key, "duration": duration, "words": words}
        print(f"ok {line['id']}  {duration / 1000:.1f}s  {len(words)} words")

    MANIFEST.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"manifest: {len(manifest)} lines")


if __name__ == "__main__":
    asyncio.run(main())
