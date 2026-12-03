# -*- coding: utf-8 -*-
"""
HHAIStudio 已安装版壳层品牌替换（不碰 app.asar，不碰正在运行的旧 OpenFilm）。

做法：
1. 从 app.asar 原样抽出 shell/dist 到 openfilm/shell-dist/（openfilm 包本就 asarUnpack）
2. 把壳层 bundle 里两个内联 SVG BrandLogo（studio 的 gz、chat 的 FN）换成 <img>
3. 放入 brand-logo.png 与 favicon-16/32/48.png，改 index.html 的 favicon
4. server.mjs（unpacked）：editorDir 指向 asar 时改用 shell-dist；sendEditor 顺带能回 favicon 等公共文件

先备份再写；任一步失败就停，不半途硬写 server.mjs。
"""
from __future__ import annotations

import json
import shutil
import struct
from pathlib import Path

ASAR = Path(r"C:\Users\USER\AppData\Local\Programs\HHAIStudio\resources\app.asar")
UNPACKED_OPENFILM = Path(
    r"C:\Users\USER\AppData\Local\Programs\HHAIStudio\resources\app.asar.unpacked\node_modules\hhai-studio"
)
SRC_BRAND = Path(r"C:\Users\USER\Doubao\chats\2026-11-16\new-chat\HHAIStudio-icon")
SERVER = UNPACKED_OPENFILM / "studio" / "server" / "server.mjs"
SHELL_DIST = UNPACKED_OPENFILM / "shell-dist"


def read_asar_header() -> tuple[dict, int]:
    with ASAR.open("rb") as f:
        struct.unpack("<I", f.read(4))  # pickle 1 payload size, unused
        header_size = struct.unpack("<I", f.read(4))[0]
        header_buf = f.read(header_size)
        json_len = struct.unpack("<I", header_buf[4:8])[0]
        header = json.loads(header_buf[8 : 8 + json_len].decode("utf-8"))
        return header, 8 + header_size


def node_at(header: dict, path: str) -> dict:
    node = header["files"]
    for part in path.split("/"):
        node = node[part]["files"]
    return node


