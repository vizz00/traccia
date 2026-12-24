// Gite salvate sul dispositivo (localStorage): nome, nota e traccia compatta.
const KEY = 'traccia-saved';

export function listSaved() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => x?.id && x?.track) : [];
  } catch { return []; }
}
// false se il dispositivo non ha più spazio (o non lascia scrivere).
function write(all) {
  try { localStorage.setItem(KEY, JSON.stringify(all)); return true; } catch { return false; }
}
export function saveTrip(trip) {
  const all = listSaved();
  const i = all.findIndex((x) => x.id === trip.id);
  if (i >= 0) all[i] = { ...all[i], ...trip }; else all.unshift(trip);
  return write(all);
}
export function removeTrip(id) { return write(listSaved().filter((x) => x.id !== id)); }
