from PIL import Image, ImageDraw
import numpy as np, math
from pathlib import Path
# Static editorial illustration. Rotated, ridged toroidal membrane drawn as a cross-section study.
W,H=1120,530
im=Image.new("RGB",(W,H),"#202725")
d=ImageDraw.Draw(im)
for x in range(28,W,42):
    for y in range(24,H,42):
        d.ellipse((x,y,x+1.5,y+1.5),fill=(67,73,66))
u=np.linspace(0,2*np.pi,240)
def coords(t):
    q=t/(np.pi*2)
    envelope=.11+.81*np.exp(-((q-.34)/.16)**2)+.67*np.exp(-((q-.72)/.19)**2)
    axis_y= -.27*np.sin(q*np.pi*2-.6)+.15*np.sin(q*np.pi*4+.7)
    angle= .34+1.8*np.sin(q*np.pi*1.7-.75)
    lean= .4+.25*np.cos(q*np.pi*2)
    x=q*950+80 + 100*envelope*( np.cos(u)*np.cos(angle) - lean*np.sin(u)*np.sin(angle))
    y=274+axis_y*150 + 194*envelope*( np.cos(u)*np.sin(angle) + np.sin(u)*np.cos(angle)) 
    return list(zip(x.round().astype(int),y.round().astype(int))),float(q)
rings=[]
for i in range(183):
    t=i/182*(math.pi*2)
    pts,dep=coords(t)
    rings.append((dep,t,pts))
for dep,t,points in sorted(rings):
    glow=(1+math.cos(t-1.3))*.5
    tint=(1+math.sin(t-.25))*.5
    r=int(199+39*glow+12*tint)
    g=int(104+67*tint+26*glow)
    b=int(52+39*tint+24*glow)
    d.polygon(points,fill="#202725")
    d.line(points+[points[0]],fill=(r,g,b),width=2)
# register the frame as an illustration, no quantitative readouts
for xx,yy in [(48,44),(W-49,44),(48,H-45),(W-49,H-45)]:
    d.line((xx-7,yy,xx+7,yy), fill=(104,109,96),width=1)
    d.line((xx,yy-7,xx,yy+7),fill=(104,109,96),width=1)
im.save("public/art/wave-study.webp",quality=92,method=6)
