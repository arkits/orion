from PIL import Image,ImageDraw,ImageFont,ImageFilter
import numpy as np
import os
os.chdir(os.path.dirname(__file__))
rng=np.random.default_rng(310)
palette=['#e4dfd2','#191b23','#d2ff3c','#515664','#8d9195','#302f36','#73513c','#bbb9ae']
base=Image.new('RGB',(2048,2048))
orm=Image.new('RGB',base.size)
height=Image.new('L',base.size,128)
emit=Image.new('RGB',base.size)
def font(n):return ImageFont.truetype('/System/Library/Fonts/Supplemental/DIN Condensed Bold.ttf',n)
for t in range(16):
    p=(t%4*512,t//4*512)
    j=t if t<8 else [2,0,1,1,1,1,0,1][t-8]
    ink='#151620' if j in (2,0) else '#e4dfd2'
    b=Image.new('RGB',(512,512),palette[j]);d=ImageDraw.Draw(b)
    h=Image.new('L',b.size,128);g=ImageDraw.Draw(h)
    e=Image.new('RGB',b.size);l=ImageDraw.Draw(e)
    if t<8:
        for k in [10,15]:
            g.rounded_rectangle((k,k,511-k,511-k),22,outline=60 if k==10 else 167,width=3)
            d.rounded_rectangle((k,k,511-k,511-k),22,outline='#101219' if k==10 else '#93938b',width=2)
        for x in (34,478):
            for y in (34,478,256):
                for r,c in [(7,41),(5,156),(2,60)]:
                    g.ellipse((x-r,y-r,x+r,y+r),c);d.ellipse((x-r,y-r,x+r,y+r),(c,c,c))
        for i in range(210):
            x=int(rng.integers(20,490));y=int(rng.normal(16,6))
            if i%2:y=512-y
            d.line((x,y,x+int(rng.integers(2,11)),y-1),'#9a9892')
        d.text((52,27),['MK 03   //   NO STEP','ACCESS   +   031','INTAKE   ///','TITANIUM','RELEASE','LOCK','H - 2','ORION'][j],font=font(12),fill=ink)
        for i in range(7):d.rectangle((385+i*7,474,389+i*7,480),ink)
    elif t in [8,9,10]:
        mask=Image.new('L',(800,650));m=ImageDraw.Draw(mask)
        m.text((400,325),'03',font=font(760),fill=255,anchor='mm',stroke_width=9)
        mask=mask.crop(mask.getbbox()).resize((418,390))
        b.paste(ink,(47,52),mask)
        d.text((48,448),'M I N T A K A    /    S E R I E S    0 3',font=font(22),fill=ink)
    elif t==11:
        for y in range(8):
            for x in range(6):
                a=22+x*80;r=19+y*60
                d.rounded_rectangle((a,r,a+65,r+45),5,'#424754',outline='#747879')
                d.text((a+6,r+5),'ABCD1234'[y]+str(x),font=font(20),fill=ink)
                l.rectangle((a+6,r+32,a+55,r+36),'#ccff44' if x%3 else '#eefafa')
    elif t in (12,14):
        for i in range(3):d.ellipse((40+i*144,130-32*i,160+i*144,250-32*i),ink)
        d.text((35,260),'MINTAKA',font=font(141),fill=ink)
        for i in range(72):
            x=38+i*6;d.rectangle((x,415,x+int(rng.integers(1,6)),462),ink)
    elif t==13:
        for i,s in enumerate(['03  /  ORION','CABIN','+   FLIGHT DECK','AUTHORIZED CREW ONLY']):
            d.text((38,[40,139,325,415][i]),s,font=font([68,169,60,39][i]),fill='#d2ff3c' if i==2 else ink)
    else:
        for i in range(-2,7):
            x=i*110;d.polygon([(x,0),(x+57,0),(x-130,512),(x-187,512)],'#d2ff3c')
    yy,xx=np.indices((512,512));dist=np.minimum.reduce([xx,yy,511-xx,511-yy])
    grime=np.exp(-dist/19) if t<8 else 0
    noise=rng.normal(0,1.2,(512,1))+rng.normal(0,1,(512,512))+np.asarray(Image.fromarray(rng.integers(0,12,(32,32),dtype=np.uint8)).resize(b.size)).astype(float)-6
    base.paste(Image.fromarray(np.clip(np.array(b)+(.75*noise-35*grime)[:,:,None],0,255).astype('uint8')),p)
    o=np.ones((512,512,3))*[255,[104,123,91,125,87,178,109,144][j],[52,148,41,201,226,35,175,72][j]]
    o[:,:,0]-=95*grime;o[:,:,1]+=noise*2+40*grime
    orm.paste(Image.fromarray(np.clip(o,0,255).astype('uint8')),p)
    height.paste(h,p);emit.paste(e,p)
dy,dx=np.gradient(np.array(height.filter(ImageFilter.GaussianBlur(1))).astype(float))
normal=Image.fromarray(np.clip(np.stack([-dx*3,dy*3,255-np.abs(dx)-np.abs(dy)],2)+[128,128,0],0,255).astype('uint8'))
for im,name in [(normal,'normal'),(orm,'orm'),(emit,'light'),(base,'paint')]:im.save(name+'.png',compress_level=6)
base.resize((256,256),Image.Resampling.LANCZOS).save('distance.png')
