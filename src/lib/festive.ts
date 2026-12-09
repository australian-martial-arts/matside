'use client';
import { useEffect, useState } from 'react';

// Festive decorations for the Home tab in December. Stored per device.
type Festive = { snow: boolean; lights: boolean; hideCard: boolean };
const KEY = 'matside-festive';
const listeners = new Set<() => void>();
export const isFestiveSeason = () => new Date().getMonth() === 11;

function read(): Festive {
  try { return { snow: false, lights: false, hideCard: false, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { snow: false, lights: false, hideCard: false }; }
}
export function useFestive() {
  const [f, setF] = useState<Festive>({ snow: false, lights: false, hideCard: true });
  useEffect(() => { const l = () => setF(read()); l(); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  const set = (patch: Partial<Festive>) => {
    const next = { ...read(), ...patch };
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
    listeners.forEach((l) => l());
  };
  return { ...f, season: isFestiveSeason(), set };
}
