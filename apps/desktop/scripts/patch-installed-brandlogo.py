# -*- coding: utf-8 -*-
"""一次性：给已安装 HHAIStudio 的编辑器 dist 换左上角 BrandLogo 与 favicon（不动 asar）。"""
from pathlib import Path
from shutil import copyfile, copy2

DIST = Path(r"C:\Users\USER\AppData\Local\Programs\HHAIStudio\resources\app.asar.unpacked\node_modules\hhai-studio\studio\ui\dist")
JS = DIST / "assets" / "index-C2hVOloE.js"
SRC_PNG = Path(r"D:\HHAiStudio\packages\openfilm\studio\ui\dist\assets\brand-logo-DyMDrIIh.png")
SRC_FAV = Path(r"D:\HHAiStudio\packages\openfilm\studio\ui\public")

OLD = (
    'function mN({size:e=18}){const t=`hhai-gap-${w.useId().replace(/:/g,"")};'
    'return s.jsxs("svg",{width:e,height:e,viewBox:kJ,fill:"currentColor",className:"block shrink-0",'
    'role:"img","aria-label":"HHAIStudio",children:[s.jsxs("mask",{id:t,maskUnits:"userSpaceOnUse",'
    'x:"0",y:"0",width:"100",height:"100",children:[s.jsx("rect",{width:"100",height:"100",fill:"#fff"}),'
    's.jsx("path",{d:B8,stroke:"#000",strokeWidth:"7",strokeLinejoin:"round"})]}),'
    's.jsxs("g",{mask:`url(#${t})`,children:[s.jsx("rect",{x:"22",y:"12",width:"64",height:"20",rx:"5"}),'
    's.jsx("rect",{x:"25",y:"44",width:"47",height:"19",rx:"5"})]}),s.jsx("path",{d:B8})]})}'
)
NEW = (
    'function mN({size:e=18}){return s.jsx("img",{src:"/assets/brand-logo-DyMDrIIh.png",'
    'width:e,height:e,alt:"HHAIStudio",className:"block shrink-0",draggable:!1})}'
)

text = JS.read_text(encoding="utf-8")
start = text.find('function mN(')
end = text.find('function jO(', start)
print('mN range', start, end)
if start < 0 or end < 0 or 'viewBox:kJ' not in text[start:end]:
    raise SystemExit('mN NOT FOUND')
old_fn = text[start:end]
print('old fn:', old_fn[:120], '...')

bak = JS.with_suffix('.js.brand-bak')
copyfile(JS, bak)
print('backup ->', bak)

NEW_FN = (
    'function mN({size:e=18}){return s.jsx("img",{src:"/assets/brand-logo-DyMDrIIh.png",'
    'width:e,height:e,alt:"HHAIStudio",className:"block shrink-0",draggable:!1})}'
)
JS.write_text(text[:start] + NEW_FN + text[end:], encoding='utf-8')
print('patched mN')

# 资产与 favicon
copy2(SRC_PNG, DIST / "assets" / "brand-logo-DyMDrIIh.png")
for name in ("favicon-16.png", "favicon-32.png", "favicon-48.png"):
    copy2(SRC_FAV / name, DIST / name)
    print("copied", name)

# index.html favicon
idx = DIST / "index.html"
html = idx.read_text(encoding="utf-8")
old_link = None
for line in html.splitlines():
    if 'rel="icon"' in line or "rel='icon'" in line:
        old_link = line
        break
print("old icon line:", old_link)
if old_link and "favicon-16.png" not in html:
    new_links = (
        '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png">\n'
        '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">\n'
        '<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">'
    )
    html = html.replace(old_link, new_links)
    idx.write_text(html, encoding="utf-8")
    print("index.html favicons updated")
else:
    print("index.html already png or no svg icon line")

print("DONE")
