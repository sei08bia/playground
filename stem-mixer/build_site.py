"""stem-mixer/ の画面を GitHub Pages 用に docs/ へ書き出す。
使い方: python3 stem-mixer/build_site.py <mixer の作業フォルダ（model/ ort/ がある所）>
- 外部 CDN の VexFlow を docs/vendor/ に置き換える（クロスオリジン分離のため）
- coi-serviceworker で COOP/COEP を付け、CPU のマルチスレッド計算を使えるようにする
- window.STEM_SITE=true で mp3 保存の欄を出す
"""
import os, shutil, sys
src = sys.argv[1]
here = os.path.dirname(os.path.abspath(__file__))
docs = os.path.join(os.path.dirname(here), "docs")
vendor = os.path.join(here, "vendor")
os.makedirs(os.path.join(docs, "vendor"), exist_ok=True)
page = open(os.path.join(src, "index.html"), encoding="utf-8").read()
page = page.replace('<script src="https://cdn.jsdelivr.net/npm/vexflow@4.2.3/build/cjs/vexflow.js"></script>', '<script src="vendor/vexflow.js"></script>')
head = ('<!doctype html><html lang="ja"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
        '<script src="coi-serviceworker.js"></script><script>window.STEM_SITE=true</script><script src="vendor/lame.min.js"></script>'
        '<style>:root{box-sizing:border-box;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>'
        '</head><body>\n')
open(os.path.join(docs, "index.html"), "w", encoding="utf-8").write(head + page + "\n</body></html>\n")
for f in ["worker.js", "kworker.js", "songs.json"]:
    shutil.copy(os.path.join(src, f), os.path.join(docs, f))
for d in ["ort", "model", "songs"]:
    if os.path.exists(os.path.join(docs, d)): shutil.rmtree(os.path.join(docs, d))
os.makedirs(os.path.join(docs, "ort"))
for f in ["ort.wasm.min.js", "ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm", "ort.webgpu.min.js", "ort-wasm-simd-threaded.jsep.mjs", "jsep0.wasm", "jsep1.wasm"]:
    shutil.copy(os.path.join(src, "ort", f), os.path.join(docs, "ort", f))
os.makedirs(os.path.join(docs, "model"))
for f in sorted(os.listdir(os.path.join(src, "model"))):
    if f.startswith(("part", "kara")) and f.endswith(".wasm"): shutil.copy(os.path.join(src, "model", f), os.path.join(docs, "model", f))
shutil.copytree(os.path.join(src, "songs", "sample"), os.path.join(docs, "songs", "sample"))
shutil.copy(os.path.join(vendor, "coi-serviceworker.js"), os.path.join(docs, "coi-serviceworker.js"))
for f in ["vexflow.js", "lame.min.js"]:
    shutil.copy(os.path.join(vendor, f), os.path.join(docs, "vendor", f))
open(os.path.join(docs, ".nojekyll"), "w").close()
print("built", docs)
