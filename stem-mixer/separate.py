"""曲を6つのパート(ドラム・ベース・ボーカル・ギター・ピアノ・その他)に分ける。
使い方: python3 separate.py 曲.mp3 出力フォルダ
"""
import json, sys, os, subprocess, fractions
import numpy as np, torch
from safetensors.torch import load_file
from demucs.htdemucs import HTDemucs
from demucs.apply import apply_model

HERE = os.path.dirname(os.path.abspath(__file__))
cfg = json.load(open(os.path.join(HERE, "5c90dfd2.json")))
kw = json.loads(cfg["kwargs"])
seg = kw["segment"]; kw["segment"] = fractions.Fraction(seg["numerator"], seg["denominator"])
model = HTDemucs(**kw)
model.load_state_dict(load_file(os.path.join(HERE, "5c90dfd2.safetensors")))
model.eval()

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
sr = 44100
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", src, "-f", "f32le", "-ac", "2", "-ar", str(sr), "-"],
                     capture_output=True, check=True).stdout
wav = torch.from_numpy(np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).T.copy())
ref = wav.mean(0); m, s = ref.mean(), ref.std() + 1e-8
torch.set_num_threads(os.cpu_count())
with torch.no_grad():
    stems = apply_model(model, ((wav - m) / s)[None], shifts=0, overlap=0.25, progress=True)[0] * s + m
for name, st in zip(model.sources, stems):
    pcm = st.clamp(-1, 1).T.contiguous().numpy().astype(np.float32).tobytes()
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ac", "2", "-ar", str(sr), "-i", "-",
                    "-b:a", "192k", os.path.join(out, f"{name}.mp3")], input=pcm, check=True)
    print("saved", name)
