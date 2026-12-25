"""Subsets FluidR3_GM (rendered by gleitz/midi-js-soundfonts) into small per-instrument JSON packs."""
import json,re,urllib.request,concurrent.futures as cf
BASE='https://raw.githubusercontent.com/gleitz/midi-js-soundfonts/gh-pages/FluidR3_GM/%s-mp3.js'
R={'acoustic_grand_piano':(24,100,4),'electric_piano_1':(28,96,5),'acoustic_guitar_nylon':(40,84,4),'acoustic_guitar_steel':(40,84,4),'electric_guitar_clean':(40,84,4),'distortion_guitar':(40,80,5),'string_ensemble_1':(36,96,5),'violin':(55,96,5),'cello':(36,72,5),'pizzicato_strings':(36,88,5),'choir_aahs':(43,84,5),'trumpet':(54,84,5),'flute':(60,96,5),'tenor_sax':(44,76,5),'acoustic_bass':(28,60,4),'electric_bass_finger':(28,60,4),'music_box':(60,96,6),'vibraphone':(53,89,6),'church_organ':(36,96,6)}
N={'C':0,'Db':1,'D':2,'Eb':3,'E':4,'F':5,'Gb':6,'G':7,'Ab':8,'A':9,'Bb':10,'B':11}
def go(n):
    lo,hi,st=R[n]
    t=urllib.request.urlopen(BASE%n,timeout=120).read().decode()
    d={}
    for k,o,b in re.findall(r'"([A-G]b?)(\d)": "data:audio/mp3;base64,([^"]+)"',t):
        m=N[k]+12*(int(o)+1)
        if lo<=m<=hi and (m-lo)%st==0:d[m]=b
    json.dump(d,open(f'public/samples/{n}.json','w'),separators=(',',':'));return n,len(d)
with cf.ThreadPoolExecutor(6) as e:
    for r in e.map(go,R):print(*r)
