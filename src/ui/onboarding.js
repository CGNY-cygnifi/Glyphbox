// First-run welcome. Everything is optional: one click starts the first exercise.
import { app } from '../app.js';
import { h, icon, clear, add, loadCss } from './dom.js';
import { t, addStrings, LANGS, setLang } from '../i18n.js';

loadCss('src/ui/onboarding.css');

addStrings({
  sv: {
    'ob.title': 'Välkommen till Tonfall',
    'ob.lead': 'Se tonerna falla, spela med och lär dig läsa noter – i din egen takt. Inget konto behövs.',
    'ob.lang': 'Språk',
    'ob.name': 'Vad heter du? (valfritt)',
    'ob.kind': 'Vem spelar?',
    'ob.kind.adult': 'Vuxen eller tonåring',
    'ob.kind.child': 'Barn',
    'ob.now': 'Spela direkt',
    'ob.custom': 'Anpassa först',
    'ob.skip': 'Hoppa över',
    'ob.exp': 'Hur mycket har du spelat?',
    'ob.exp.new': 'Aldrig',
    'ob.exp.some': 'Lite grann',
    'ob.exp.returning': 'Spelade förr',
    'ob.exp.advanced': 'Spelar ofta',
    'ob.goal': 'Vad vill du helst?',
    'ob.goal.songs': 'Spela låtar jag känner igen',
    'ob.goal.read': 'Lära mig läsa noter',
    'ob.goal.chords': 'Kompa med ackord',
    'ob.goal.try': 'Bara prova',
    'ob.instr': 'Vad har du att spela på?',
    'ob.instr.digital': 'Digitalpiano eller keyboard',
    'ob.instr.acoustic': 'Akustiskt piano',
    'ob.instr.none': 'Inget instrument än',
    'ob.input': 'Så här lyssnar appen',
    'ob.input.midi': 'USB eller Bluetooth (MIDI)',
    'ob.input.mic': 'Mikrofonen',
    'ob.input.touch': 'Skärmpianot',
    'ob.input.keys': 'Datorns tangentbord',
    'ob.input.midi.help': 'Säkrast och snabbast. Koppla in sladden så frågar webbläsaren om lov.',
    'ob.input.mic.help': 'Appen lyssnar på en ton i taget. Ljudet lämnar aldrig enheten.',
    'ob.input.touch.help': 'Spela på skärmen. Fungerar bäst på surfplatta.',
    'ob.input.keys.help': 'Tangenterna A–J är pianots vita tangenter.',
    'ob.start': 'Hur vill du börja?',
    'ob.start.first': 'Prova första övningen',
    'ob.start.first.sub': 'Hitta C och spela dina första toner',
    'ob.start.test': 'Gör ett kort nivåtest',
    'ob.start.test.sub': 'Tre korta stycken – så föreslår vi var du börjar',
    'ob.start.library': 'Gå till låtarna',
    'ob.start.library.sub': 'Välj fritt och se noterna falla',
    'ob.back': 'Tillbaka',
  },
  en: {
    'ob.title': 'Welcome to Tonfall',
    'ob.lead': 'Watch the notes fall, play along and learn to read music – at your own pace. No account needed.',
    'ob.lang': 'Language',
    'ob.name': 'What is your name? (optional)',
    'ob.kind': 'Who is playing?',
    'ob.kind.adult': 'Adult or teenager',
    'ob.kind.child': 'Child',
    'ob.now': 'Play right away',
    'ob.custom': 'Set things up first',
    'ob.skip': 'Skip',
    'ob.exp': 'How much have you played?',
    'ob.exp.new': 'Never',
    'ob.exp.some': 'A little',
    'ob.exp.returning': 'I used to play',
    'ob.exp.advanced': 'I play often',
    'ob.goal': 'What would you like most?',
    'ob.goal.songs': 'Play songs I recognise',
    'ob.goal.read': 'Learn to read music',
    'ob.goal.chords': 'Accompany with chords',
    'ob.goal.try': 'Just try it',
    'ob.instr': 'What do you have to play on?',
    'ob.instr.digital': 'Digital piano or keyboard',
    'ob.instr.acoustic': 'Acoustic piano',
    'ob.instr.none': 'No instrument yet',
    'ob.input': 'How the app listens',
    'ob.input.midi': 'USB or Bluetooth (MIDI)',
    'ob.input.mic': 'The microphone',
    'ob.input.touch': 'The on-screen piano',
    'ob.input.keys': 'The computer keyboard',
    'ob.input.midi.help': 'Most reliable and fastest. Plug in the cable and the browser asks for permission.',
    'ob.input.mic.help': 'The app listens to one note at a time. Audio never leaves the device.',
    'ob.input.touch.help': 'Play on the screen. Works best on a tablet.',
    'ob.input.keys.help': 'Keys A–J are the white keys of the piano.',
    'ob.start': 'How would you like to begin?',
    'ob.start.first': 'Try the first exercise',
    'ob.start.first.sub': 'Find C and play your first notes',
    'ob.start.test': 'Take a short placement test',
    'ob.start.test.sub': 'Three short pieces – then we suggest where to start',
    'ob.start.library': 'Go to the songs',
    'ob.start.library.sub': 'Choose freely and watch the notes fall',
    'ob.back': 'Back',
  },
});

/** Hash of the very first exercise in the course (or the first song as a fallback). */
export function firstExerciseHash() {
  const lesson = app.content.course?.units?.[0]?.lessons?.[0];
  return lesson ? `#/lektion/${lesson.id}` : '#/spela/forsta-stegen?mode=wait';
}

