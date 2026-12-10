'use client';
// "This week's lesson" rows under a shift, and the full lesson sheet. Read-only; data from AMA OS (see lib/curriculum).
import { useEffect, useState } from 'react';
import { IChevron, IClose } from '@/components/Icons';
import { fmtTime, localDate } from '@/lib/time';
import { AMAOS_CURR_URL, keptLessons, lessonsFor, loadLesson, loadMyLessons, type Lesson, type LessonItem, type MyLessons } from '@/lib/curriculum';

// Loads once when a screen opens (shows the session's kept copy meanwhile). Never throws; failures leave shifts untouched.
export function useMyLessons(): MyLessons | null {
  const [d, setD] = useState<MyLessons | null>(() => keptLessons());
  useEffect(() => { let live = true; loadMyLessons().then((r) => { if (live) setD(r); }); return () => { live = false; }; }, []);
  return d;
}

// One short line when lessons couldn't load (nothing when they're switched off for this person)
export function LessonsNote({ data }: { data: MyLessons | null }) {
  if (!data || data.ok || data.off) return null;
  return <div className="muted small lesson-note">{data.error}</div>;
}

export function ShiftLessons({ data, startAt, tz }: { data: MyLessons | null; startAt: string; tz: string }) {
  const [open, setOpen] = useState<Lesson | null>(null);
  const entry = lessonsFor(data, localDate(startAt, tz), fmtTime(startAt, tz));
  if (!entry || entry.lessons.length === 0) return null;
  return (
    <div className="lessons">
      {entry.lessons.map((l) => (
        <button key={l.id} className="lesson-row" onClick={() => setOpen(l)}>
          <span className="lesson-kicker">This week&apos;s lesson</span>
          <span className="lesson-main"><b>{l.programme}</b> · Week {l.week}: {l.title}</span>
          <IChevron className="chev" />
        </button>
      ))}
      {entry.early && <div className="muted small lesson-early">2027 curriculum starts 4 Jan</div>}
      {open && <LessonSheet lesson={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function LessonSheet({ lesson, onClose }: { lesson: Lesson; onClose: () => void }) {
  const [item, setItem] = useState<LessonItem | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { loadLesson(lesson.id).then((r) => { if (r.ok) setItem(r.item); else setErr(r.error); }); }, [lesson.id]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  const title = item?.title || lesson.title;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet full lesson-sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <button className="icon-btn" aria-label="Close" onClick={onClose}><IClose /></button>
          <h2>Lesson</h2><span style={{ width: 38 }} />
        </div>
        <div className="sheet-body">
          <div>
            <h3 className="lesson-title">{title}</h3>
            <div className="muted">{item?.programme || lesson.programme} · Week {item?.week ?? lesson.week}</div>
          </div>
          {err ? <p className="muted">{err}</p> : !item ? <p className="muted">Loading…</p> : <div className="lesson-body">{item.body}</div>}
          <a className="lesson-link" href={AMAOS_CURR_URL} target="_blank" rel="noreferrer">Open in AMA OS</a>
        </div>
      </div>
    </div>
  );
}
