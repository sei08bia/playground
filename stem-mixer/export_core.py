import json, fractions, torch, numpy as np
from safetensors.torch import load_file
from demucs.htdemucs import HTDemucs
cfg=json.load(open("5c90dfd2.json")); kw=json.loads(cfg["kwargs"]); s=kw["segment"]; kw["segment"]=fractions.Fraction(s["numerator"],s["denominator"])
m=HTDemucs(**kw); m.load_state_dict(load_file("5c90dfd2.safetensors")); m.eval()
L=int(m.segment*m.samplerate); print("L",L)

class Core(torch.nn.Module):
    def __init__(s,m): super().__init__(); s.m=m
    def forward(s, mix, mag):
        m=s.m; x=mag; B,C,Fq,T=x.shape
        mean=x.mean(dim=(1,2,3),keepdim=True); std=x.std(dim=(1,2,3),keepdim=True); x=(x-mean)/(1e-5+std)
        xt=mix; meant=xt.mean(dim=(1,2),keepdim=True); stdt=xt.std(dim=(1,2),keepdim=True); xt=(xt-meant)/(1e-5+stdt)
        saved=[];saved_t=[];lengths=[];lengths_t=[]
        for idx,encode in enumerate(m.encoder):
            lengths.append(x.shape[-1]); inject=None
            if idx<len(m.tencoder):
                lengths_t.append(xt.shape[-1]); tenc=m.tencoder[idx]; xt=tenc(xt)
                if not tenc.empty: saved_t.append(xt)
                else: inject=xt
            x=encode(x,inject)
            if idx==0 and m.freq_emb is not None:
                frs=torch.arange(x.shape[-2]); emb=m.freq_emb(frs).t()[None,:,:,None].expand_as(x); x=x+m.freq_emb_scale*emb
            saved.append(x)
        x,xt=m.crosstransformer(x,xt)
        for idx,decode in enumerate(m.decoder):
            skip=saved.pop(-1); x,pre=decode(x,skip,lengths.pop(-1))
            offset=m.depth-len(m.tdecoder)
            if idx>=offset:
                tdec=m.tdecoder[idx-offset]; lt=lengths_t.pop(-1)
                if tdec.empty: pre=pre[:,:,0]; xt,_=tdec(pre,None,lt)
                else: skip=saved_t.pop(-1); xt,_=tdec(xt,skip,lt)
        S=len(m.sources); x=x.view(B,S,-1,Fq,T); x=x*std[:,None]+mean[:,None]
        xt=xt.view(B,S,-1,mix.shape[-1]); xt=xt*stdt[:,None]+meant[:,None]
        return x, xt

core=Core(m).eval()
torch.manual_seed(0); mix=torch.randn(1,2,L)*0.1
with torch.no_grad():
    ref=m(mix)
    z=m._spec(mix); mag=m._magnitude(z)
    print("mag",mag.shape)
    xs,xt=core(mix,mag)
    out=m._ispec(m._mask(z,xs),L)+xt
print("core vs full maxdiff",(out-ref).abs().max().item())
torch.onnx.export(core,(mix,mag),"core.onnx",input_names=["mix","mag"],output_names=["spec","wave"],opset_version=17,dynamo=False,do_constant_folding=False)
import onnxruntime as ort
sess=ort.InferenceSession("core.onnx")
a,b=sess.run(None,{"mix":mix.numpy(),"mag":mag.numpy()})
print("onnx diff",np.abs(a-xs.numpy()).max(),np.abs(b-xt.numpy()).max())
