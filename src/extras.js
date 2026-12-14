// Things that live outside the views and react to what the student does:
// practice reminders, badges, XP levels and challenge grades.
// main.js calls startExtras(app) once at start.
import './ui/habit-strings.js';
import { toast } from './ui/toast.js';
import { t, tx } from './i18n.js';
import { xpFor } from './core/storage.js';
import { newBadges, xpLevel, STICKERS, challengeProgress, challengeWindow, updateChallengeEntry } from './core/badges.js';
import { startReminders, showNotification } from './core/reminders.js';

/** Everything the badge rules need, for the active profile. */
export function badgeContext(app, now = Date.now()) {
  return {
    progress: app.progress,
    attempts: app.store.getAttempts(app.profile.id),
    habit: app.settings.habit,
    now,
    genreOf: (songId) => app.song(songId)?.genre,
  };
}

/** Save badges whose rule is now met. Returns the new badge ids. */
export function awardBadges(app, now = Date.now()) {
  const fresh = newBadges(badgeContext(app, now));
  if (fresh.length) {
    app.updateProgress((p) => {
      for (const id of fresh) p.badges[id] ||= now;
    });
  }
  return fresh;
}

/** Update the standing in every open challenge. Returns [{ challenge, grade }] for new grades. */
export function updateChallenges(app, now = Date.now()) {
  const attempts = app.store.getAttempts(app.profile.id);
  const reachedNow = [];
  for (const challenge of app.content.challenges || []) {
    if (challengeWindow(challenge, now).state !== 'active') continue;
    const standing = challengeProgress(challenge, attempts, now);
    const { entry, reached } = updateChallengeEntry(app.progress.challenges?.[challenge.id], challenge, standing, now);
    const old = app.progress.challenges?.[challenge.id];
    if (!old && !standing.stars) continue; // nothing played yet
    if (old && JSON.stringify(old) === JSON.stringify(entry)) continue; // nothing changed
    app.updateProgress((p) => {
      (p.challenges ||= {})[challenge.id] = entry;
    });
    for (const grade of reached) reachedNow.push({ challenge, grade: challenge.grades.find((g) => g.id === grade) });
  }
  return reachedNow;
}

export function startExtras(app) {
  startReminders(app, {
    onRemind: async ({ late, goalMin }) => {
      const body = t(late ? 'rem.late' : 'rem.body', { min: goalMin });
      // A system notification only makes sense when the app is not in front.
      if (!late && document.hidden && (await showNotification(t('rem.title'), body))) return;
      toast(`♪ ${body}`, 6000);
    },
  });

  // Toasts come one at a time, also when two checks follow closely on each other.
  let freeAt = 0;
  const announce = (texts) => {
    for (const text of texts.slice(0, 4)) {
      const at = Math.max(Date.now() + 600, freeAt);
      freeAt = at + 1500;
      setTimeout(() => toast(`★ ${text}`, 4200), at - Date.now());
    }
  };

  // Certificates are written by the course; here they are only announced.
  let knownCerts = new Set(Object.keys(app.progress.certificates || {}));
  const newCertificates = () => {
    const now = Object.keys(app.progress.certificates || {});
    const fresh = now.filter((id) => !knownCerts.has(id));
    knownCerts = new Set(now);
    return fresh;
  };

  // True while celebrate() itself saves badges and challenge standings: those
  // saves emit 'progress' too and must not start another round.
  let busy = false;
  const celebrate = (attempt) => {
    if (busy) return;
    busy = true;
    try {
      const kid = app.isChild;
      const messages = [];
      if (attempt) {
        const xp = app.progress.xp || 0;
        const before = xpLevel(Math.max(0, xp - xpFor(attempt))).level;
        const after = xpLevel(xp).level;
        if (after > before) messages.push(kid && STICKERS[after - 1] ? t('xp.sticker', { n: after, sticker: STICKERS[after - 1] }) : t('xp.levelup', { n: after }));
      }
      for (const { challenge, grade } of updateChallenges(app)) messages.push(t('ch.toast', { grade: tx(grade.title), title: tx(challenge.title) }));
      for (const id of newCertificates()) {
        const track = app.content.course?.tracks?.find((tr) => tr.id === id);
        messages.push(t('cert.toast', { track: track ? tx(track.title, kid) : id }));
      }
      for (const id of awardBadges(app)) messages.push(t('badge.toast', { name: t(`badge.${id}`) }));
      announce(messages);
    } finally {
      busy = false;
    }
  };

  app.on('attempt', celebrate);
  // Progress also changes without a new attempt: a lesson is marked as done
  // (and a certificate written) right after its attempt was saved. Several
  // changes in a row are checked once.
  let pending = 0;
  app.on('progress', () => {
    if (busy || pending) return;
    pending = setTimeout(() => {
      pending = 0;
      celebrate(null);
    }, 0);
  });
  // Catch up after a restore or a sync that brought in attempts from elsewhere.
  // Another profile's certificates are not news.
  app.on('profile', () => {
    knownCerts = new Set(Object.keys(app.progress.certificates || {}));
    setTimeout(() => celebrate(null), 0);
  });
  setTimeout(() => celebrate(null), 1500);
}
