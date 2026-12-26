from PIL import Image,ImageDraw,ImageFont,ImageFilter
import numpy as np,sys
name=sys.argv[1]
sig,primary,number,brand,wear={
'warden':('4aa8ff','132951','07','SYSTEM PATROL',1),
'shuttle':('ff8a3a','df541c','26','VIA  /  TRANSIT',3),
'prospector':('ffd23a','edac16','84','DEEP  /  CORE',6),
'freighter':('ff3b22','9e3925','53','HELIX  /  LINE',4)}[name]
pal=['ecf6ff' if wear==1 else 'e4dfd2',primary,sig,'171a22','464d59','959b9f','102436','736053','22676b','d08b31']
rng=np.random.default_rng(36)
base,orm,height=[Image.new(m,(2048,2048)) for m in ['RGB','RGB','L']]
y,x=np.indices((512,512));edge=np.minimum.reduce([x,y,511-x,511-y])
for i,j in enumerate([*range(10),0,1,3,8,1,3]):
 b=Image.new('RGB',(512,512),'#'+pal[j]);h=Image.new('L',b.size,128)
 d=ImageDraw.Draw(b);g=ImageDraw.Draw(h)
 ink='#111927' if j in [0,2,5,9] or j==1 and wear==6 else '#f7f4e7'
 def mark(s,p):
  a=Image.new('L',(2400,300));ImageDraw.Draw(a).text((5,0),s,font=ImageFont.truetype('/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf',240),fill=255)
  b.paste(ink,p,a.crop(a.getbbox()).resize((p[2]-p[0],p[3]-p[1])))
 if i!=6:
  for k,c,v in [(10,'#13141a',61),(14,'#86888a',165)]:
   for dr,col in [(d,c),(g,v)]:dr.rounded_rectangle((k,k,511-k,511-k),22,outline=col,width=3)
  for u in (31,481):
   for v in (35,256,477):
    for r,c in [(6,73),(4,171),(2,49)]:
     g.ellipse((u-r,v-r,u+r,v+r),c);d.ellipse((u-r,v-r,u+r,v+r),(c,)*3)
  if i==10 or i==11:
   mark(number,(61,54,366,395));mark(brand,(59,420,451,462))
   for k in range(3):d.ellipse((388+10*k,167-k*54,428+10*k,207-k*54),'#'+sig)
  elif i==12:
   for k in range(-1,7):
    u=k*105;d.polygon([(u,20),(u+55,20),(u-102,491),(u-157,491)],'#ffbc26')
  elif i in [13,14]:
   mark(['KIVO','ARX'][i-13],(48,160,455,334))
   mark(['ORBITAL   CARGO','INTERSTELLAR'][i-13],(50,357,450,393))
   for k in range(3):d.ellipse((55+60*k,84-k*11,99+60*k,128-k*11),ink)
  elif i==15:
   for k in range(12):
    v=35+k*37;d.rounded_rectangle((30,v,482,v+25),7,'#414751');g.rectangle((30,v,482,v+25),88);g.line((30,v,482,v),190,3)
  else:
   mark('CAUTION    /    '+str(140+j),(53,32,155,44))
   for k in range(20):
    u=337+6*k;d.rectangle((u,454,u+int(rng.integers(1,6)),473),ink)
   for k in range(3):d.ellipse((48+16*k,463-4*k,59+16*k,474-4*k),ink)
  for k in range(wear*130):
   u,v=rng.integers(17,496),int(17+abs(rng.normal(0,9 if k%6 else 143)))
   if k%2:v=511-v
   if k%4<2:u,v=v,u
   p=(u,v,u+int(rng.integers(1,12)),v+int(rng.integers(-2,2)));d.line(p,'#93918b',1+k%2);g.line(p,102)
 dirt=np.exp(-edge/17)*(i!=6)
 n=(rng.normal(0,1.4,(512,1))+rng.normal(0,1.5,b.size)+np.array(Image.fromarray(rng.integers(0,15,(32,32),dtype='uint8')).resize(b.size))*wear/4.-wear*1.75)
 if i==6:n=(y-255)/20
 o=np.ones((512,512,3))*[255,[96,103,97,132,119,84,38,180,112,115][j],[51,65,42,143,190,217,118,44,72,64][j]]
 o[:,:,0]-=100*dirt;o[:,:,1]+=n*1.8+54*dirt
 if name=='prospector' and i in (7,8,9):
  rock=sum(np.array(Image.fromarray(rng.integers(0,100,(k,k),dtype='uint8')).resize(b.size),dtype=float)*f for k,f in [(8,.44),(32,.34),(128,.18),(512,.12)])
  b=Image.new('RGB',b.size,{7:'#745849',8:'#4f4842',9:'#383538'}[i])
  n=(rock-54)*1.63;dirt=0;h=Image.fromarray((rock+74).astype('uint8'))
  o[:]=[245,211,14]
 p=(i%4*512,i//4*512)
 base.paste(Image.fromarray(np.clip(np.array(b)+(n-(27+wear*7)*dirt)[:,:,None],0,255).astype('uint8')),p)
 orm.paste(Image.fromarray(np.clip(o,0,255).astype('uint8')),p);height.paste(h,p)
dy,dx=np.gradient(np.array(height.filter(ImageFilter.GaussianBlur(1)),dtype='float32'))
Image.fromarray(np.clip(np.stack([128-3*dx,128+3*dy,255-abs(dx)-abs(dy)],2),0,255).astype('uint8')).save('normal.png')
for im,path in [(base,'base'),(orm,'orm'),(base.resize((512,512)),'far')]:im.save(path+'.jpg',quality=94,subsampling=0)
