# パート別ミキサー

曲を6つのパート（vocals, drums, bass, guitar, piano, other）に分け、パートごとに音量を変えて聞くツール。

- `index.html` … ミキサー画面（claude.ai のアーティファクトとして公開）。`songs.json` の曲を読みこむ
- `separate.py` … 曲を分ける。モデルは Demucs の HTDemucs 6ソース版（Hugging Face `adefossez/HTDemucs-6s` の `5c90dfd2.json` と `5c90dfd2.safetensors` を同じフォルダに置く）
- `make_sample.py` … お試し用の短い曲（合成）を作る

```bash
pip install demucs torch safetensors
python3 separate.py song.mp3 songs/<id>
```

分けた曲を `songs.json` に追加して、アーティファクトを公開しなおす。著作権のある曲を分けたファイルはこのリポジトリに入れない。