export function showOnboarding({ navigate }) {
  const overlay = h('div', { class: 'overlay onboarding', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('ob.title') });
  const box = h('div', { class: 'dialog ob' });
  overlay.append(box);
  document.body.append(overlay);
  let step = 0;
  const p = app.profile;
  const ob = p.onboarding;

  const finish = (hash) => {
    ob.done = true;
    app.saveProfile();
    app.applySettings(); // the profile may have become a child profile
    overlay.remove();
    if (ob.input === 'midi') app.midi.enable();
    if (ob.input === 'mic') app.enableMic().catch(() => {});
    if (hash) navigate(hash);
    else navigate(location.hash || '#/', { replace: true });
  };

  const choices = (label, key, options, onPick) =>
    h(
      'fieldset',
      { class: 'ob-set' },
      h('legend', {}, label),
      h(
        'div',
        { class: 'row wrap' },
        options.map(([value, text]) =>
          h(
            'button',
            {
              type: 'button',
              class: 'chip',
              'aria-pressed': String(ob[key] === value),
              onclick: () => {
                ob[key] = value;
                onPick?.(value);
                draw();
              },
            },
            text,
          ),
        ),
      ),
    );

  function draw() {
    clear(box);
    if (step === 0) {
      const name = h('input', { type: 'text', value: p.name, maxlength: '24', autocomplete: 'off', oninput: (e) => (p.name = e.target.value.trim()) });
      add(
        box,
        h('div', { class: 'ob-hero', 'aria-hidden': 'true' }, h('i', {}), h('i', {}), h('i', {}), h('i', {}), h('i', {}), h('b', {})),
        h('h1', {}, t('ob.title')),
        h('p', { class: 'lead' }, t('ob.lead')),
        h(
          'div',
          { class: 'row wrap between' },
          h(
            'div',
            { class: 'seg', role: 'group', 'aria-label': t('ob.lang') },
            Object.entries(LANGS).map(([code, label]) =>
              h(
                'button',
                {
                  type: 'button',
                  class: p.settings.lang === code ? 'on' : '',
                  'aria-pressed': String(p.settings.lang === code),
                  onclick: () => {
                    p.settings.lang = code;
                    setLang(code);
                    app.store.saveProfile(p);
                    draw();
                  },
                },
                label,
              ),
            ),
          ),
          h(
            'div',
            { class: 'seg', role: 'group', 'aria-label': t('ob.kind') },
            [['adult', t('ob.kind.adult')], ['child', t('ob.kind.child')]].map(([kind, label]) =>
              h('button', { type: 'button', class: p.kind === kind ? 'on' : '', 'aria-pressed': String(p.kind === kind), onclick: () => ((p.kind = kind), draw()) }, label),
            ),
          ),
        ),
        h('label', { class: 'field' }, t('ob.name'), name),
        h(
          'div',
          { class: 'row wrap ob-actions' },
          h('button', { type: 'button', class: 'btn primary big', onclick: () => finish(firstExerciseHash()) }, icon('play'), t('ob.now')),
          h('button', { type: 'button', class: 'btn big', onclick: () => ((step = 1), draw()) }, t('ob.custom')),
          h('button', { type: 'button', class: 'btn ghost', onclick: () => finish(null) }, t('ob.skip')),
        ),
      );
    } else if (step === 1) {
      const guess = { digital: 'midi', acoustic: 'mic', none: matchMedia('(pointer: coarse)').matches ? 'touch' : 'keys' };
      add(
        box,
        h('h2', {}, t('ob.exp')),
        choices(t('ob.exp'), 'experience', [['new', t('ob.exp.new')], ['some', t('ob.exp.some')], ['returning', t('ob.exp.returning')], ['advanced', t('ob.exp.advanced')]]),
        choices(t('ob.goal'), 'goal', [['songs', t('ob.goal.songs')], ['read', t('ob.goal.read')], ['chords', t('ob.goal.chords')], ['try', t('ob.goal.try')]]),
        choices(t('ob.instr'), 'instrument', [['digital', t('ob.instr.digital')], ['acoustic', t('ob.instr.acoustic')], ['none', t('ob.instr.none')]], (v) => (ob.input = guess[v])),
        choices(t('ob.input'), 'input', [['midi', t('ob.input.midi')], ['mic', t('ob.input.mic')], ['touch', t('ob.input.touch')], ['keys', t('ob.input.keys')]]),
        ob.input ? h('p', { class: 'hint' }, icon('info', 14), ' ', t(`ob.input.${ob.input}.help`)) : null,
        h(
          'div',
          { class: 'row between ob-actions' },
          h('button', { type: 'button', class: 'btn ghost', onclick: () => ((step = 0), draw()) }, icon('back', 16), t('ob.back')),
          h('button', { type: 'button', class: 'btn primary', onclick: () => ((step = 2), draw()) }, t('common.next'), icon('next', 16)),
        ),
      );
      box.querySelector('fieldset legend')?.classList.add('sr-only');
    } else {
      const option = (ic, title, sub, hash, primary) =>
        h('button', { type: 'button', class: `ob-option${primary ? ' primary' : ''}`, onclick: () => finish(hash) }, h('span', { class: 'quick-icon' }, icon(ic, 22)), h('span', {}, h('strong', {}, title), h('small', {}, sub)), icon('next', 18));
      add(
        box,
        h('h2', {}, t('ob.start')),
        option('play', t('ob.start.first'), t('ob.start.first.sub'), firstExerciseHash(), true),
        option('flag', t('ob.start.test'), t('ob.start.test.sub'), '#/nivatest'),
        option('music', t('ob.start.library'), t('ob.start.library.sub'), '#/'),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: () => ((step = 1), draw()) }, icon('back', 16), t('ob.back'))),
      );
    }
    box.querySelector('.btn.primary, .ob-option.primary')?.focus();
  }
  draw();
}
