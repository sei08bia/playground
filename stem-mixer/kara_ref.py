import numpy as np, torch, onnxruntime as ort, subprocess, sys
N, HOP, CH = 5120, 1024, 261120
win = torch.hann_window(N)  # periodic
sess = ort.InferenceSession("kara2.onnx")
def sep_chunk(x):  # x: [2, CH] float32 (already peak-normalized)
    z = torch.stft(torch.from_numpy(x), N, HOP, window=win, center=True, pad_mode="reflect", return_complex=True)  # [2, 2561, 256]
    z = z[:, :2048, :]; z[:, :3, :] = 0
    inp = torch.stack([z[0].real, z[0].imag, z[1].real, z[1].imag])[None].numpy().astype(np.float32)
    out = sess.run(None, {"input": inp})[0][0]
    o = torch.zeros(2, 2561, 256, dtype=torch.complex64)
    o[0, :2048] = torch.complex(torch.from_numpy(out[0]), torch.from_numpy(out[1]))
    o[1, :2048] = torch.complex(torch.from_numpy(out[2]), torch.from_numpy(out[3]))
    return torch.istft(o, N, HOP, window=win, center=True, length=CH).numpy()
src = sys.argv[1]
a = np.frombuffer(subprocess.run(["ffmpeg","-v","error","-i",src,"-f","f32le","-ac","2","-ar","44100","-"],capture_output=True,check=True).stdout,np.float32).reshape(-1,2).T.copy()
x = a[:, 44100:44100+CH].copy(); x /= (np.abs(x).max() + 1e-9)
y = sep_chunk(x.astype(np.float32))
x.astype(np.float32).tofile("/home/user/mixer/test_chunk_in.f32"); y.astype(np.float32).tofile("/home/user/mixer/test_chunk_out.f32")
print("in rms", float(np.sqrt((x**2).mean())), "sep rms", float(np.sqrt((y**2).mean())))
