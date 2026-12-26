/** Unit vector in body axes. Longitude grows eastward; the prime meridian is +X. */
export function latLon(lat: number, lon: number): [number, number, number] {
  const a = (lat * Math.PI) / 180;
  const o = (lon * Math.PI) / 180;
  return [Math.cos(a) * Math.cos(o), Math.sin(a), -Math.cos(a) * Math.sin(o)];
}
