from fetch import fetch
from urllib.parse import urlencode
import json
import re

URLS = (
    "https://www.j3l.ch/en/P38355/planning/belvedere-of-mont-soleil",
    "https://www.jungfrau.ch/en-gb/jungfraujoch-top-of-europe/plateau/",
    "https://www.mirador.ch/index.php/de/page/le-patio-0",
    "https://www.funisolaire.ch/Activites/Idees-pour-se-restaurer",
    "https://www.niederhorn.ch/",
    "https://www.postauto.ch/-/media/postauto/fahrplan-und-netz/liniennetz/dokumente/neuenburg-jura-berner-jura/liniennetzplan-buttes-ste-croix-2026-27.pdf?vs=1",
    "https://echappee-jurassienne.ch/pois/Place-du-Vieux-Chateau/",
)
for url in URLS:
    meta, body = fetch(url)
    print(meta["cacheKey"], meta.get("status"), url, flush=True)
    if meta.get("status") == 200 and "html" in meta["contentType"]:
        html = body.decode("utf-8", errors="replace")
        for match in dict.fromkeys(re.findall(r'46[.,]\d{5,}|47[.,]\d{5,}|(?<!\d)6\.83\d{3,}|(?<!\d)7\.98\d{3,}', html)):
            print(match, end=" ")
        print(flush=True)

url = "https://api3.geo.admin.ch/rest/services/api/SearchServer?" + urlencode(
    {"searchText": "Chemin de l'Hôtel Mirador 5 Chardonne", "type": "locations",
     "origins": "address", "sr": "2056", "limit": 6}
)
meta, body = fetch(url)
print(meta, flush=True)
if meta.get("status") == 200:
    for result in json.loads(body)["results"]:
        print({k: result["attrs"][k] for k in ("label", "lat", "lon")}, flush=True)
