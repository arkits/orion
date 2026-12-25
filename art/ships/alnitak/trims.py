"""Generate the ceramic, cast metal, deck and stencil trims."""
from PIL import Image,ImageDraw,ImageFont
import numpy as np, random
random.seed(93)
rng=np.random.default_rng(93)
B=Image.new('RGB',(2048,2048),'#15161c')
H=Image.new('L',B.size,128)
O=Image.new('RGB',B.size,(255,158,70))
E=Image.new('RGB',B.size)
colors=['#34363e','#17171d','#74777a','#e4dfd2','#ff3b22','#846450','#24252a','#464850','#17171d','#e4dfd2','#ff3b22','#17171d','#17171d','#17171d','#17171d','#17171d']
for i,col in enumerate(colors):
 x=i%4*512;y=i//4*512
 b,h,o,e=[ImageDraw.Draw(im) for im in (B,H,O,E)]
 def box(a,c,d,f,t,level=128,orm=(255,145,90)):
  rect=(x+a,y+c,x+d,y+f)
  for canvas,fill in zip((b,h,o),(t,level,orm)):canvas.rectangle(rect,fill)
 def label(a,c,w,l,s,t='#ede7d6',lit=False):
  font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Narrow Bold.ttf',180)
  mask=Image.new('L',(2400,270))
  ImageDraw.Draw(mask).text((0,0),s,255,font=font)
  mask=mask.crop(mask.getbbox()).resize((w,l))
  B.paste(t,(x+a,y+c,x+a+w,y+c+l),mask)
  if lit:E.paste(t,(x+a,y+c,x+a+w,y+c+l),mask)
 box(0,0,511,511,col,128,(255,153 if i!=2 else 95,185 if i in (0,1,2,5,6,7) else 45))
 if i<8:
  for a in (5,9):
   for canvas,t in zip((b,h,o),('#131419' if a==5 else '#515256',65 if a==5 else 150,(136,190,110) if a==5 else (245,105,185))):
    canvas.rounded_rectangle((x+a,y+a,x+511-a,y+511-a),10,outline=t,width=3 if a==5 else 1)
  for j in range(220):
   a=random.randint(12,491);c=random.randint(9,16)
   if j%2:c=511-c
   if j%3==0:a,c=c,a
   box(a,c,a+random.randrange(1,7),c+random.randrange(2),'#92928c',117,(222,100,205))
  for a in (23,488):
   for c in (23,256,488):
    for r,t,v in ((6,'#090a0b',54),(4,'#959697',142),(2,'#21222b',86)):
     for canvas,f in ((b,t),(h,v)):canvas.ellipse((x+a-r,y+c-r,x+a+r,y+c+r),f)
  if i==6:
   for c in range(24,485,23):
    box(42,c,469,c+16,'#070809',52,(95,178,145))
    box(42,c,469,c+2,'#737780',157)
  if i==7:
   for c in range(42,480,26):
    for a in range(42,470,86):
     box(a,c,a+74,c+10,'#141419',72,(112,164,132))
     box(a,c+11,a+74,c+12,'#78787b',151)
  if i in (0,3,4):
   ink='#16171a' if i else '#9c9c98'
   label(52,454,76,14,'// Z01   SERVICE',ink)
   for a in range(52,136,4):box(a,435,a+random.randrange(3),448,ink)
 elif i in (8,9,10):
  ink='#17171d' if i else '#e4dfd2'
  if i==8:ink='#e4dfd2'
  label(38,46,430,327,'ζ-01',ink)
  label(45,406,416,44,'A L N I T A K   /   O R I O N',ink)
 elif i==11:
  for a in range(-400,600,122):
   for p in range(512):
    u=a+int(abs(p-256)*.74)
    if -58<u<512:box(max(u,0),p,min(u+58,511),p,'#d9c8a0')
 elif i in (12,13,14):
  label(30,44,196,64,['01 / AFT','02 / FWD','03 / SYS'][i-12],'#ff4526',True)
  label(30,160,450,174,['ARMOURY','BRIDGE','REACTOR'][i-12],lit=True)
  for a in range(32,475,14):box(a,398,a+random.randint(3,11),445,'#a6a49b')
 else:
  for a,c in ((96,306),(256,256),(416,206)):b.ellipse((x+a-54,y+c-54,x+a+54,y+c+54),'#eee9db')
A=np.asarray(B).astype(float)
noise=rng.normal(size=(2048,2048))
A[:1024]+=((noise[:1024]*2.3)+rng.normal(size=(1024,1))*1.9)[:,:,None]
for j in range(8):
 x=j%4*512;y=j//4*512
 a,c=np.indices((512,512))
 edge=np.minimum.reduce((a,c,511-a,511-c))
 grime=np.array(Image.fromarray(rng.normal(0,1,(40,40)).astype('f')).resize((512,512)))
 A[y:y+512,x:x+512]*=(1-.23*np.exp(-edge/25)*(1+.42*grime))[:,:,None]
R=np.array(O).astype(float)
R[:1024,:,1]+=noise[:1024]*4+rng.normal(0,6,(1024,1))
dy,dx=np.gradient(np.asarray(H).astype(float)/86)
N=np.stack((-dx,dy,np.ones_like(dx)),2)
N=N/np.linalg.norm(N,axis=2,keepdims=True)
for name,img in [('paint',Image.fromarray(A.clip(0,255).astype('B'))),('orm',Image.fromarray(R.clip(0,255).astype('B'))),('normal',Image.fromarray((128+127*N).astype('B'))),('emit',E)]:
 img.save(name+'.png',optimize=True)
