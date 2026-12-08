#!/usr/bin/env bash
# TEMPORARY: checks Overpass from a GitHub runner the way a phone browser asks.
set -u
UA="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"
Q='[out:json][timeout:25];
(
  nwr(around:8000,24.151170,120.663978)["tourism"="attraction"]["name"];
  nwr(around:8000,24.151170,120.663978)["historic"~"^(monument|castle|ruins|archaeological_site|city_gate|fort|palace)$"]["name"];
  nwr(around:8000,24.151170,120.663978)["tourism"~"^(museum|gallery)$"]["name"];
  nwr(around:8000,24.151170,120.663978)["tourism"="viewpoint"]["name"];
  nwr(around:8000,24.151170,120.663978)["leisure"~"^(park|garden)$"]["wikidata"]["name"];
  nwr(around:8000,24.151170,120.663978)["amenity"="marketplace"]["name"];
  nwr(around:8000,24.151170,120.663978)["amenity"="place_of_worship"]["wikidata"]["name"];
);
out center tags 400;'
for url in https://overpass.private.coffee/api/interpreter https://overpass.kumi.systems/api/interpreter https://maps.mail.ru/osm/tools/overpass/api/interpreter https://overpass-api.de/api/interpreter; do
  echo "== $url"
  curl -s -D /tmp/h.txt -o /tmp/o.json -A "$UA" -H "Origin: https://kth2.github.io" -H "Referer: https://kth2.github.io/Trip_Butler/" --data-urlencode "data=$Q" "$url"
  grep -i -E "^(HTTP|access-control-allow-origin)" /tmp/h.txt | tr -d '\r'
  python3 -c "
import json;d=json.load(open('/tmp/o.json'));e=d['elements'];print(len(e),'elements')
s=sorted(e,key=lambda x:-(('wikipedia' in x['tags'])*4+('wikidata' in x['tags'])*3+('name:en' in x['tags'])))
[print(' ',x['tags'].get('name:en') or x['tags'].get('name'),'|',x['tags'].get('tourism') or x['tags'].get('amenity') or x['tags'].get('leisure') or x['tags'].get('historic')) for x in s[:20]]" || sed -e "s/<[^>]*>//g" /tmp/o.json | grep -v "^\s*$" | head -15
done
