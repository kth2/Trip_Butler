#!/usr/bin/env bash
# TEMPORARY: checks the free map and booking services from a GitHub runner.
set -u
O="Origin: https://kth2.github.io"
hdr() { grep -i -E "^(HTTP|access-control-allow-origin|location)" | tr -d '\r'; }
echo "== nominatim"; curl -s -D - -o /tmp/n.json -H "$O" "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=en&q=Star%20Hostel%20Taichung%20Parklane%2C%20Taichung" | hdr; head -c 400 /tmp/n.json; echo
curl -s -H "$O" "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=en&q=Taichung" | head -c 300; echo
echo "== overpass"; curl -s -D - -o /tmp/o.json -H "$O" --data-urlencode 'data=[out:json][timeout:25];(nwr(around:8000,24.1477,120.6736)["tourism"="attraction"]["name"];nwr(around:8000,24.1477,120.6736)["tourism"~"^(museum|gallery)$"]["name"];nwr(around:8000,24.1477,120.6736)["amenity"="marketplace"]["name"];);out center tags 400;' https://overpass-api.de/api/interpreter | hdr
python3 -c "import json;d=json.load(open('/tmp/o.json'));e=d['elements'];print(len(e),'elements');[print(' ',x['tags'].get('name:en') or x['tags'].get('name'),'|',x['tags'].get('wikidata')) for x in e[:25]]"
echo "== overpass backup"; curl -s -o /dev/null -w "%{http_code}\n" -H "$O" --data-urlencode 'data=[out:json];node(1);out;' https://overpass.private.coffee/api/interpreter
echo "== wikivoyage"; curl -s -D - -o /tmp/w.json -H "$O" "https://en.wikivoyage.org/w/api.php?action=query&format=json&origin=*&prop=extracts&exintro=1&explaintext=1&redirects=1&titles=Taichung" | hdr; head -c 300 /tmp/w.json; echo
echo "== frankfurter TWD"; curl -s -D - -H "$O" "https://api.frankfurter.dev/v1/latest?base=TWD&symbols=MYR" | hdr; curl -s "https://api.frankfurter.dev/v1/latest?base=TWD&symbols=MYR"; echo
echo "== er-api TWD"; curl -s -D - -o /tmp/e.json -H "$O" "https://open.er-api.com/v6/latest/TWD" | hdr; python3 -c "import json;print(json.load(open('/tmp/e.json'))['rates']['MYR'])"
UA="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"
for u in "https://www.agoda.com/search?textToSearch=Star%20Hostel%20Taichung%20Parklane%20Taichung&checkIn=2027-03-10&los=4&adults=2&rooms=1&currencyCode=MYR" \
         "https://www.booking.com/searchresults.html?ss=Star%20Hostel%20Taichung%20Parklane%20Taichung&checkin=2027-03-10&checkout=2027-03-14&group_adults=2&no_rooms=1&group_children=0&selected_currency=MYR" \
         "https://www.trip.com/hotels/list?keyword=Star%20Hostel%20Taichung%20Parklane%20Taichung&checkin=2027%2F03%2F10&checkout=2027%2F03%2F14&adult=2&crn=1&curr=MYR"; do
  echo "== $u"; curl -s -L -A "$UA" -o /tmp/b.html -w "%{http_code} %{url_effective}\n" "$u"; grep -o -i -E "<title>[^<]*" /tmp/b.html | head -2
done
