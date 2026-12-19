# Режет дороги из выгрузки OpenStreetMap (Geofabrik .osm.pbf) на файлы по районам (тайлы z11 ≈ 20×15 км),
# в том же виде, в каком их хранит Сирдит. Зона потом скачивает свой район одним файлом вместо сотен запросов к Overpass.
#   python3 roads.py input.osm.pbf outdir
import osmium, sys, os, re, json, gzip, math, time, collections
HW = 'motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|cycleway|path|track|footway|pedestrian|steps'.split('|')
HWI = {h: i for i, h in enumerate(HW)}
OK = {'yes', 'designated', 'permissive', 'destination'}
def owc(t, mode):  # точная копия owCode() из index.html: 0/1/-1 — одностороннее, 2 — проезд запрещён
    hw = t.get('highway', ''); ow = 0
    if mode != 'foot':
        if t.get('oneway') in ('yes', '1', 'true') or hw in ('motorway', 'motorway_link') or t.get('junction') == 'roundabout': ow = 1
        elif t.get('oneway') == '-1': ow = -1
        if mode == 'bike' and (t.get('oneway:bicycle') == 'no' or t.get('cycleway') == 'opposite'): ow = 0
    priv = t.get('access') in ('no', 'private')
    if mode == 'car' and ((priv and t.get('motor_vehicle') not in OK and t.get('motorcar') not in OK) or t.get('motor_vehicle') == 'no' or t.get('motorcar') == 'no'): return 2
    if mode == 'bike' and (t.get('bicycle') == 'no' or (priv and t.get('bicycle') not in OK) or (hw.startswith('motorway') and t.get('bicycle') not in OK)): return 2
    if mode == 'foot' and (t.get('foot') == 'no' or (priv and t.get('foot') not in OK) or (hw.startswith('motorway') and t.get('foot') not in OK)): return 2
    return ow
def parse_ms(v):
    m = re.match(r'^(\d+(?:\.\d+)?)\s*(mph|km/h|kmh|knots)?$', (v or '').strip())
    if not m: return 0
    n = float(m[1]); n *= 1.609344 if m[2] == 'mph' else 1.852 if m[2] == 'knots' else 1
    return round(n * 10) / 10
def xy15(lat, lon):
    n = 2 ** 15; r = math.radians(lat)
    return int((lon + 180) / 360 * n), int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n)
def tiles15(c):  # участки z15, которых касается дорога: по точкам и, для длинных отрезков, по промежуточным точкам каждые ~120 м
    s = set(); pts = [(c[i] / 1e6, c[i + 1] / 1e6) for i in range(0, len(c), 2)]
    for i, p in enumerate(pts):
        s.add(xy15(*p))
        if i:
            q = pts[i - 1]; d = math.hypot((p[0] - q[0]) * 111320, (p[1] - q[1]) * 111320 * math.cos(math.radians(p[0])))
            k = int(d // 120)
            for j in range(1, k + 1): s.add(xy15(q[0] + (p[0] - q[0]) * j / (k + 1), q[1] + (p[1] - q[1]) * j / (k + 1)))
    return s
OUT = sys.argv[2]; TMP = os.path.join(OUT, '_tmp'); os.makedirs(TMP, exist_ok=True)
buf = collections.defaultdict(list); bufn = [0]; stats = {'ways': 0}
def flush():
    for k, lines in buf.items():
        with open(os.path.join(TMP, k), 'a') as f: f.write(''.join(lines))
    buf.clear(); bufn[0] = 0
class H(osmium.SimpleHandler):
    def way(self, w):
        hw = w.tags.get('highway')
        if hw not in HWI: return
        try:
            nodes = [n.ref for n in w.nodes]; c = []
            for n in w.nodes:
                if not n.location.valid(): return
                c += [round(n.location.lat * 1e6), round(n.location.lon * 1e6)]
        except Exception: return
        if len(nodes) < 2: return
        t = {k: w.tags.get(k) for k in ('highway', 'oneway', 'junction', 'oneway:bicycle', 'cycleway', 'access', 'motor_vehicle', 'motorcar', 'bicycle', 'foot') if w.tags.get(k) is not None}
        nm = (w.tags.get('name') or w.tags.get('ref') or '')[:48]
        dn = [nodes[0]] + [nodes[i] - nodes[i - 1] for i in range(1, len(nodes))]
        dc = c[:2] + [c[i] - c[i - 2] for i in range(2, len(c))]
        line = json.dumps([w.id, HWI[hw], owc(t, 'car'), owc(t, 'bike'), owc(t, 'foot'), nm, parse_ms(w.tags.get('maxspeed')), dn, dc], ensure_ascii=False, separators=(',', ':')) + '\n'
        for x11, y11 in {(x >> 4, y >> 4) for x, y in tiles15(c)}:
            buf[f'{x11}_{y11}'].append(line); bufn[0] += len(line)
        stats['ways'] += 1
        if bufn[0] > 300_000_000: flush()
t0 = time.time(); H().apply_file(sys.argv[1], locations=True, idx='flex_mem'); flush()
day = time.strftime('%Y-%m-%d', time.gmtime()); index = {'t': int(time.time()), 'day': day, 'z': 11, 'hw': HW, 'tiles': {}}
for k in os.listdir(TMP):
    x, y = k.split('_'); lines = open(os.path.join(TMP, k)).read().splitlines()
    body = '{"v":1,"z":11,"x":%s,"y":%s,"day":"%s","w":[%s]}' % (x, y, day, ','.join(lines))
    os.makedirs(os.path.join(OUT, '11', x), exist_ok=True)
    data = gzip.compress(body.encode(), 9, mtime=0); open(os.path.join(OUT, '11', x, y + '.json.gz'), 'wb').write(data)
    index['tiles'][f'{x}/{y}'] = len(data); os.remove(os.path.join(TMP, k))
os.rmdir(TMP); json.dump(index, open(os.path.join(OUT, 'index.json'), 'w'), separators=(',', ':'))
print(stats['ways'], 'ways,', len(index['tiles']), 'files,', round(sum(index['tiles'].values()) / 1e6, 1), 'MB,', round(time.time() - t0), 's')
