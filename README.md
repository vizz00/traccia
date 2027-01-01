# Traccia

Mappa per escursioni e scialpinismo, come web app (PWA) da aggiungere alla Home dell'iPhone.
File statici, nessuna compilazione: MapLibre GL è copiato in `vendor/`.

- Base: swisstopo in Svizzera (Mappa, Inverno, Satellite), ritagliata sul confine (+1 km).
  Fuori: OpenStreetMap (OpenFreeMap) disegnata dall'app, con rilievo e curve di livello fitte; foto Esri.
- Rilievo per 3D, ombre e pendenze: Mapterhorn (LiDAR dove c'è). Curve di livello: AWS terrarium.
- Livelli con interruttore e opacità: pendenze, itinerari scialpinistici, sentieri swisstopo.
- Ricerca: cime e luoghi, più gli itinerari svizzeri di scialpinismo con nome (`data/itinerari-ch.json`, © swisstopo, CAS;
  si rigenera con `scripts/itinerari-ch.mjs`).
- La mia raccolta: un GPX con tante tracce caricato dall'utente, tenuto solo sul dispositivo (IndexedDB).
  Le tracce di Skitourenguru fuori dalla Svizzera non si possono ripubblicare: non vanno aggiunte al repository.
- 3D solo col pulsante.
- Offline: l'app si apre senza rete e tiene le tessere già viste.

Quando cambi i file, aumenta `VERSION` in `sw.js`. Test: `npm test`.

Licenze in vendor/: MapLibre GL (BSD-3), maplibre-contour (BSD-3), pmtiles (BSD-3).
