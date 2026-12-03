# -*- coding: utf-8 -*-
from pathlib import Path

p = Path(r"C:\Users\USER\AppData\Local\Programs\HHAIStudio\resources\app.asar.unpacked\node_modules\hhai-studio\shell-dist")
print("files:")
for f in sorted(p.rglob("*")):
    if f.is_file():
        print(" ", f.relative_to(p), f.stat().st_size)

js = (p / "assets" / "index-CXahMp0Z.js").read_bytes()
print("gz studio fn", js.count(b"function gz({size"))
print("FN chat fn", js.count(b"function FN({size"))
print("img brand", js.count(b'src:"/assets/brand-logo.png"'))
print("hhai-gap left", js.count(b"hhai-gap"))
print("old viewBox left", js.count(b"8 6 84 92"))

i = js.find(b"function gz")
print("--- gz ---")
print(js[i : i + 240].decode("utf-8", errors="replace"))
i = js.find(b"function FN({size")
print("--- FN ---")
print(js[i : i + 300].decode("utf-8", errors="replace"))

print("--- index.html ---")
print((p / "index.html").read_text(encoding="utf-8")[:1500])

srv = Path(r"C:\Users\USER\AppData\Local\Programs\HHAIStudio\resources\app.asar.unpacked\node_modules\hhai-studio\studio\server\server.mjs")
text = srv.read_text(encoding="utf-8")
print("--- server startStudio head ---")
for i, line in enumerate(text.splitlines(), 1):
    if 123 <= i <= 135:
        print(f"{i}: {line}")
print("--- sendEditor public ---")
for i, line in enumerate(text.splitlines(), 1):
    if "publicFile" in line or "branded" in line:
        print(f"{i}: {line}")
