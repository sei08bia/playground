# パート別ミキサー

曲のファイルを画面に入れると、ブラウザの中で6つのパート（vocals, drums, bass, guitar, piano, other）に分け、パートごとに音量を変えて聞けるツール。曲は外に送られない。

- `index.html` … 画面。曲を読みこみ、約7.8秒ずつに区切って `worker.js` に渡し、結果を重ねてつなぐ。分けた曲は IndexedDB に3曲まで保存
- ベース TAB（`index.html` の中）… 五線譜（ヘ音記号・調号・リズム・休符・タイ）と TAB を VexFlow 4.2.3 で描く。E より低い音があれば5弦用。下書き（YIN で音の高さ、ドラムの立ち上がりから拍を追跡、16分音符に合わせ、手の移動が少ない弦・フレットを選ぶ）と、タップでの修正・小節のくり返し・テキストでのコピー
- `worker.js` … STFT / 逆STFT（JavaScript）と、ONNX Runtime Web (wasm) での Demucs 本体の実行
- `kworker.js` … ボーカルをメインとコーラスに分ける（UVR-MDX-NET KARA 2、MIT。ONNX は Hugging Face `musetric/uvr-mdxnet-kara2-onnx` の `kara2.onnx`）。`kara_ref.py` は Python の参照実装（ブラウザ版と一致を確認済み）
- `export_core.py` … Demucs の HTDemucs 6ソース版から、STFT を除いた本体を ONNX に書き出す（Hugging Face `adefossez/HTDemucs-6s` の `5c90dfd2.json` と `5c90dfd2.safetensors` を使う）
- `to_half.py` … 重みを fp16 で保存し、読みこみ時に fp32 へ Cast する形に変換（約60MB）
- `separate.py` … 同じことを Python で行う（確認用）
- `make_sample.py` … お試し用の短い曲（合成）を作る

## 公開に必要なファイル（リポジトリには入れていない）

```bash
python3 export_core.py && python3 to_half.py
split -b 12000000 -d -a 1 core16.onnx model/part   # part0..part4 → それぞれ .wasm の名前に変える（配信できる形式のため）
# ort/ に onnxruntime-web@1.20.1 の dist から ort.wasm.min.js, ort-wasm-simd-threaded.mjs, ort-wasm-simd-threaded.wasm を置く
```

`kara2.onnx` も 11MB ずつに分けて `model/kara0.wasm`〜`kara4.wasm` として載せる。GPU 用の `ort-wasm-simd-threaded.jsep.wasm` も `ort/jsep0.wasm`・`jsep1.wasm` に分ける。

著作権のある曲を分けたファイルはこのリポジトリに入れない。
