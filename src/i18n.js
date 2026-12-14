// Translations. Swedish and English ship with the app; every UI module adds
// its own strings with addStrings(), so a new language is one object per module.
const dict = { sv: {}, en: {} };
let lang = 'sv';

export const LANGS = { sv: 'Svenska', en: 'English' };

export function addStrings(pack) {
  for (const [code, strings] of Object.entries(pack)) Object.assign((dict[code] ||= {}), strings);
}

export function setLang(code) {
  lang = dict[code] ? code : 'sv';
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}

export const getLang = () => lang;

/** Translate a key; {name} placeholders are filled from params. */
export function t(key, params) {
  let text = dict[lang][key] ?? dict.sv[key] ?? key;
  if (params) for (const [name, value] of Object.entries(params)) text = text.replaceAll(`{${name}}`, value);
  return text;
}

/**
 * Pick the current language from a content object such as { sv, en }.
 * With kid = true a shorter "kid" variant is preferred when the content has one:
 * { sv, en, kid: { sv, en } }.
 */
export function tx(value, kid = false) {
  if (value == null) return '';
  if (typeof value !== 'object') return String(value);
  if (kid && value.kid) return tx(value.kid);
  return value[lang] ?? value.sv ?? value.en ?? '';
}

addStrings({
  sv: {
    'app.name': 'Tonfall',
    'app.tagline': 'Se tonerna falla. Lär dig spela.',
    'nav.play': 'Spela',
    'nav.course': 'Kurs',
    'nav.train': 'Träna',
    'nav.progress': 'Framsteg',
    'nav.profile': 'Profil',
    'common.back': 'Tillbaka',
    'common.close': 'Stäng',
    'common.cancel': 'Avbryt',
    'common.save': 'Spara',
    'common.done': 'Klar',
    'common.next': 'Nästa',
    'common.start': 'Starta',
    'common.continue': 'Fortsätt',
    'common.again': 'Spela igen',
    'common.yes': 'Ja',
    'common.no': 'Nej',
    'common.all': 'Alla',
    'common.level': 'Nivå',
    'common.soon': 'Den här delen laddas inte just nu.',
    'common.bars': 'takt {from}–{to}',
    'common.bar': 'takt {n}',
    'hand.L': 'Vänster',
    'hand.R': 'Höger',
    'hand.both': 'Båda',
    'hand.L.short': 'V',
    'hand.R.short': 'H',
    'mode.listen': 'Lyssna',
    'mode.wait': 'Vänta',
    'mode.tempo': 'Tempo',
    'mode.listen.help': 'Appen spelar – du tittar och lyssnar.',
    'mode.wait.help': 'Musiken väntar tills du spelar rätt ton.',
    'mode.tempo.help': 'Pulsen går vidare – håll takten.',
    'fb.early': 'tidigt',
    'fb.late': 'sent',
    'arr.melody': 'Bara melodi',
    'arr.bass': 'Melodi + bas',
    'arr.fifth': 'Melodi + kvinter',
    'arr.triad': 'Melodi + ackord',
    'arr.broken': 'Melodi + brutna ackord',
    'arr.original': 'Hela arrangemanget',
    'arr.comp': 'Ackordkomp',
    'genre.egna': 'Tonfalls egna',
    'genre.barnvisor': 'Barnvisor',
    'genre.visor': 'Visor & folkmusik',
    'genre.klassiskt': 'Klassiskt',
    'genre.jul': 'Jul',
    'genre.evergreens': 'Evergreens',
    'host.offline': 'Den här delen behöver hämta från nätet och fungerar bara i den fullständiga appen:',
    'genre.pop': 'Pop',
    'genre.blues': 'Blues',
    'genre.import': 'Mina importer',
    'input.midi': 'MIDI',
    'input.mic': 'Mikrofon',
    'input.touch': 'Skärmpiano',
    'input.keys': 'Datorns tangentbord',
  },
  en: {
    'app.name': 'Tonfall',
    'app.tagline': 'Watch the notes fall. Learn to play.',
    'nav.play': 'Play',
    'nav.course': 'Course',
    'nav.train': 'Train',
    'nav.progress': 'Progress',
    'nav.profile': 'Profile',
    'common.back': 'Back',
    'common.close': 'Close',
    'common.cancel': 'Cancel',
    'common.save': 'Save',
    'common.done': 'Done',
    'common.next': 'Next',
    'common.start': 'Start',
    'common.continue': 'Continue',
    'common.again': 'Play again',
    'common.yes': 'Yes',
    'common.no': 'No',
    'common.all': 'All',
    'common.level': 'Level',
    'common.soon': 'This part is not available right now.',
    'common.bars': 'bars {from}–{to}',
    'common.bar': 'bar {n}',
    'hand.L': 'Left',
    'hand.R': 'Right',
    'hand.both': 'Both',
    'hand.L.short': 'L',
    'hand.R.short': 'R',
    'mode.listen': 'Listen',
    'mode.wait': 'Wait',
    'mode.tempo': 'Tempo',
    'mode.listen.help': 'The app plays – you watch and listen.',
    'mode.wait.help': 'The music waits until you play the right note.',
    'mode.tempo.help': 'The pulse keeps going – keep time.',
    'fb.early': 'early',
    'fb.late': 'late',
    'arr.melody': 'Melody only',
    'arr.bass': 'Melody + bass',
    'arr.fifth': 'Melody + fifths',
    'arr.triad': 'Melody + chords',
    'arr.broken': 'Melody + broken chords',
    'arr.original': 'Full arrangement',
    'arr.comp': 'Chord comping',
    'genre.egna': 'Tonfall originals',
    'genre.barnvisor': 'Children’s songs',
    'genre.visor': 'Folk & traditional',
    'genre.klassiskt': 'Classical',
    'genre.jul': 'Christmas',
    'genre.evergreens': 'Evergreens',
    'host.offline': 'This part needs to fetch from the internet and only works in the full app:',
    'genre.pop': 'Pop',
    'genre.blues': 'Blues',
    'genre.import': 'My imports',
    'input.midi': 'MIDI',
    'input.mic': 'Microphone',
    'input.touch': 'On-screen piano',
    'input.keys': 'Computer keyboard',
  },
});
