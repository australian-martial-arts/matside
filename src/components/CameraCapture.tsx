'use client';
import { useEffect, useRef, useState } from 'react';

/** Front camera, counts down 3, 2, 1 and takes a photo. Returns a small JPEG data URL, or null if cancelled. */
export function CameraCapture({ title, onDone, logo, needLogo }: { title: string; onDone: (photo: string | null) => void; logo?: string | null; needLogo?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [shot, setShot] = useState<string | null>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const taken = useRef(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } }, audio: false });
        if (cancelled) { s.getTracks().forEach((t) => t.stop()); return; }
        stream.current = s;
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => {}); }
        setCount(needLogo ? 5 : 3);
      } catch {
        setError('Allow camera access for Matside in your phone settings, then try again.');
      }
    })();
    return () => { cancelled = true; stream.current?.getTracks().forEach((t) => t.stop()); };
  }, []);

  useEffect(() => {
    if (count === null) return;
    if (count > 0) { const t = setTimeout(() => setCount(count - 1), 1000); return () => clearTimeout(t); }
    // Take the photo (once)
    if (taken.current) return;
    taken.current = true;
    const v = video.current;
    if (!v || !v.videoWidth) { setError('The camera did not start. Try again.'); return; }
    const size = Math.min(v.videoWidth, v.videoHeight);
    const c = document.createElement('canvas');
    c.width = 480; c.height = 480;
    const ctx = c.getContext('2d')!;
    ctx.translate(480, 0); ctx.scale(-1, 1); // mirror, like the preview
    ctx.drawImage(v, (v.videoWidth - size) / 2, (v.videoHeight - size) / 2, size, size, 0, 0, 480, 480);
    const data = c.toDataURL('image/jpeg', 0.72);
    setShot(data);
    stream.current?.getTracks().forEach((t) => t.stop());
    setTimeout(() => done.current(data), 700);
  }, [count]);

  return (
    <div className="camera" role="dialog" aria-modal="true" aria-label={title}>
      <div className="camera-head">
        <button className="icon-btn" aria-label="Cancel" onClick={() => onDone(null)}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
        <strong>{title}</strong><span style={{ width: 38 }} />
      </div>
      <div className="camera-frame">
        {shot ? <img src={shot} alt="Your photo" /> : <video ref={video} playsInline muted />}
        {count !== null && count > 0 && count <= 3 && !shot && <div className="camera-count" key={count}>{count}</div>}
        {shot && <div className="camera-flash" />}
      </div>
      {needLogo && !shot && !error && (
        <div className="camera-logo">{logo && <img src={logo} alt="" />}<span>Get the AMA logo in the photo</span></div>
      )}
      <p className="camera-msg">{error || (shot ? 'Got it' : count === null ? 'Starting camera…' : count > 3 ? 'Get ready' : 'Look at the camera')}</p>
      {error && <button className="big" onClick={() => onDone(null)}>Close</button>}
    </div>
  );
}
