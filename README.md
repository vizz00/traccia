# Traccia

Mappa per escursioni e scialpinismo, come web app (PWA) da aggiungere alla Home dell'iPhone.
File statici, nessuna compilazione: MapLibre GL è copiato in `vendor/`.

- Base: swisstopo in Svizzera (Mappa, Inverno, Satellite), ritagliata sul confine (+1 km).
  Fuori: OpenStreetMap (OpenFreeMap) disegnata dall'app, con rilievo e curve di livello fitte; foto Esri.
- Rilievo per 3D, ombre e pendenze: Mapterhorn (LiDAR dove c'è). Curve di livello: AWS terrarium.
- Livelli con interruttore e opacità: pendenze, itinerari scialpinistici, sentieri swisstopo.
- Archivio di tracce: dal pannello Gite si carica un GPX con tanti itinerari. Resta sul dispositivo (IndexedDB), non viene inviato né va nel repository.
- 3D solo col pulsante.
- Offline: l'app si apre senza rete e tiene le tessere già viste.

Quando cambi i file, aumenta `VERSION` in `sw.js`. Test: `npm test`.

Licenze in vendor/: MapLibre GL (BSD-3), maplibre-contour (BSD-3), pmtiles (BSD-3).
