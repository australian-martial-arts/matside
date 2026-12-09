'use client';
import { useMemo } from 'react';
import { useFestive } from '@/lib/festive';

const COLOURS = ['#FF4D4D', '#FFD23F', '#3DDC84', '#4DA3FF', '#FF7AE0', '#FF9A3D'];

/** A string of fairy lights along the top of the clock card. */
export function Lights() {
  const n = 22;
  return (
    <div className="lights" aria-hidden="true">
      <svg className="lights-wire" viewBox="0 0 220 20" preserveAspectRatio="none">
        <path d={Array.from({ length: 11 }, (_, i) => `${i === 0 ? 'M' : ''}${i * 20} 2 Q ${i * 20 + 10} 14 ${i * 20 + 20} 2`).join(' ')} fill="none" stroke="currentColor" strokeWidth="1" />
      </svg>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="bulb" style={{ left: `${(i + 0.5) * (100 / n)}%`, top: i % 2 ? 9 : 5, ['--c' as string]: COLOURS[i % COLOURS.length], animationDelay: `${(i % 5) * 0.4}s` }} />
      ))}
    </div>
  );
}

/** Light snowfall across the screen. Off when the phone asks for reduced motion. */
export function Snow() {
  const flakes = useMemo(() => Array.from({ length: 28 }, (_, i) => ({
    left: (i * 37) % 100, size: 3 + ((i * 7) % 5), dur: 9 + ((i * 13) % 9), delay: -((i * 17) % 18), drift: ((i % 5) - 2) * 14,
  })), []);
  return (
    <div className="snow" aria-hidden="true">
      {flakes.map((f, i) => <span key={i} style={{ left: `${f.left}%`, width: f.size, height: f.size, animationDuration: `${f.dur}s`, animationDelay: `${f.delay}s`, ['--drift' as string]: `${f.drift}px` }} />)}
    </div>
  );
}

export function FestiveToggles() {
  const f = useFestive();
  return (
    <div className="toggle-list">
      <label className="toggle-row"><span className="grow">Snow</span><input type="checkbox" className="switch" checked={f.snow} onChange={(e) => f.set({ snow: e.target.checked })} /></label>
      <label className="toggle-row"><span className="grow">Lights</span><input type="checkbox" className="switch" checked={f.lights} onChange={(e) => f.set({ lights: e.target.checked })} /></label>
    </div>
  );
}
