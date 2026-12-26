import json, numpy as np, jax, jax.numpy as jnp, optax, sys
S=[s for s in json.load(open('songs.json'))]; rng=np.random.default_rng(0)
# chord classes per mode, as (root, quality) relative to the tonic. All fit the key, plus the major V that minor songs use.
MAJ=[(0,'maj'),(2,'min'),(4,'min'),(5,'maj'),(7,'maj'),(9,'min'),(11,'dim')]; MIN=[(0,'min'),(2,'dim'),(3,'maj'),(5,'min'),(7,'min'),(8,'maj'),(10,'maj'),(7,'maj')]
TR={'maj':(0,4,7),'min':(0,3,7),'dim':(0,3,6)}
def lab(s,n):
    L=MAJ if s['mode']=='major' else MIN; r=((n[3]-s['key'])%12,n[4]); return L.index(r) if r in L else -1
def feat(s):
    X=[];Y=[];N=s['notes']
    for i,n in enumerate(N):
        v=np.zeros(18,np.float32); v[(n[0]-s['key'])%12]=1; v[12]=s['mode']=='minor'; v[13]=np.log2(max(n[2],.125))/3; v[14]=n[5]; v[15]=1; v[16]=i==0 or n[1]-(N[i-1][1]+N[i-1][2])>.25; v[17]=0 if i==0 else np.clip((n[0]-N[i-1][0])/12,-1,1); X.append(v);Y.append(lab(s,n))
    return np.array(X),np.array(Y),np.array([n[2] for n in N],np.float32)
