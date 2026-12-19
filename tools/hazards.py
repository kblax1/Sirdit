# Собирает дорожные опасности Калифорнии в один маленький файл для Сирдита:
#  lcs — перекрытия и ремонты Caltrans (Lane Closure System), chp — происшествия дорожной полиции CHP.
import json, re, time, urllib.request, html, sys
UA = {'User-Agent': 'Sirdit offline map (github.com/kblax1/Sirdit)'}
def get(u, t=40):
    return urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=t).read()
now = int(time.time()); out = {'t': now, 'lcs': [], 'chp': [], 'err': []}
f = lambda v: float(v) if v not in (None, '') else None
for d in range(1, 13):
    u = f'https://cwwp2.dot.ca.gov/data/d{d}/lcs/lcsStatusD{d:02d}.json'
    try: js = json.loads(get(u))
    except Exception as e: out['err'].append(f'lcs d{d}: {e}'); continue
    for it in js.get('data', []):
        try:
            L = it['lcs']; c = L['closure']; b = L['location']['begin']; e = L['location']['end']; ts = c['closureTimestamp']
            if c.get('code1098', {}).get('isCode1098') == 'true' or c.get('code1022', {}).get('isCode1022') == 'true': continue
            typ = c.get('typeOfClosure', '')
            if re.search('shoulder', typ, re.I): continue
            s = int(ts.get('closureStartEpoch') or 0); en = int(ts.get('closureEndEpoch') or 0)
            if ts.get('isClosureEndIndefinite') == 'true': en = 0
            if en and en < now: continue
            if s > now + 36 * 3600: continue
            a = [f(b.get('beginLatitude')), f(b.get('beginLongitude'))]; z = [f(e.get('endLatitude')), f(e.get('endLongitude'))]
            if None in a: continue
            if None in z: z = a
            out['lcs'].append({'a': [round(a[0], 5), round(a[1], 5)], 'b': [round(z[0], 5), round(z[1], 5)],
                'rt': b.get('beginRoute', ''), 'dir': L['location'].get('travelFlowDirection', ''), 'typ': typ,
                'fac': c.get('facility', ''), 'work': c.get('typeOfWork', ''), 'ln': c.get('lanesClosed', ''), 'tot': c.get('totalExistingLanes', ''),
                'dl': c.get('estimatedDelay', ''), 's': s, 'e': en, 'on': c.get('code1097', {}).get('isCode1097') == 'true',
                'pl': (b.get('beginLocationName') or b.get('beginNearbyPlace') or '')[:60]})
        except Exception as ex: pass
try:
    x = get('https://media.chp.ca.gov/sa_xml/sa.xml').decode('utf-8', 'replace')
    val = lambda blk, tag: html.unescape((re.search(f'<{tag}>(.*?)</{tag}>', blk, re.S) or [None, ''])[1]).strip().strip('"').strip()
    for blk in re.findall(r'<Log\b.*?</Log>', x, re.S):
        ll = val(blk, 'LATLON'); m = re.match(r'(\d+):(\d+)', ll)
        if not m: continue
        lat, lon = int(m[1]) / 1e6, -int(m[2]) / 1e6
        if not (32 < lat < 42.1 and -124.6 < lon < -114): continue
        out['chp'].append({'p': [round(lat, 5), round(lon, 5)], 'typ': val(blk, 'LogType')[:60], 'loc': val(blk, 'Location')[:80],
                           'ds': val(blk, 'LocationDesc')[:80], 'ar': val(blk, 'Area')[:30], 'tm': val(blk, 'LogTime')[:30]})
except Exception as e: out['err'].append(f'chp: {e}')
json.dump(out, open(sys.argv[1] if len(sys.argv) > 1 else 'hazards.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print(len(out['lcs']), 'closures,', len(out['chp']), 'incidents', out['err'])
