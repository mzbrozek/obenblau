"""Warm transport cache and inspect locator coordinates before place selection."""
from fetch import stations, mapnames
import sys

STATIONS = """
St-Cergue
La Givrine
Vue-des-Alpes
Tête-de-Ran
Chaumont
Les Rasses
Col du Mollendruz
Magglingen
Mont-Soleil
Weissenstein
Chasseral
Gurten
Bantiger
Mont-Pèlerin
Les Pléiades
Rochers-de-Naye
Jaman
Les Rosalys
Vounetz
Plan-Francey
Moléson
La Berra
Jaunpass
Gurnigel
Riggisalp
Glacier 3000
Scex Rouge
Col-du-Pillon
Berneuse
Bretaye
Villars-sur-Ollon
Niesen
Niederhorn
Beatenberg
Harder Kulm
Schynige Platte
Kleine Scheidegg
Eigergletscher
Männlichen
First
Allmendhubel
Mürren
Birg
Schilthorn
Kandersteg Oeschinensee
Oeschinen
Sunnbüel
Leiterli
Engstligenalp
Elsigenalp
Sillerenbühl
Tschentenalp
Grimmialp
Stockhorn
Nüegg
Betelberg
Rinderberg
Wispile
Eggli
Hornberg
Gornergrat
Riffelberg
Rotenboden
Sunnegga
Blauherd
Rothorn Zermatt
Trockener Steg
Schwarzsee Zermatt
Bettmerhorn
Moosfluh
Hohfluh
Eggishorn
Bettmeralp
Riederalp
Belalp
Lauchernalp
Gemmipass
Torrent
Mittelallalin
Hannig
Kreuzboden
Hohsaas
Almagelleralp
Grande Dixence
Crans Cry d’Er
Cry d'Er
Mont Fort
Les Ruinettes
Savoleyres
Croix des Chaux
Tignousa
Le Tsapé
La Bella Tola
Grimentz Bendolla
Sorebois
Chemeuille
Mayens de Sion
Haute-Nendaz
Tracouet
Ovronnaz
Jorasse
Le Châble Verbier
Champex-Lac
Les Marécottes
La Creusaz
Emosson
Salève
Col de la Forclaz
Les Crosets
Morgins
Champoussin
Croix de Culet
Planachaux
Verbier Les Ruinettes
Thyon 2000
Anzère Pas de Maimbré
""".strip().splitlines()

for query in STATIONS if len(sys.argv) == 1 else sys.argv[1:]:
    meta, result = stations(query)
    print(query, meta.get("status", meta.get("error")), [(s["id"], s["name"], s["coordinate"]["x"], s["coordinate"]["y"], s["icon"]) for s in result[:6]], flush=True)
