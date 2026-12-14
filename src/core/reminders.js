// Local practice reminders. No server and no push service is involved, which
// sets an honest limit: a reminder can only be shown while the app is open
// (in a tab, or installed and running). If the time passes while the app is
// closed, the reminder is shown as a friendly line the next time it opens.
// The browser's notification permission is only asked for when the student
// presses the button for it.
import { dayKey } from './storage.js';
import { reminderDue, nextReminderAt, normalizeHabit } from './habits.js';

const MAX_TIMER = 2 ** 31 - 1;

/** "unsupported" | "default" | "granted" | "denied" */
export function notificationState() {
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

/** Ask for permission to show notifications. Call only from a click. */
export async function askNotificationPermission() {
  if (typeof Notification === 'undefined') return 'unsupported';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

/** Show a system notification if allowed. Returns true when one was shown. */
export async function showNotification(title, body) {
  if (notificationState() !== 'granted') return false;
  const options = { body, icon: 'assets/icon.svg', tag: 'tonfall-reminder' };
  try {
    const registration = await globalThis.navigator?.serviceWorker?.getRegistration?.();
    if (registration?.showNotification) {
      await registration.showNotification(title, options);
      return true;
    }
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

/**
 * Keep reminders running for the active profile.
 * @param {object} app the shared app object (profile, settings, progress, store, on)
 * @param {{onRemind:(info:{late:boolean, goalMin:number}) => void, now?:() => number}} options
 *        late is true when the reminder time passed while the app was closed
 * @returns {() => void} stop
 */
export function startReminders(app, { onRemind, now = () => Date.now() }) {
  let timer = null;
  const key = () => `reminder:${app.profile.id}`;

  const check = (late) => {
    const habit = app.settings.habit;
    if (!reminderDue(habit, app.progress.days, now(), app.store.kv.get(key()))) return;
    app.store.kv.set(key(), dayKey(now()));
    onRemind({ late, goalMin: normalizeHabit(habit).goalMin });
  };

  const schedule = () => {
    clearTimeout(timer);
    const at = nextReminderAt(app.settings.habit, now());
    if (at == null) return;
    timer = setTimeout(
      () => {
        check(false);
        schedule();
      },
      Math.min(MAX_TIMER, Math.max(1000, at - now() + 500)),
    );
  };

  const offSettings = app.on('settings', (patch) => 'habit' in patch && schedule());
  const offProfile = app.on('profile', schedule);
  // A reminder whose time passed while the app was closed.
  setTimeout(() => check(true), 4000);
  schedule();
  return () => {
    clearTimeout(timer);
    offSettings();
    offProfile();
  };
}
