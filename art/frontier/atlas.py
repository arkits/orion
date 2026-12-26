"""Paint, metal, glass, carbon scoring and geological trims."""
from PIL import Image,ImageDraw,ImageFont
import numpy as np,random,sys
from pathlib import Path
out=Path(sys.argv[1])
rng=np.random.default_rng(854)
random.seed(903)
maps=[Image.new('RGB',(2048,2048)) for _ in range(3)]
def noise(x,y=None):
 return np.array(Image.fromarray(rng.integers(0,255,(y or x,x),dtype='uint8')).resize((512,512),Image.Resampling.BICUBIC),dtype='f')/255-.5
for i,col in enumerate('dedbce 21232c 888e98 fc5020 efaa18 e8e3d7 22355d 18394b 484044 918880 463936 c4baa6 cd8035 98d7eb 97b72d 812568'.split()):
 im=Image.new('RGB',(512,512),'#'+col);height=Image.new('L',im.size,128)
 d=ImageDraw.Draw(im);h=ImageDraw.Draw(height)
 ink='#191a22'
 def label(p,s,size):
  d.text(p,s,font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Narrow Bold.ttf',size),fill=ink)
 if i==4:
  for x in range(-768,530,180):d.polygon([(x,0),(x+83,0),(x+534,512),(x+451,512)],ink)
 if i==5:
  label((52,47),'67',322);label((66,400),'V E C T O R    /   F R E I G H T',28)
  for x in range(372,454,6):d.rectangle((x,95,x+random.randint(1,5),362),ink)
  for j in range(3):d.ellipse((64+j*40,70-j*6,88+j*40,94-j*6),ink)
 if i==6:
  for x in range(0,513,64):
   d.line((x,0,x,512),'#8b8fb3',3);d.line((0,x,512,x),'#b6b7c3',2)
   for a in range(8,64,8):d.line((x+a,0,x+a,512),'#505e85')
 if i==7:
  for y in range(512):d.line((0,y,512,y),(12+int(42*(1-y/512)**4),21+int(91*(1-y/512)**4),31+int(110*(1-y/512)**4)))
 if i in (0,1,2,3,10,11):
  for pen,edge,shine in [(d,ink,'#bbb9af'),(h,65,165)]:
   pen.rounded_rectangle((16,16,495,495),20,outline=edge,width=6)
   pen.rounded_rectangle((23,23,488,488),14,outline=shine,width=2)
   if i in (0,3,11):pen.line([(20,352),(211,352),(252,393),(490,393)],edge,4)
   for x in (37,475):
    for y in (38,265,474):pen.ellipse((x-6,y-6,x+6,y+6),edge,shine,2)
  if i in (0,3,11):
   label((62,51),'NX   /  004',24)
   for j in range(6):d.rectangle((315,57+j*13,444,63+j*13),ink)
   for j in range(3):d.ellipse((70+j*28,444-j*5,87+j*28,461-j*5),ink)
  for j in range(170):
   x=random.choice([random.randrange(18,35),random.randrange(470,490)]);y=random.randrange(20,490)
   d.line((x,y,x+random.randint(-9,9),y+random.randint(2,17)),'#aaa7a2',2)
 stone=i in (8,9) or i>=12
 n=sum(noise(k)*a for k,a in [(7,39),(28,25),(90,20),(290,18),(512,15)])
 b=np.array(im,dtype='f')
 if stone:
  relief=n*.75+abs(noise(56))*40
  b+=relief[:,:,None]*1.3
 else:
  relief=np.array(height,dtype='f')+n*.09+noise(9,512)*3
  b+=(n*.33+noise(8,512)*12)[:,:,None]
  if i in (10,11):b*=np.clip(np.linspace(.04,1.1,512)[:,None]+n*.009,.06,1)[:,:,None]
 dy,dx=np.gradient(relief)
 v=np.stack([-dx,dy,np.full_like(dx,26)],2)
 orm=np.stack([np.clip(255+n*.35-(np.maximum(128-relief,0) if not stone else 0),130,255),n*.7+(202 if stone else 36 if i==7 else 113),np.full_like(n,8 if i in (8,9) else 210 if i in (2,7,12) else 90)],2)
 for dst,a in zip(maps,[b,128+126*v/np.linalg.norm(v,axis=2)[:,:,None],orm]):
  dst.paste(Image.fromarray(np.uint8(np.clip(a,0,255))),((i%4)*512,(i//4)*512))
for m,name in zip(maps,'BNO'):m.save(out/(name+'.jpg'),quality=89,subsampling=0)
