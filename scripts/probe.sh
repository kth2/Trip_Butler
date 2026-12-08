#!/usr/bin/env bash
# TEMPORARY: Wikipedia geosearch and an Overpass retry, from a GitHub runner.
set -u
curl -s -D /tmp/h.txt -o /tmp/w.json -H "Origin: https://kth2.github.io" "https://en.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=geosearch&ggscoord=24.151170%7C120.663978&ggsradius=8000&ggslimit=100&prop=description%7Ccoordinates%7Cpageprops&ppprop=wikibase_item"
grep -i -E "^(HTTP|access-control-allow-origin)" /tmp/h.txt | tr -d '\r'
python3 -c "
import json;d=json.load(open('/tmp/w.json'));p=list(d['query']['pages'].values());print(len(p),'pages')
[print(' ',x['title'],'|',x.get('description'),'|',x.get('coordinates',[{}])[0].get('lat')) for x in p[:100]]"
sleep 20
echo "== overpass-api.de again"
curl -s -o /tmp/o.json -w "%{http_code}\n" -A "Mozilla/5.0" --data-urlencode 'data=[out:json][timeout:25];(nwr(around:8000,24.151170,120.663978)["tourism"~"^(attraction|museum|gallery|viewpoint)$"]["name"];nwr(around:8000,24.151170,120.663978)["amenity"="marketplace"]["name"];);out center tags 400;' https://overpass-api.de/api/interpreter
python3 -c "import json;print(len(json.load(open('/tmp/o.json'))['elements']),'elements')" 2>/dev/null || head -c 200 /tmp/o.json
