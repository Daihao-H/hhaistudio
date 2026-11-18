# -*- coding: utf-8 -*-
from pathlib import Path

asar = Path(r"C:\Users\USER\AppData\Local\Programs\HHAIStudio\resources\app.asar")
data_start = 3802020
with asar.open("rb") as f:
    f.seek(data_start + 103669801)
    js = f.read(3211292)

i = js.find(b"function FN({size")
print("FN( idx", i)
print(js[i : i + 800].decode("utf-8", errors="replace"))
print("==== png mentions ====")
start = 0
while True:
    k = js.find(b".png", start)
    if k < 0:
        break
    print(k, js[max(0, k - 80) : k + 20].decode("utf-8", errors="replace"))
    start = k + 1