ids=sorted({s['id'] for s in S}); rng.shuffle(ids); test=set(ids[:len(ids)//7]); D=[(feat(s),s) for s in S]; tr=[d for d in D if d[1]['id'] not in test]; te=[d for d in D if d[1]['id'] in test]; print(len(tr),len(te))
L=64;H=40
def gru_init(k,i,h): a,b=jax.random.split(k); return dict(W=jax.nn.initializers.glorot_uniform()(a,(i,3*h)),U=jax.nn.initializers.orthogonal()(b,(h,3*h)),b=jnp.zeros(3*h))
def gru(p,x,m,rev):
    h=p['U'].shape[0]
    def st(c,z):
        x,m=z; g=x@p['W']+p['b']; u=c@p['U']; r=jax.nn.sigmoid(g[...,:h]+u[...,:h]); z_=jax.nn.sigmoid(g[...,h:2*h]+u[...,h:2*h]); n=jnp.tanh(g[...,2*h:]+r*u[...,2*h:]); o=((1-z_)*c+z_*n)*m[...,None]; return o,o
    xs=(jnp.moveaxis(x,1,0),jnp.moveaxis(m,1,0)); _,o=jax.lax.scan(st,jnp.zeros((x.shape[0],h)),xs,reverse=rev); return jnp.moveaxis(o,0,1)
def init(k):
    k=jax.random.split(k,5); g=jax.nn.initializers.glorot_uniform(); return dict(f1=gru_init(k[0],18,H),b1=gru_init(k[1],18,H),f2=gru_init(k[2],2*H,H),b2=gru_init(k[3],2*H,H),o=g(k[4],(2*H,8)),ob=jnp.zeros(8))
def fwd(p,x,m,key=None):
    def dr(h,k): return h if key is None else h*jax.random.bernoulli(k,.7,h.shape)/.7
    ks=(None,)*2 if key is None else jax.random.split(key,2)
    h=dr(jnp.concatenate([gru(p['f1'],x,m,False),gru(p['b1'],x,m,True)],-1),ks[0]); h=dr(jnp.concatenate([gru(p['f2'],h,m,False),gru(p['b2'],h,m,True)],-1),ks[1]); return h@p['o']+p['ob']
def batch(ds,n,aug):
    X=np.zeros((n,L,18),np.float32);M=np.zeros((n,L),np.float32);Y=np.zeros((n,L),int)-1;Dn=np.zeros((n,L),np.float32)
    for i in range(n):
        (x,y,d),_=ds[rng.integers(len(ds))]; a=rng.integers(max(1,len(x)-24)); x=x[a:a+L].copy(); k=len(x)
        if aug:
            if rng.random()<.5: x[:,14:16]=0                 # no beat information
            x[:,13]+=rng.normal(0,.25)+rng.normal(0,.08,k)     # other tempos, loose timing
            if rng.random()<.4: x[rng.random(k)<.15,16]=1      # breaths
        X[i,:k]=x;M[i,:k]=1;Y[i,:k]=y[a:a+L];Dn[i,:k]=np.minimum(d[a:a+L],2)
    return X,M,Y,Dn
def loss(p,k,X,M,Y,Dn):
    lg=fwd(p,X,M,k); minor=X[:,:1,12:13]; lg=lg.at[...,7].add(jnp.where(minor[...,0]>0,0,-1e9)); w=(Y>=0)*jnp.sqrt(Dn+.05); l=optax.softmax_cross_entropy_with_integer_labels(lg,jnp.maximum(Y,0)); return (l*w).sum()/w.sum()
opt=optax.chain(optax.clip_by_global_norm(1.),optax.adamw(optax.cosine_decay_schedule(4e-3,2600),weight_decay=2e-2)); key=jax.random.PRNGKey(1); p=init(key); st=opt.init(p)
@jax.jit
def step(p,st,k,X,M,Y,Dn): l,g=jax.value_and_grad(loss)(p,k,X,M,Y,Dn); u,st=opt.update(g,st,p); return optax.apply_updates(p,u),st,l
F=jax.jit(lambda p,x,m:fwd(p,x,m))
def ev(p,beat=True,verbose=False):
    ok=tot=nll=0; tone=base=0; prior=0
    for (x,y,d),s in te:
        x=x.copy(); 
        if not beat: x[:,14:16]=0
        n=len(x); pad=int(np.ceil(n/64)*64); X=np.zeros((1,pad,18),np.float32);X[0,:n]=x;Mk=np.zeros((1,pad),np.float32);Mk[0,:n]=1; g=np.array(F(p,X,Mk))[0,:n]
        if s['mode']!='minor': g[:,7]=-1e9
        q=np.exp(g-g.max(-1,keepdims=True)); q/=q.sum(-1,keepdims=True); L_=MAJ if s['mode']=='major' else MIN
        for i in range(n):
            if y[i]<0: continue
            w=d[i]; tot+=w; ok+=w*(q[i].argmax()==y[i]); nll-=w*np.log(q[i,y[i]]+1e-9)
            # harmony test: is a third below / chosen chord tone below really in the chord that was played?
            r,t=L_[y[i]]; real={(r+z)%12 for z in TR[t]}; me=(s['notes'][i][0]-s['key'])%12; sc=[0,2,4,5,7,9,11] if s['mode']=='major' else [0,2,3,5,7,8,10]
            if me in sc: base+=w*(sc[(sc.index(me)-2)%7] in real); tone+=w
            r2,t2=L_[q[i].argmax()]; pc=[(r2+z)%12 for z in TR[t2]]; c=min((z for z in pc if z!=me),key=lambda z:((me-z)%12 if (me-z)%12>=3 else 99)); 
            if me in sc: prior+=w*(c in real)
    return ok/tot,nll/tot,prior/tone,base/tone
import time; t=time.time(); best=(9,None)
for i in range(2601):
    key,k=jax.random.split(key); p,st,l=step(p,st,k,*batch(tr,48,True))
    if i%200==0:
        a,b=ev(p),ev(p,False); m=(a[1]+b[1])/2
        print(i,'loss %.3f'%l,'chord acc %.3f nll %.3f | harmony note fits: AI %.3f, plain thirds %.3f | without beat acc %.3f fits %.3f'%(*a,b[0],b[2]),'%.0fs'%(time.time()-t),flush=True)
        if m<best[0]: best=(m,jax.tree.map(np.array,p))
import pickle; pickle.dump(best[1],open('net.pkl','wb')); print('best',best[0],sum(x.size for x in jax.tree.leaves(best[1])),'parameters')
