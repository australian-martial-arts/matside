'use client';
// "This week's lesson" cards under a shift, and the full lesson view. Read-only; data from AMA OS (see lib/curriculum).
// Looks like AMA OS's Curriculum screen (ama-os site/curriculum.js).
import { useEffect, useMemo, useState } from 'react';
import { useApp } from '@/lib/app';
import { IChevron, IClose } from '@/components/Icons';
import { fmtTime, localDate } from '@/lib/time';
import { AMAOS_CURR_URL, keptLessons, lessonsFor, loadLesson, loadMyLessons, type Lesson, type LessonItem, type MyLessons } from '@/lib/curriculum';
import { LessonBlocks, lessonInfo, lessonPages, weekDate } from '@/lib/lessonText';

const CURRICULUM_START = '2027-01-04';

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

// Which programmes a rostered area teaches: Little Dragons area -> Little Dragons; Admin -> none;
// Floor, Senior Instructor, Head Instructor (and anything else) -> Dragons and Ninjas.
export function programmesForArea(area: string | undefined): (p: string) => boolean {
  const a = (area || '').toLowerCase();
  if (a.includes('admin')) return () => false;
  if (a.includes('little dragon')) return (p) => p === 'Little Dragons';
  return (p) => p !== 'Little Dragons';
}

export function ShiftLessons({ data, startAt, tz, area }: { data: MyLessons | null; startAt: string; tz: string; area?: string }) {
  const [open, setOpen] = useState<Lesson | null>(null);
  const entry = lessonsFor(data, localDate(startAt, tz), fmtTime(startAt, tz));
  const keep = programmesForArea(area);
  const list = (entry?.lessons || []).filter((l) => keep(l.programme));
  // 12 Dec 2026 (Tate): before the 2027 curriculum starts (Mon 4 Jan 2027) shifts show week 1, as AMA OS does, so staff can get ready
  if (!entry || list.length === 0) return null;
  const early = entry.early || entry.day < CURRICULUM_START;
  return (
    <div className="lessons">
      {early && <div className="muted small lesson-note">The 2027 curriculum starts Mon 4 Jan, so this is week 1 to get ready.</div>}
      {list.map((l) => (
        <button key={l.id} className={`lesson-card ${l.thumb ? 'has-th' : ''}`} onClick={() => setOpen(l)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {l.thumb && <img className="lesson-th" src={l.thumb} alt="" loading="lazy" draggable={false} onContextMenu={(e) => e.preventDefault()} />}
          <span className="lesson-k">{l.programme} · Week {l.week}</span>
          <span className="lesson-t">{l.title}</span>
          <IChevron className="chev" />
        </button>
      ))}
      {open && <LessonSheet lesson={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

export function LessonSheet({ lesson, onClose }: { lesson: Lesson; onClose: () => void }) {
  const [item, setItem] = useState<LessonItem | null>(null);
  const [err, setErr] = useState('');
  const [page, setPage] = useState(0);
  const [textMode, setTextMode] = useState(false);
  const app = useApp();
  const mark = useMemo(() => watermark(`${app.me?.display_name || 'AMA staff'} · AMA`), [app.me?.display_name]);
  useEffect(() => { loadLesson(lesson.id).then((r) => { if (r.ok) setItem(r.item); else setErr(r.error); }); }, [lesson.id]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [onClose]);
  const pg = useMemo(() => !item ? [] : item.kind === 'lesson' ? lessonPages(item.body) : [{ name: 'Read', lines: String(item.body).split('\n') }], [item]);
  const info = useMemo(() => lessonInfo(item?.body || ''), [item]);
  const prog = item?.programme || lesson.programme, week = item?.week ?? lesson.week, title = item?.title || lesson.title;
  const cur = pg[Math.min(page, Math.max(0, pg.length - 1))];
  return (
    <div className="lesson-view" role="dialog" aria-modal="true" aria-label={title}>
      <div className="lesson-bar">
        <button className="icon-btn" aria-label="Close" onClick={onClose}><IClose /></button>
        <span className="lesson-bar-t">{prog} curriculum</span>
        <span style={{ width: 38 }} />
      </div>
      <div className="lesson-scroll">
        <div className="ls-head">
          <p className="ls-k">{prog}{week ? ` · Week ${week} · from ${weekDate(week)}` : ''}</p>
          <p className="ls-t">{title}</p>
          {info.skill && <p className="ls-m"><b>Main skill:</b> {info.skill}</p>}
          {info.mission && <div className="ls-quote">&ldquo;{info.mission}&rdquo;</div>}
        </div>
        {err ? <p className="muted">{err}</p> : !item ? <p className="muted">Opening…</p> : (item.pages?.length && !textMode) ? (
          <>
            <div className="ls-pages"><button className="ls-tab ls-mode" onClick={() => setTextMode(true)}>Text version</button></div>
            <div className="ls-pgs">
              {item.pages.map((u, i) => (
                <figure key={u + i} className="ls-pgwrap">
                  <figcaption className="muted small">Page {i + 1} of {item.pages!.length}</figcaption>
                  <div className="ls-pg">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={u} alt={`${title}, page ${i + 1}`} loading="lazy" draggable={false} onContextMenu={(e) => e.preventDefault()} />
                    <div className="ls-wm" style={{ backgroundImage: mark }} aria-hidden="true" />
                  </div>
                </figure>
              ))}
            </div>
          </>
        ) : (
          <>
            {(pg.length > 1 || item.pages?.length) ? (
              <div className="ls-pages" role="tablist">
                {pg.length > 1 && pg.map((p, i) => <button key={i} role="tab" aria-selected={i === page} className={`ls-tab ${i === page ? 'on' : ''}`} onClick={() => setPage(i)}>{p.name}</button>)}
                {item.pages?.length ? <button className="ls-tab ls-mode" onClick={() => setTextMode(false)}>Designed pages</button> : null}
              </div>
            ) : null}
            <div className="ls-body">{cur ? <LessonBlocks lines={cur.lines} setup={/set-?up/i.test(cur.name)} /> : null}</div>
            {pg.length > 1 && page < pg.length - 1 && (
              <button className="ls-next" onClick={() => { setPage(page + 1); document.querySelector('.lesson-scroll')?.scrollTo({ top: 0 }); }}>Next: {pg[page + 1].name}</button>
            )}
          </>
        )}
        <a className="lesson-link" href={AMAOS_CURR_URL} target="_blank" rel="noreferrer">Open in AMA OS</a>
      </div>
    </div>
  );
}

// The viewer's name laid faintly across each designed page, as AMA OS does
function watermark(text: string) {
  const esc = text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><text x="20" y="120" transform="rotate(-24 160 100)" font-family="Arial" font-size="20" font-weight="700" fill="#000">${esc}</text></svg>`;
  return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
}
