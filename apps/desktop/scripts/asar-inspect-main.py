# -*- coding: utf-8 -*-
import json
import struct
from pathlib import Path

ASAR = Path(r"C:\Users\USER\AppData\Local\Programs\HHAIStudio\resources\app.asar")
OUT = Path(r"D:\HHAiStudio\apps\desktop\scripts\asar-extract-tmp")
OUT.mkdir(exist_ok=True)

with ASAR.open("rb") as f:
    struct.unpack("<I", f.read(4))
    header_size = struct.unpack("<I", f.read(4))[0]
    header_buf = f.read(header_size)
    json_len = struct.unpack("<I", header_buf[4:8])[0]
    header = json.loads(header_buf[8 : 8 + json_len].decode("utf-8"))
    data_start = 8 + header_size


def get(rel: str) -> dict:
    node = header["files"]
    parts = rel.split("/")
    for i, part in enumerate(parts):
        entry = node[part]
        if i == len(parts) - 1:
            return entry
        node = entry["files"]
    raise KeyError(rel)


def extract(rel: str, dest: Path):
    node = get(rel)
    if node.get("unpacked"):
        srcp = Path(str(ASAR) + ".unpacked") / rel
        if srcp.is_file():
            dest.write_bytes(srcp.read_bytes())
            print("UNPACKED", rel, dest.stat().st_size)
            return
    with ASAR.open("rb") as f:
        f.seek(data_start + int(node["offset"]))
        dest.write_bytes(f.read(node["size"]))
        print("ASAR", rel, dest.stat().st_size, "unpacked", node.get("unpacked"))


extract("src/main.mjs", OUT / "main.mjs")
extract("src/studio-process.mjs", OUT / "studio-process.mjs")
extract("src/studio.mjs", OUT / "studio.mjs")
extract("package.json", OUT / "package.json")
extract("node_modules/hhai-studio/studio/server/main.mjs", OUT / "server-main.mjs")
print("shell/dist/index.html", {k: v for k, v in get("shell/dist/index.html").items() if k != "integrity"})
print("shell/dist/assets/index-CXahMp0Z.js", {k: v for k, v in get("shell/dist/assets/index-CXahMp0Z.js").items() if k != "integrity" and k != "blocks"})
