# traccia.

Mappa per escursioni e scialpinismo, come web app (PWA) da aggiungere alla Home dell'iPhone.
File statici, nessuna compilazione: MapLibre GL è copiato in `vendor/`.

- Base: swisstopo in Svizzera (Mappa, Inverno, Satellite), OpenTopoMap / Esri fuori.
- Livelli con interruttore e opacità: ombreggiatura, curve di livello (calcolate dal rilievo, fitte),
  pendenze (calcolate ovunque dal rilievo), pendenze HD swisstopo, itinerari scialpinistici, sentieri.
- 3D solo col pulsante.
- Offline: l'app si apre senza rete e tiene le tessere già viste.

Quando cambi i file, aumenta `VERSION` in `sw.js`. Test: `npm test`.
