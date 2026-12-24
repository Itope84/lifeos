/**
 * An open tab (or the web app on a phone's home screen) keeps running the build it was opened with. This moves it on to
 * a new one without getting in the way: it looks for one when the tab comes back, and loads it at a moment when nothing
 * is lost, moving to another page or coming back after a while.
 */
const AWAY_MS = 5 * 60_000;
const LOOK_MS = 30 * 60_000;

let stale = false;
let holds = 0;

/** Something that a reload would lose (a picked file, say). Returns the way to let go. */
export function holdReload() {
  holds++;
  return () => {
    holds--;
  };
}

function writing() {
  const on = document.activeElement;
  if (on instanceof HTMLElement && on.isContentEditable) return true;
  return Array.from(
    document.querySelectorAll<HTMLInputElement>('textarea, input:not([type=hidden])'),
  ).some((x) => !!x.value && x.type !== 'checkbox' && x.type !== 'radio');
}

function reload() {
  if (!stale || holds || writing()) return;
  stale = false;
  location.reload();
}

/** On every move to another page; a moment later, once the address has moved too. */
export const movedOn = () => void setTimeout(reload, 400);

export function watchForUpdates(registration: ServiceWorkerRegistration) {
  // The first worker of a new browser also "takes over": that page is already the newest.
  if (navigator.serviceWorker.controller)
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      stale = true;
    });
  const look = () => void registration.update().catch(() => {});
  let left = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      left = Date.now();
      return;
    }
    if (left && Date.now() - left > AWAY_MS) reload();
    look();
  });
  setInterval(() => document.visibilityState === 'visible' && look(), LOOK_MS);
}
