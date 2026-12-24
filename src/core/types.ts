export interface Station { id: string; name: string; lat?: number; lon?: number }
export interface Home { id: string; name: string; lat: number; lon: number; elev: number; station: Station }
export interface Place extends Home { region: string; walkMin: number; access: string; kind: string; url: string; viewDir?: number; seasonal?: boolean }
export interface GridPoint { id: string; lat: number; lon: number; elev: number; zone: string }
export interface ForecastPoint { id: string; top: (number | null)[]; lo: (number | null)[]; hi: (number | null)[]; p: number[]; upperCloud: number[] }
/** hours are ISO UTC; top/lo/hi in metres above sea level; p and upperCloud in 0..1. */
export interface Forecast { source: string; issued: string; hours: string[]; points: ForecastPoint[] }
export interface Horizons { step: number; places: Record<string, number[]> }
