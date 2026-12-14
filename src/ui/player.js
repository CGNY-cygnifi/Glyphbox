// Route #/spela/<songId>: the full-screen player for a song.
import { app } from '../app.js';
import { h, clear, icon } from './dom.js';
import { t, tx, addStrings } from '../i18n.js';
import { guideSteps, stepPassed } from '../core/guide.js';
import { toast, dialog } from './toast.js';
import { buildScore, availableArrangements } from '../core/score.js';
import { Player } from './player-core.js';
import { preferredArrangement, playHash } from './home.js';

addStrings({
  sv: {
    'guide.step': 'Steg {n} av {total}',
    'guide.whole': 'Hela stycket',
    'guide.section': 'Avsnitt {name}',
    'guide.hand.R': 'höger hand',
    'guide.hand.L': 'vänster hand',
    'guide.hand.both': 'båda händerna',
    'guide.hand.one': 'i lugn takt',
    'guide.wait': 'musiken väntar på dig',
    'guide.tempo': 'i tempo, {pct} %',
    'guide.next': 'Nästa steg',
    'guide.again': 'Stjärnan saknas än – prova steget en gång till, eller gå vidare ändå.',
    'guide.list': 'Alla steg',
    'guide.done': 'Du kan hela stycket. Bra jobbat!',
    'guide.doneMark': 'klart',
  },
  en: {
    'guide.step': 'Step {n} of {total}',
    'guide.whole': 'The whole piece',
    'guide.section': 'Section {name}',
    'guide.hand.R': 'right hand',
    'guide.hand.L': 'left hand',
    'guide.hand.both': 'both hands',
    'guide.hand.one': 'at an easy pace',
    'guide.wait': 'the music waits for you',
    'guide.tempo': 'in tempo, {pct} %',
    'guide.next': 'Next step',
    'guide.again': 'No star yet – try the step once more, or move on anyway.',
    'guide.list': 'All steps',
    'guide.done': 'You can play the whole piece. Well done!',
    'guide.doneMark': 'done',
  },
});

export default function mount(view, { params, query, navigate, back }) {
  const song = app.song(params.id);
  if (!song) {
    view.append(h('div', { class: 'page' }, h('div', { class: 'empty' }, t('common.soon'), h('br'), h('a', { href: '#/' }, t('common.back')))));
    return null;
  }
  const arrangements = availableArrangements(song);
  const arrangement = arrangements.includes(query.arr) ? query.arr : preferredArrangement(song);
  const score = buildScore(song, { arrangement });
  const title = tx(song.title);

  const picker =
    arrangements.length > 1
      ? h(
          'select',
          { 'aria-label': t('arr.original'), onchange: (e) => navigate(playHash(song, { ...query, arr: e.target.value }), { replace: true }) },
          arrangements.map((a) => h('option', { value: a, selected: a === arrangement }, t(`arr.${a}`))),
        )
      : null;

  // Guided learning: section by section, hands apart, together, then in tempo.
  const steps = query.guide ? guideSteps(score) : null;
  const guideKey = `${song.id}:${arrangement}`;
  let stepIndex = steps ? Math.min(steps.length - 1, app.progress.guides?.[guideKey]?.step || 0) : 0;
  const twoHands = steps ? steps.some((st) => st.hands !== 'both') : false;
  const stepLabel = (st) =>
    [
      st.section.whole ? t('guide.whole') : t('guide.section', { name: st.section.name }),
      twoHands ? t(`guide.hand.${st.hands}`) : null,
      st.mode === 'wait' ? t('guide.wait') : t('guide.tempo', { pct: Math.round(st.rate * 100) }),
    ]
      .filter(Boolean)
      .join(' · ');
  const guideChip = steps
    ? h('button', { type: 'button', class: 'chip on guide-chip', title: t('guide.list'), onclick: () => listSteps() }, icon('flag', 14), h('span', {}))
    : null;
  const applyStep = (index, start = true) => {
    stepIndex = Math.max(0, Math.min(steps.length - 1, index));
    const st = steps[stepIndex];
    guideChip.lastChild.textContent = `${t('guide.step', { n: stepIndex + 1, total: steps.length })} · ${stepLabel(st)}`;
    app.updateProgress((p) => {
      const g = ((p.guides ||= {})[guideKey] ||= { step: 0, done: false });
      g.step = stepIndex;
    });
    player.setRange(st.section.from, st.section.to, st.section.whole);
    player.setHands(st.hands);
    player.setMode(st.mode);
    player.setRate(st.rate);
    player.restart();
    if (start) player.play();
  };
  const nextStep = () => {
    if (stepIndex >= steps.length - 1) {
      app.updateProgress((p) => {
        ((p.guides ||= {})[guideKey] ||= { step: 0 }).done = true;
      });
      toast(t('guide.done'));
      return back('#/');
    }
    applyStep(stepIndex + 1);
  };
  function listSteps() {
    dialog(
      (close) => [
        h('h2', {}, t('guide.list')),
        h(
          'ol',
          { class: 'guide-list' },
          steps.map((st, i) =>
            h(
              'li',
              {},
              h(
                'button',
                { type: 'button', class: `btn ghost${i === stepIndex ? ' on' : ''}`, 'aria-current': i === stepIndex ? 'step' : null, onclick: () => (close(), applyStep(i)) },
                `${i + 1}. ${stepLabel(st)}`,
                i < stepIndex ? h('span', { class: 'muted small' }, ` ✓ ${t('guide.doneMark')}`) : null,
              ),
            ),
          ),
        ),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: close }, t('common.close'))),
      ],
      { label: t('guide.list') },
    );
  }

  const holder = h('div', { style: { height: '100%' } });
  clear(view).append(holder);
  const player = new Player(holder, {
    score,
    title,
    subtitle: song.composer,
    mode: ['listen', 'wait', 'tempo'].includes(query.mode) ? query.mode : undefined,
    lockMode: false,
    activity: { id: `song:${song.id}:${arrangement}`, kind: 'song', songId: song.id, arrangement },
    extraTop: [picker, guideChip].filter(Boolean),
    onExit: () => back('#/'),
    resultActions: steps
      ? (r) => [
          stepPassed(r) ? null : h('p', { class: 'muted small', style: { flexBasis: '100%', margin: 0 } }, t('guide.again')),
          h('button', { type: 'button', class: stepPassed(r) ? 'btn primary' : 'btn', onclick: nextStep }, icon('flag', 16), t('guide.next')),
        ]
      : null,
  });
  if (steps) applyStep(stepIndex, false);
  if (query.view) player.setView(query.view);
  if (!steps && query.from && query.to) {
    const first = score.firstBarNumber;
    player.setRange(Number(query.from) - first, Number(query.to) - first);
  }
  app.updateProgress((p) => {
    p.resume = { route: playHash(song, { arr: arrangement }), label: title, at: Date.now() };
  });
  // The click that opened the song is the gesture audio needs: start right away.
  if (query.auto !== '0') {
    requestAnimationFrame(() => {
      if (app.synth.ensure() && (player.mode !== 'listen' || app.synth.ready)) player.play();
    });
  }
  return () => player.destroy();
}
