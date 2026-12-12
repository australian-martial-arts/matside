// The copy of Matside served inside AMA OS (built with NEXT_PUBLIC_IN_AMAOS=1, at /matside/ on AMA OS's own address).
// It signs in with the AMA OS sign-in (same Supabase project, AMA OS's saved session), so staff don't sign in twice,
// and it reads and writes the same rs_* tables as the standalone Matside, so both always show the same roster, timesheets and leave.
// The standalone Matside (GitHub Pages) is built without the flag and works exactly as before.
export const IN_AMAOS = process.env.NEXT_PUBLIC_IN_AMAOS === '1';
/** True when this copy is shown inside the AMA OS page (an iframe), not opened on its own. */
export const inFrame = () => { try { return typeof window !== 'undefined' && window.parent !== window; } catch { return true; } };
/** Tell the AMA OS page which Matside page is showing, so a reload opens the same place. */
export function tellAmaOs(path: string) {
  if (!IN_AMAOS || !inFrame()) return;
  try { window.parent.postMessage({ matside: { path } }, window.location.origin); } catch { /* ignore */ }
}
