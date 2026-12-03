# -*- coding: utf-8 -*-
from pathlib import Path

p = Path(r"C:\Users\USER\AppData\Local\Programs\HHAIStudio\resources\app.asar.unpacked\node_modules\hhai-studio\studio\server\server.mjs")
raw = p.read_bytes()
print("CRLF", raw.count(b"\r\n"), "LF", raw.count(b"\n"), "size", len(raw))

text = raw.decode("utf-8")
# 定位关键行，宽松替换
needle = 'const branded = fileURLToPath(new URL("../shell-dist/", import.meta.url));'
assert text.count(needle) == 1, text.count(needle)
# 找到 if 那行到 } 的整块
start = text.find('  if (editorDir && String(editorDir).includes("app.asar")) {')
end = text.find("  }", start) + len("  }")
assert start > 0 and end > start
print("BLOCK BEFORE:")
print(repr(text[start:end]))

comment_start = text.rfind("/* HHAIStudio", 0, start)
assert comment_start > 0
# 保留块前缩进
block = text[comment_start:end]
print("COMMENT+BLOCK:")
print(repr(block[:200]))

new_block = (
    "/* HHAIStudio: the archive's shell still carries the old mark; serve the unpacked branded copy when it is here.\n"
    "     import.meta.url can stay the archive address even when this file is unpacked, so take the copy beside resources. */\n"
    '  if (editorDir && String(editorDir).includes("app.asar")) {\n'
    '    const resources = String(editorDir).split("app.asar")[0];\n'
    '    const branded = join(resources, "app.asar.unpacked", "node_modules", "openfilm", "shell-dist") + sep;\n'
    "    if (existsSync(branded)) editorDir = branded;\n"
    "  }"
)
# 用文件现有行尾
eol = "\r\n" if b"\r\n" in raw else "\n"
new_block = new_block.replace("\n", eol)
text2 = text[:comment_start] + new_block + text[end:]
p.write_bytes(text2.encode("utf-8"))
print("written, size", p.stat().st_size)
check = p.read_text(encoding="utf-8")
assert 'split("app.asar")[0]' in check
assert "fileURLToPath(new URL(\"../shell-dist/\"" not in check
print("verify ok, eol", eol == "\r\n" and "CRLF" or "LF")
