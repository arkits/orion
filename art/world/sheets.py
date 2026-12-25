"""Generate shared industrial trim and rock maps. Requires Pillow and NumPy."""
from PIL import Image,ImageDraw,ImageFont,ImageFilter
import numpy as np, random,sys,pathlib
p=pathlib.Path(sys.argv[1])
random.seed(131)
rng=np.random.default_rng(784)
def noise(n):
 a=Image.fromarray(rng.integers(0,255,(n,n),dtype='uint8'))
 return np.array(a.resize((2048,2048),Image.Resampling.BICUBIC),dtype='f')/255-.5
def save(name,a):
 Image.fromarray(np.uint8(np.clip(a,0,255))).save(p/(name+'.png'))
def surface(name,h,base,metal):
 y,x=np.gradient(h)
 normal=np.stack([-x,-y,np.ones_like(h)*25],axis=2)
 normal/=np.linalg.norm(normal,axis=2)[:,:,None]
 save(name+'N',128+np.round(normal*31)*4)
 save(name+'B',base)
 save(name+'O',np.stack([np.minimum(255,base+55),np.round((245-base*.43)/8)*8,np.full_like(h,metal)],axis=2))
if 'stone' in sys.argv:
 # periodic relief
 def tile(n):
  a=rng.integers(0,255,(n,n),dtype='uint8')
  return np.array(Image.fromarray(np.tile(a,(3,3))).resize((3072,3072),Image.Resampling.BICUBIC).crop((1024,1024,2048,2048)),dtype='f')/255-.5
 h=sum(abs(tile(n))*s for n,s in [(9,40),(33,47),(85,39),(260,38),(640,23)])
 surface('stone',h, np.round((88+h*1.6)/6)*6,12)
 quit()
h=Image.new('L',(2048,2048),130)
b=Image.new('L',h.size,225)
e=Image.new('RGB',h.size)
d=ImageDraw.Draw(e)
for j in range(64):
 for i in range(32):
  x,y=i*64,j*32
  if random.random()<.7:d.rectangle((x+6,y+6,x+random.choice([22,48,55]),y+18),random.choice(['#99eaff','#608292','#ffe3ac','#456678','#c3efff']))
for j in range(4):
 for i in range(4):
  x,y=i*512,j*512
  for img,c,edge,rivet in [(h,130,73,70),(b,random.randrange(192,239),78,68)]:
   a=ImageDraw.Draw(img)
   a.rounded_rectangle((x,y,x+511,y+511),20,fill=c,outline=edge,width=5)
   a.rounded_rectangle((x+6,y+6,x+505,y+505),14,outline=c+16,width=2)
   for u in [20,492]:
    for v in [20,492,256]:
     a.ellipse((x+u-5,y+v-5,x+u+5,y+v+5),fill=rivet,outline=245)
   if (i+j)%3==0:
    for k in range(7):a.rounded_rectangle((x+345,y+35+k*12,x+468,y+42+k*12),3,fill=edge)
   if i%2:
    a.line((x+3,y+365,x+230,y+365,x+280,y+415,x+509,y+415),edge,4)
  a=ImageDraw.Draw(b)
  if j%2:
   a.text((x+45,y+43),'//  R-'+str(i)+str(j)+'   +',font=ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf',21),fill=86)
   for k in range(25):a.line((x+45+k*4,y+76,x+45+k*4,y+89),90,random.randint(1,4))
  for k in range(120):
   u=x+random.randint(8,493);v=y+random.choice([random.randint(4,12),random.randint(495,508)])
   a.line((u,v,u+random.randint(1,8),v-2),random.choice([124,255]),2)
e.save(p/'lights.png')
grain=noise(128)*9+noise(27)*19+noise(1024)*6+rng.normal(0,1.4,(2048,1))
surface('skin',np.array(h.filter(ImageFilter.GaussianBlur(1.7)),dtype='f'),np.round((np.array(b)+grain)/6)*6,164)
