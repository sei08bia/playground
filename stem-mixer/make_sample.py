# 音量ミキサーのお試し用に、6パートの短い曲を合成する（実在の曲ではない）
import numpy as np, subprocess, os, sys
sr=44100; bpm=100; beat=60/bpm; bars=8; T=bars*4*beat; n=int(T*sr)+sr
t=np.arange(n)/sr
out=sys.argv[1]
def f(m): return 440*2**((m-69)/12)
def env(L,a=0.005,d=0.3):
    x=np.arange(L)/sr; return np.minimum(x/a,1)*np.exp(-x/d)
def place(buf,sig,start):
    i=int(start*sr); j=min(len(buf),i+len(sig)); buf[i:j]+=sig[:j-i]
chords=[[48,52,55,60],[45,52,57,60],[41,48,53,57],[43,50,55,59]]
rng=np.random.default_rng(1)
S={k:np.zeros(n) for k in ["drums","bass","other","vocals","guitar","piano"]}
for b in range(bars):
    ch=chords[b%4]; t0=b*4*beat
    for q in range(8):  # hats
        L=int(.05*sr); place(S["drums"],rng.standard_normal(L)*env(L,.001,.015)*.15,t0+q*beat/2)
    for q in [0,2.5]:   # kick
        L=int(.4*sr); x=np.arange(L)/sr; place(S["drums"],np.sin(2*np.pi*(50*x+60*(1-np.exp(-x*30))/30))*env(L,.001,.15)*.9,t0+q*beat)
    for q in [1,3]:     # snare
        L=int(.25*sr); x=np.arange(L)/sr; place(S["drums"],(rng.standard_normal(L)*.5+np.sin(2*np.pi*190*x))*env(L,.001,.08)*.5,t0+q*beat)
    for q in range(8):  # bass
        L=int(beat/2*sr); x=np.arange(L)/sr; fr=f(ch[0]-12 + (12 if q in (3,7) else 0))
        place(S["bass"],(np.sin(2*np.pi*fr*x)+.3*np.sin(4*np.pi*fr*x))*env(L,.005,.25)*.5,t0+q*beat/2)
    for q in [0,1.5,2,3.5]:  # piano
        L=int(1.5*sr); x=np.arange(L)/sr; s=sum(sum(np.sin(2*np.pi*f(m+12)*h*x)/h**1.5 for h in (1,2,3,4)) for m in ch[1:])
        place(S["piano"],s*env(L,.003,.5)*.12,t0+q*beat)
    for q in range(8):  # guitar (Karplus-Strong)
        m=ch[[0,1,2,3,2,1,2,3][q]]+12; p=int(sr/f(m)); L=int(.8*sr)
        y=np.zeros(L); y[:p]=rng.uniform(-1,1,p)
        for i in range(p,L): y[i]=.497*(y[i-p]+y[i-p-1])
        place(S["guitar"],y*.25,t0+q*beat/2+.01)
    L=int(4*beat*sr); x=np.arange(L)/sr  # pad (other)
    s=sum(np.sin(2*np.pi*f(m)*x*(1+d))  for m in ch for d in (-.002,.002))
    place(S["other"],s*np.minimum(x/.8,1)*np.minimum((4*beat-x)/.4,1)*.05,t0)
mel=[(72,2),(74,1),(76,1),(76,2),(74,2),(72,2),(69,2),(72,4),(77,2),(76,1),(74,1),(72,2),(74,2),(76,3),(74,1),(72,4),(None,4)]
pos=0
for m,d in mel:  # vocals: vowel-like harmonics with vibrato
    dur=d*beat/2*2
    if m:
        L=int(dur*sr); x=np.arange(L)/sr; fr=f(m)*(1+.006*np.sin(2*np.pi*5.5*x)*np.minimum(x/.3,1))
        ph=2*np.cumsum(np.pi*fr/sr); form=lambda hz: np.exp(-((hz-700)/250)**2)+.6*np.exp(-((hz-1200)/300)**2)+.25*np.exp(-((hz-2600)/400)**2)
        s=sum(np.sin(h*ph)*form(f(m)*h)*1.0/h**.3 for h in range(1,14))
        place(S["vocals"],s*np.minimum(x/.04,1)*np.minimum((dur-x)/.08,1).clip(0)*.35,pos)
    pos+=dur
os.makedirs(out,exist_ok=True)
for k,v in S.items():
    pcm=np.stack([v,v],1).astype(np.float32).tobytes()
    subprocess.run(["ffmpeg","-v","error","-y","-f","f32le","-ac","2","-ar",str(sr),"-i","-","-t",str(T+1),"-b:a","128k",f"{out}/{k}.mp3"],input=pcm,check=True)
print("ok")