def extract_file(asar: Path, data_start: int, node: dict, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    with asar.open("rb") as f:
        f.seek(data_start + int(node["offset"]))
        dest.write_bytes(f.read(node["size"]))


def main() -> None:
    assert ASAR.is_file(), f"missing {ASAR}"
    assert SERVER.is_file(), f"missing {SERVER}"
    assert (SRC_BRAND / "HHAIStudio_icon_256.png").is_file()

    if SERVER.exists() and not (SERVER.parent / "server.mjs.brand-bak").exists():
        shutil.copy2(SERVER, SERVER.parent / "server.mjs.brand-bak")
        print("backup server.mjs -> server.mjs.brand-bak")

    header, data_start = read_asar_header()
    shell = node_at(header, "shell/dist")
    files: list[tuple[str, dict]] = []

    def collect(prefix: str, node: dict) -> None:
        for name, child in node.items():
            if "files" in child:
                collect(f"{prefix}/{name}", child["files"])
            else:
                files.append((f"{prefix}/{name}", child))

    collect("shell/dist", shell)
    print(f"asar shell/dist files: {len(files)}")

    if SHELL_DIST.exists():
        shutil.rmtree(SHELL_DIST)
    SHELL_DIST.mkdir(parents=True)

    js_path: Path | None = None
    html_path: Path | None = None
    for rel, node in files:
        dest = SHELL_DIST / rel[len("shell/dist/") :]
        extract_file(ASAR, data_start, node, dest)
        if dest.name == "index-CXahMp0Z.js":
            js_path = dest
        if dest.name == "index.html":
            html_path = dest
    assert js_path and html_path, "index js/html not extracted"
    print(f"extracted to {SHELL_DIST}")

    # --- BrandLogo: gz (studio) 与 FN (chat) ---
    js = js_path.read_bytes()

    gz_start = js.find(b"function gz({size:e=18}){const t=`hhai-gap-")
    assert gz_start >= 0, "gz not found"
    gz_end = js.find(b"function sJ(", gz_start)
    assert gz_end > gz_start, "gz end not found"
    old_gz = js[gz_start:gz_end]
    assert b"viewBox" in old_gz and old_gz.endswith(b"})]})}"), old_gz[-80:]
    new_gz = (
        b'function gz({size:e=18}){return a.jsx("img",{src:"/assets/brand-logo.png",'
        b'width:e,height:e,alt:"HHAIStudio",className:"block shrink-0",draggable:!1})}'
    )

    fn_start = js.find(b"function FN({size:e=18,className:t}){const n=`hhai-gap-")
    assert fn_start >= 0, "FN not found"
    fn_end = js.find(b"function voe(", fn_start)
    assert fn_end > fn_start, "FN end not found"
    old_fn = js[fn_start:fn_end]
    assert b"viewBox" in old_fn and old_fn.endswith(b"})]})}"), old_fn[-80:]
    new_fn = (
        b'function FN({size:e=18,className:t}){return a.jsx("img",{src:"/assets/brand-logo.png",'
        b'width:e,height:e,alt:"HHAIStudio",className:`block shrink-0 ${t??""}`.trim(),draggable:!1})}'
    )

    js_path.write_bytes(js[:gz_start] + new_gz + js[gz_end:fn_start] + new_fn + js[fn_end:])
    js_path.with_suffix(js_path.suffix + ".brand-bak").write_bytes(js)
    print(f"patched BrandLogo gz+FN in {js_path.name} (bak saved)")

    # --- favicon ---
    html = html_path.read_text(encoding="utf-8")
    old_link = None
    for line in html.splitlines():
        if 'rel="icon"' in line or "rel='icon'" in line:
            old_link = line
            break
    assert old_link, "favicon link not found"
    new_links = (
        '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png">\n'
        '  <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">\n'
        '  <link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">'
    )
    html = html.replace(old_link, new_links, 1)
    html_path.write_text(html, encoding="utf-8")
    print("patched index.html favicon")

    # --- 素材 ---
    shutil.copy2(SRC_BRAND / "HHAIStudio_icon_256.png", SHELL_DIST / "assets" / "brand-logo.png")
    shutil.copy2(SRC_BRAND / "HHAIStudio_icon_16.png", SHELL_DIST / "favicon-16.png")
    shutil.copy2(SRC_BRAND / "HHAIStudio_icon_32.png", SHELL_DIST / "favicon-32.png")
    shutil.copy2(SRC_BRAND / "HHAIStudio_icon_48.png", SHELL_DIST / "favicon-48.png")
    print("copied brand-logo.png + favicons")

    # --- server.mjs：redirect + 公共文件 ---
    text = SERVER.read_text(encoding="utf-8")

    anchor = "export async function startStudio({ port = 4748, key, openBrowser = systemBrowser, advertise = false, onQuit, stays = false, editorDir = EDITOR_DIR, working = () => [], askAgent, release } = {}) {\n  void refreshCommunity();"
    inject = (
        "export async function startStudio({ port = 4748, key, openBrowser = systemBrowser, advertise = false, onQuit, stays = false, editorDir = EDITOR_DIR, working = () => [], askAgent, release } = {}) {\n"
        "  void refreshCommunity();\n"
        "  /* HHAIStudio: the archive's shell still carries the old mark; serve the unpacked branded copy when it is here. */\n"
        '  if (editorDir && String(editorDir).includes("app.asar")) {\n'
        '    const branded = fileURLToPath(new URL("../shell-dist/", import.meta.url));\n'
        "    if (existsSync(branded)) editorDir = branded;\n"
        "  }"
    )
    assert text.count(anchor) == 1, f"startStudio anchor count={text.count(anchor)}"
    text = text.replace(anchor, inject, 1)

    send_anchor = """    res.writeHead(404).end();
    return;
  }
  const page = join(root, 'index.html');"""
    send_inject = """    res.writeHead(404).end();
    return;
  }
  /* public files beside index.html (the brand favicons), never a path that leaves this editor root */
  const publicFile = normalize(join(root, path.replace(/^\\/+/, "")));
  if (publicFile.startsWith(root) && existsSync(publicFile) && statSync(publicFile).isFile()) {
    res.writeHead(200, { "content-type": TYPES[/** @type {keyof typeof TYPES} */ (extname(publicFile))] ?? "application/octet-stream", "cache-control": "public, max-age=3600" });
    return res.end(readFileSync(publicFile));
  }
  const page = join(root, 'index.html');"""
    assert text.count(send_anchor) == 1, f"sendEditor anchor count={text.count(send_anchor)}"
    text = text.replace(send_anchor, send_inject, 1)

    SERVER.write_text(text, encoding="utf-8")
    print("patched server.mjs (editorDir redirect + public files)")

    # 回读校验
    check = SERVER.read_text(encoding="utf-8")
    assert 'includes("app.asar")' in check
    assert "publicFile" in check
    js2 = js_path.read_bytes()
    assert js2.count(b'src:"/assets/brand-logo.png"') == 2
    assert b"hhai-gap-" not in js2[gz_start : gz_start + 400]
    print("VERIFY OK")


if __name__ == "__main__":
    main()
