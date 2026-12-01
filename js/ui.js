// Small helpers for drawing screens. Each screen builds its HTML as text, puts it
// in <main>, then attaches what the buttons do.

/** Makes text safe to put inside HTML (so a wine called "A & B" can't break the page). */
export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Goes to another screen, e.g. go('#/wine/W015'). */
export function go(hash) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = hash;
}

export function main() {
  return document.getElementById('main');
}

/**
 * Puts a screen on the page and scrolls back to the top.
 * { wide: true } lets the screen use the whole width (the map on an iPad).
 */
export function show(html, { wide = false } = {}) {
  const el = main();
  const sameScreen = el.dataset.hash === location.hash;
  el.innerHTML = html;
  el.dataset.hash = location.hash;
  el.classList.toggle('page-wide', wide);
  if (!sameScreen) window.scrollTo(0, 0);   // redrawing the same screen keeps your place
  window.dispatchEvent(new Event('cellar-screen'));   // lets app.js fill in the "Updated …" line
  return el;
}

/** The rectangle around all the given elements, on the screen. */
export function unionRect(elements) {
  const rects = [...elements].map(el => el.getBoundingClientRect());
  if (!rects.length) return null;
  const left = Math.min(...rects.map(r => r.left)), top = Math.min(...rects.map(r => r.top));
  const right = Math.max(...rects.map(r => r.right)), bottom = Math.max(...rects.map(r => r.bottom));
  return { left, top, width: right - left, height: bottom - top };
}

/** Whether the person has asked their phone for less motion. */
export const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Runs fn when the element matching selector is tapped. */
export function on(selector, fn, root = main()) {
  root.querySelectorAll(selector).forEach(el => el.addEventListener('click', fn));
}

/** The top bar: a Back button (if wanted) and the screen title. */
export function topBar(title, backTo) {
  return `
    <header class="top-bar">
      ${backTo ? `<a class="btn btn-back" href="${esc(backTo)}">‹ Back</a>` : ''}
      <h1>${esc(title)}</h1>
    </header>`;
}

/** "Updated 10:42 today", "Updated Tue 3 Dec 18:05". */
export function whenText(date) {
  if (!date) return 'Not updated yet';
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const today = new Date().toDateString() === date.toDateString();
  const day = today ? 'today' : date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return `Updated ${time} ${day}`;
}

/** Sets a button to "Saving…" and stops double taps. Returns a function that puts it back. */
export function busyButton(button, text = 'Saving…') {
  const old = button.textContent;
  button.disabled = true;
  button.textContent = text;
  return () => {
    button.disabled = false;
    button.textContent = old;
  };
}

/** A big, clear message box. kind is 'error', 'warn' or 'ok'. */
export function messageBox(text, kind = 'error') {
  return text ? `<div class="message message-${kind}" role="alert">${esc(text)}</div>` : '';
}
