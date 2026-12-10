// Turns a lesson's plain text into the same reading view AMA OS shows (port of ama-os site/curriculum.js:
// info, pages, tidy). It only lays the text out; it never changes the words.
import type { ReactNode } from 'react';

const WEEK1 = Date.UTC(2027, 0, 4); // Mon 4 Jan 2027, week 1 of the 2027 curriculum

export function weekDate(w: number) {
  return new Date(WEEK1 + (w - 1) * 7 * 864e5).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');
}

// Main skill and mission from the start of a lesson
export function lessonInfo(body: string) {
  const ms = /Main skill:\s*([^\n·]+(?:·[^\n]+)?)/.exec(body), mi = /[“"]([^”"]{8,200})[”"]/.exec(body);
  return { skill: ms ? ms[1].replace(/\s*·\s*Equipment:.*$/, '').trim() : '', mission: mi ? mi[1] : '' };
}

// Split on the "Week N · page N · Name" markers the export puts at the end of each page
export function lessonPages(body: string): { name: string; lines: string[] }[] {
  const out: { name: string; lines: string[] }[] = [];
  let cur: string[] = [];
  for (const l of String(body).split('\n')) {
    const f = /^Week \d+ · page \d+ · (.+)$/.exec(l.trim());
    if (f) { out.push({ name: f[1], lines: cur }); cur = []; continue; }
    if (/^Australian Martial Arts Academy · .*Curriculum/.test(l.trim())) continue;
    cur.push(l);
  }
  if (cur.join('').trim()) out.push({ name: out.length ? 'More' : 'Read', lines: cur });
  return out;
}

const TAG = /^(Beginner|Intermediate|Advanced|Little Dragon Master|All class|Top rank)$/;
const isTitle = (s: string) => s.length < 90 && / · /.test(s) && !/[.!?:”"]$/.test(s) && !/^(White|Green|Brown|Beginner)/.test(s) && /^[A-Z]/.test(s);

export function LessonBlocks({ lines, setup }: { lines: string[]; setup: boolean }) {
  const blocks: string[][] = [];
  let b: string[] = [];
  for (const l of lines) { if (!l.trim()) { if (b.length) blocks.push(b); b = []; } else b.push(l.replace(/\s+$/, '')); }
  if (b.length) blocks.push(b);
  const out: ReactNode[] = [];
  const seen: Record<string, 1> = {};
  let time: string | null = null;
  let k = 0;
  for (let bl of blocks) {
    // Room diagrams: keep the sentences once, drop the labels
    if (setup) bl = bl.filter((l) => { const t = l.trim(); if (!/[a-z]/.test(t) || t.split(/\s+/).length < 3 || seen[t]) return false; seen[t] = 1; return true; });
    if (!bl.length) continue;
    // A time slot: "0–2" then "2 MIN"
    if (bl.every((l) => /^\d+–\d+$/.test(l.trim()) || /^\d+ MIN$/.test(l.trim()))) {
      for (const raw of bl) {
        const l = raw.trim();
        if (/–/.test(l)) time = l;
        else { out.push(<div key={k++}><span className="ls-time">{(time ? `${time} min · ` : '') + l.replace(' MIN', ' min')}</span></div>); time = null; }
      }
      continue;
    }
    // Join wrapped lines back into sentences
    const paras: string[] = [];
    let p = '';
    for (const l of bl) {
      const t = l.trim(), lead = /^(\d+[.)]|[•\-–]|Round \d|Say:|Goal:|Why|Script|Step \d)/.test(t);
      const wrap = p && !TAG.test(t) && !TAG.test(p) && !lead && ((p.length >= 70 && !/[.!?”]$/.test(p)) || (/^[a-z(]/.test(t) && !/[.!?:”]$/.test(p)));
      if (wrap) p += ' ' + t; else { if (p) paras.push(p); p = t; }
    }
    if (p) paras.push(p);
    for (const t of paras) {
      if (TAG.test(t) || /^(White|Green|Brown)( · [A-Za-z& 0-9]+)+$/.test(t)) { out.push(<span key={k++} className="ls-tag">{t}</span>); continue; }
      if (isTitle(t)) { out.push(<h4 key={k++}>{t}</h4>); continue; }
      const goal = /^Goal:/.exec(t), why = /^Why( this game)?:/.exec(t);
      const inner = goal ? <><span className="ls-goal">Goal:</span>{t.slice(5)}</> : why ? <><b>{why[0]}</b>{t.slice(why[0].length)}</> : t;
      if (/^Say:|^“/.test(t) || /^Script \d/.test(t)) out.push(<div key={k++} className="ls-say">{inner}</div>);
      else out.push(<p key={k++}>{inner}</p>);
    }
  }
  return <>{out}</>;
}
