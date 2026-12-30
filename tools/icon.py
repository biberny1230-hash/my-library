from PIL import Image,ImageDraw
def mk(n):
  S=2048;im=Image.new('RGB',(S,S),'#1B1B1B');d=ImageDraw.Draw(im);u=S/512
  for x,w,h,c in[(84,20,250,'#fff'),(118,44,216,'#fff'),(176,18,286,'#fff'),(208,82,262,'#F23C00'),(304,20,296,'#fff'),(338,36,228,'#fff'),(388,40,272,'#fff')]: d.rectangle([x*u,(404-h)*u,(x+w)*u-1,404*u],fill=c)
  im.resize((n,n),Image.LANCZOS).save(f'icons/icon-{n}.png')
for n in(180,192,512):mk(n)
