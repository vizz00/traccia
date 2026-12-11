// Da terreno attorno alla traccia (risk.js) e vento (wind.js) ai tratti "trappola" e "cornici".
import { RISK_STRIDE } from './risk.js';
import { leeScore } from './wind.js';

export const LEE_MIN = 0.3;

// risk: Float32Array(n * RISK_STRIDE). Ritorna array di 0/1 per punto: trap (canale/conca sotto pendii ripidi),
// runout (pendio dolce sotto un pendio ripido), cornice (su cresta o sotto cresta sottovento).
export function classifyHazards(risk, ele, slope, wind = null, { minEle = 1800 } = {}) {
  const n = ele.length;
  const trap = new Array(n).fill(0), runout = new Array(n).fill(0), cornice = new Array(n).fill(0);
  const strong = wind && wind.total >= 150;
  const lee = (aspect) => !strong || leeScore(wind.bins, aspect) >= LEE_MIN;
  for (let i = 0; i < n; i++) {
    const [overH, overDist, concave, ridgeOn, ridgeAspect, ridgeSlope, crestH, crestDist, crestFace, crestNear] = Array.from(risk.subarray(i * RISK_STRIDE, (i + 1) * RISK_STRIDE));
    if (overH >= 15 && concave >= 6) trap[i] = 1;
    else if (overH >= 25 && overDist <= 120 && slope[i] <= 20) runout[i] = 1;
    if (!(ele[i] >= minEle)) continue;
    if (ridgeOn === 1 && ridgeSlope >= 30 && lee(ridgeAspect)) cornice[i] = 1;
    else if (crestH >= 8 && crestDist <= 150 && crestNear >= 30 && lee(crestFace)) cornice[i] = 2;
  }
  return { trap, runout, cornice };
}
