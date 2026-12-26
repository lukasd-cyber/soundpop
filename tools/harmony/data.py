import music21 as m, os, json, re, collections, warnings; warnings.filterwarnings('ignore')
from music21 import corpus, converter, harmony
T={'maj':(0,4,7),'min':(0,3,7),'dim':(0,3,6),'dom':(0,4,7,10)}
def quality(pcs,root):
    s={(p-root)%12 for p in pcs}
    if 3 in s and 6 in s and 7 not in s: return 'dim'
    if 4 in s: return 'maj'
    if 3 in s: return 'min'
    return None
songs=[]
def add(src,notes,key,mode,src_id):
    # notes: [midi, start, dur, chordroot, quality, strong] in quarter notes, key-relative
    if len(notes)<8: return
    songs.append(dict(src=src,id=src_id,key=key,mode=mode,notes=notes))
C=corpus.getComposer('bach'); n=0
for p in C:
    try:
        s=corpus.parse(p); ps=list(s.parts)
        if len(ps)!=4: continue
        k=s.analyze('key'); ch=s.chordify().flatten().getElementsByClass('Chord'); ch=[(float(c.offset),float(c.offset+c.quarterLength),c) for c in ch]
        bar=float(s.recurse().getElementsByClass('TimeSignature')[0].barDuration.quarterLength); alto=[(float(x.offset),float(x.offset+x.quarterLength),x.pitch.midi) for x in ps[1].flatten().notes if x.isNote]
        for part in (0,1,2):
            N=[]
            for x in ps[part].flatten().notes:
                if not x.isNote: continue
                a=float(x.offset); b=a+float(x.quarterLength); w=collections.Counter()
                for (ca,cb,c) in ch:
                    o=min(cb,b)-max(ca,a)
                    if o>0:
                        r=c.root().pitchClass; q=quality([y.pitchClass for y in c.pitches],r)
                        if q: w[(r,q)]+=o*(1.5 if c.isTriad() or c.isSeventh() else .5)
                if not w: continue
                (r,q),_=w.most_common(1)[0]; al=[y for (p0,p1,y) in alto if p0<=a+1e-3<p1]
                N.append([x.pitch.midi,a,b-a,r,q,1 if a%bar<1e-3 else 0,al[0] if al else 0])
            add('bach',N,k.tonic.pitchClass,k.mode,os.path.basename(str(p)))
        n+=1
    except Exception as e: pass
print('chorales',len(songs))
f=os.path.join(os.path.dirname(corpus.__file__),'nottingham-dataset','reelsa-c.abc')
o=converter.parse(f); sc=o.scores if hasattr(o,'scores') and o.scores else [o]
for i,s in enumerate(sc):
    try:
        k=s.analyze('key'); fl=s.flatten(); cs=[c for c in fl.getElementsByClass('ChordSymbol')]
        if len(cs)<4: continue
        cs=[(float(c.offset),c.root().pitchClass,quality([y.pitchClass for y in c.pitches],c.root().pitchClass)) for c in cs]; ts=fl.getElementsByClass('TimeSignature'); bar=float(ts[0].barDuration.quarterLength) if ts else 4.; N=[]
        for x in fl.notes:
            if isinstance(x,harmony.ChordSymbol) or not x.isNote: continue
            a=float(x.offset); c=[y for y in cs if y[0]<=a+1e-3]
            if not c or not c[-1][2]: continue
            N.append([x.pitch.midi,a,float(x.quarterLength),c[-1][1],c[-1][2],1 if a%bar<1e-3 else 0,0])
        add('folk',N,k.tonic.pitchClass,k.mode,str(i))
    except Exception as e: pass
json.dump(songs,open('songs.json','w')); c=collections.Counter(s['src'] for s in songs); print(c,sum(len(s['notes']) for s in songs))
q=collections.Counter(((n[3]-s['key'])%12,n[4]) for s in songs if s['mode']=='major' for n in s['notes']); t=sum(q.values()); print('major',[(k,round(v/t,3)) for k,v in q.most_common(12)])
q=collections.Counter(((n[3]-s['key'])%12,n[4]) for s in songs if s['mode']=='minor' for n in s['notes']); t=sum(q.values()); print('minor',[(k,round(v/t,3)) for k,v in q.most_common(12)])
