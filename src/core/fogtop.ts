export interface FogParams {
  moistRh: number;
  minSurfaceRh: number;
  maxBaseHeight: number;
  maxDepth: number;
  inversionBias: number;
  probabilityBias: number;
  bandBelow: number;
  bandAbove: number;
}

export interface ProfileLevel {
  height: number; // metres above sea level
  temperature: number; // °C
  rh: number; // %
}

export interface FogProfile {
  surface: ProfileLevel; // model terrain + 2 m
  levels: readonly ProfileLevel[];
  cloudLow: number; // %
  cloudMid: number;
  cloudHigh: number;
}

export interface FogEstimate {
  top: number | null;
  lo: number | null;
  hi: number | null;
  p: number;
  upperCloud: number;
}

const DECK = 0.7; // low cloud cover that counts as a closed deck
const MAX_DECK = 2600; // metres above the valley, about the ceiling of low cloud
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(x, hi));
const levelOK = ({ height, temperature, rh }: ProfileLevel) =>
  Number.isFinite(height) && Number.isFinite(temperature) && rh >= 0 && rh <= 100;
const warming = (lower: ProfileLevel, upper: ProfileLevel) =>
  ((upper.temperature - lower.temperature) * 1000) / Math.max(60, upper.height - lower.height);

/** Follow a moist layer attached to the surface and locate its cap at the RH crossing. */
export function fogTop(profile: FogProfile, params: FogParams): FogEstimate {
  const { surface } = profile;
  // Maximum overlap of mid and high cloud. This avoids counting stacked decks twice.
  const upperCloud = clamp(Math.max(profile.cloudMid, profile.cloudHigh) / 100, 0, 1);
  const lowCloud = clamp(profile.cloudLow / 100, 0, 1);
  // Low cloud that is not surface fog (lifted or very deep) still hides the sun: count it as cloud, never as clear sky.
  const clear = { top: null, lo: null, hi: null, p: 0, upperCloud: Math.max(upperCloud, lowCloud) };
  // A dense low deck (Hochnebel) may float above drier valley air. It still has a top one can climb above.
  const deck = lowCloud >= DECK;
  if (!levelOK(surface) || (!deck && surface.rh < params.minSurfaceRh)) return clear;

  const levels = profile.levels
    .filter((level) => levelOK(level) && level.height > surface.height + 1)
    .sort((a, b) => a.height - b.height)
    .filter((level, i, ordered) => i === 0 || level.height > ordered[i - 1].height);
  const column = [surface, ...levels];
  const baseIndex = column.findIndex((level) => level.rh >= params.moistRh);
  if (baseIndex < 0) return clear;
  const base = column[baseIndex];
  const lifted = base.height - surface.height > params.maxBaseHeight;
  if (baseIndex > 0 && !deck && (lifted || lowCloud < 0.5)) return clear;

  const capIndex = column.findIndex((level, i) => i > baseIndex && level.rh < params.moistRh);
  if (capIndex < 0) return clear;
  const moist = column[capIndex - 1];
  const cap = column[capIndex];
  const drop = moist.rh - cap.rh;
  const top = moist.height + ((moist.rh - params.moistRh) / drop) * (cap.height - moist.height);
  if (top - surface.height > (deck ? MAX_DECK : params.maxDepth)) return clear;

  const above = column[capIndex + 1];
  const aboveNearby = above && above.height - top <= 550;
  const lapse = clamp(aboveNearby ? Math.max(warming(moist, cap), warming(cap, above)) : warming(moist, cap), -10, 12);
  const drying = clamp(aboveNearby ? Math.max(drop, moist.rh - above.rh) : drop, 0, 30);
  const score = params.probabilityBias + 3 * lowCloud + 0.055 * ((lifted ? base.rh : surface.rh) - params.moistRh)
    + 0.09 * (drying - 10) + params.inversionBias * lapse;
  const p = 1 / (1 + Math.exp(-score));
  return {
    top: Math.round(top),
    lo: Math.round(Math.max(surface.height, top - params.bandBelow)),
    hi: Math.round(top + params.bandAbove),
    p: Math.round(p * 1000) / 1000,
    upperCloud,
  };
}
