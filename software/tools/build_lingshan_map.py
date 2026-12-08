"""Bake the offline GCJ-02 map from a WGS84 OSM XML extract around Lingshan.
Input: OSM bbox 120.080,31.410,120.110,31.445 (west,south,east,north).
Data © OpenStreetMap contributors, https://www.openstreetmap.org/copyright
Run with Python, Pillow and an OSM XML path as the first argument.
"""
import json
import math
import sys
from pathlib import Path
from xml.etree import ElementTree as ET
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1] / 'miniprogram'
PI = math.pi

def gcj(lon, lat):
    x, y = lon - 105, lat - 35
    sin = lambda a: math.sin(a * PI)
    common = (20*sin(6*x) + 20*sin(2*x))*2/3
    dy = -100+2*x+3*y+.2*y*y+.1*x*y+.2*math.sqrt(abs(x))+common
    dy += (20*sin(y)+40*sin(y/3)+160*sin(y/12)+320*sin(y/30))*2/3
    dx = 300+x+2*y+.1*x*x+.1*x*y+.1*math.sqrt(abs(x))+common
    dx += (20*sin(x)+40*sin(x/3)+150*sin(x/12)+300*sin(x/30))*2/3
    rad = math.radians(lat)
    m = 1-.006693421622965943*math.sin(rad)**2
    return (lon+math.degrees(dx*math.sqrt(m)/(6378245*math.cos(rad))),
            lat+math.degrees(dy*m**1.5/(6378245*(1-.006693421622965943))))

def baidu_point(x, y):
    # BD09MC -> BD09LL, coefficients for 30–45 degrees north.
    c = [-1.981981304930552e-8,8.983055099779535e-6,0.03278182852591,
         40.31678527705744,0.65659298677277,-4.44255534477492,0.85341911805263,
         0.12923347998204,-0.04625736007561,4482777.06]
    lon = c[0]+c[1]*x
    lat = sum(c[i+2]*(y/c[9])**i for i in range(7))
    x,y = lon-.0065,lat-.006
    z = math.hypot(x,y)-.00002*math.sin(y*PI*3000/180)
    t = math.atan2(y,x)-.000003*math.cos(x*PI*3000/180)
    return z*math.cos(t), z*math.sin(t)

def centroid(points):
    # Area-weighted centroid in a local coordinate frame.
    x0,y0=points[0]
    ring=[(x-x0,y-y0) for x,y in points]
    edges=list(zip(ring,ring[1:]+ring[:1]))
    cross=[x*v-u*y for (x,y),(u,v) in edges]
    return tuple(base+sum((a[i]+b[i])*c for (a,b),c in zip(edges,cross))/(3*sum(cross))
                 for i,base in enumerate((x0,y0)))

osm=ET.parse(sys.argv[1])
nodes={e.get('id'):gcj(float(e.get('lon')),float(e.get('lat'))) for e in osm.findall('node')}
ways={e.get('id'):([nodes[n.get('ref')] for n in e.findall('nd')],
                    {t.get('k'):t.get('v') for t in e.findall('tag')}) for e in osm.findall('way')}
places={}
for key,kind,ref in [('ls-007','node','606957371'),('ls-003','way','1359777214'),
                     ('ls-006','way','303420710'),('ls-009','way','215163091'),('ls-010','way','303420711')]:
    pt=nodes[ref] if kind=='node' else centroid(ways[ref][0])
    places[key]=dict(longitude=round(pt[0],7),latitude=round(pt[1],7),reference=f'osm:{kind}/{ref}')
# Baidu Place search, 灵山胜境-曼飞龙塔, 马山镇古竹路灵山胜境内.
lon,lat=baidu_point(13370851.60,3666541.62)
places['ls-012']=dict(longitude=round(lon,7),latitude=round(lat,7),reference='百度地图 · 灵山胜境-曼飞龙塔')
# Check BD09MC conversion against the independently mapped Buddha before writing.
bx,by=baidu_point(13369938.52,3667064.50)
buddha=places['ls-007']
assert math.hypot((bx-buddha['longitude'])*95000,(by-buddha['latitude'])*111000)<100
ring=ways['303420709'][0]
west=min(x for x,y in ring)-.001
east=max(x for x,y in ring)+.001
south=min(y for x,y in ring)-.0005
north=max(y for x,y in ring)+.0005
bounds=dict(minLongitude=west,maxLongitude=east,minLatitude=south,maxLatitude=north)
W=1100
H=round(W*(north-south)/((east-west)*math.cos(math.radians((north+south)/2))))
im=Image.new('RGB',(W*3,H*2),'#edf4f7')
draw=ImageDraw.Draw(im)
paths=[(ref,[(W+round((x-west)/(east-west)*W),H//2+round((north-y)/(north-south)*H)) for x,y in pts],tags)
       for ref,(pts,tags) in ways.items() if len(pts)>1]
for key,value,color in [('landuse','forest','#d4e6f2'),('natural','wood','#d4e6f2'),('leisure','garden','#deedf5'),
                         ('landuse','grass','#e2eff8'),('natural','water','#b5d9eb'),('waterway','riverbank','#b5d9eb'),
                         ('amenity','parking','#dbe5eb'),('building',None,'#c4d7e0')]:
    for ref,pts,t in paths:
        if key == 'building' and ref == '215163091':  # Brahma Palace has its own landmark illustration.
            continue
        if key in t and (not value or t[key]==value) and pts[0]==pts[-1]:
            draw.polygon(pts,fill=color)
for _,pts,t in paths:
    if 'waterway' in t: draw.line(pts,fill='#b2d5e5',width=3)
    if 'highway' in t:
        width=4 if t['highway'] in ('path','footway','steps','pedestrian') else 7
        draw.line(pts,fill='#c4d6df',width=width+3,joint='curve')
        draw.line(pts,fill='#ffffff',width=width,joint='curve')
im.save(ROOT/'assets/images/map/lingshan-base.png',optimize=True)
data=dict(bounds=bounds,width=W,height=H,places=places,boundary=ring)
(ROOT/'data/lingshan-map.js').write_text("module.exports = "+json.dumps(data,ensure_ascii=False,indent=2),encoding='utf8')
