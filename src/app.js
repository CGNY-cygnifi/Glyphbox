// Application state shared by every view: the store, the active profile,
// audio, input and loaded content.
import { Emitter } from './core/emitter.js';
import { Store, LocalKV } from './core/storage.js';
import { Synth } from './audio/synth.js';
import { InputHub } from './input/hub.js';
import { MidiInput } from './input/midi.js';
import { KeysInput } from './input/keys.js';
import { setLang } from './i18n.js';

class App extends Emitter {
  init() {
    // ?lab=<name> gives a separate storage space, handy for trying things out
    // without touching the real profiles.
    const lab = new URLSearchParams(location.search).get('lab');
    this.store = new Store(new LocalKV(window.localStorage, lab ? `tonfall-${lab.replace(/[^a-z0-9]/gi, '')}:` : 'tonfall:'));
    if (!this.store.activeId || !this.store.getProfile()) {
      const langs = navigator.languages || [navigator.language || 'sv'];
      const lang = langs.some((l) => l.startsWith('sv')) ? 'sv' : langs[0]?.startsWith('en') ? 'en' : 'sv';
      this.store.createProfile({ lang });
    }
    this.synth = new Synth();
    this.input = new InputHub();
    this.midi = new MidiInput(this.input);
    this.keys = new KeysInput(this.input);
    this.keys.attach();
    this.mic = null; // created on demand, see enableMic()
    this.ble = null; // Bluetooth MIDI, created by the instrument test when asked for
    this.content = { packs: [], songs: new Map(), course: null, challenges: [] };

    // What the student plays is heard through the app (an acoustic piano
    // heard by the microphone already makes its own sound).
    this.input.on('on', (e) => {
      if (e.source !== 'mic') this.synth.noteOn(e.midi, e.velocity, 'piano');
    });
    this.input.on('off', (e) => {
      if (e.source !== 'mic') this.synth.noteOff(e.midi, 'piano');
    });
    this.input.on('sustain', (e) => this.synth.setSustain(e.on));
    // Browsers only allow sound after a gesture.
    const unlock = () => this.synth.ensure();
    window.addEventListener('pointerdown', unlock, { passive: true });
    // iOS Safari only lets audio start on touchend/click, not on touchstart.
    window.addEventListener('touchend', unlock, { passive: true });
    window.addEventListener('click', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    // Coming back to the installed app: wake the audio again.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.synth.ctx) this.synth.ensure();
    });
    window.addEventListener('blur', () => this.input.releaseAll());

    this.loadProfile();
    // Reconnect MIDI silently when permission was given before.
    if (this.midi.supported && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'midi' })
        .then((p) => p.state === 'granted' && this.midi.enable())
        .catch(() => {});
    }
  }

  /** (Re)read the active profile and apply its settings. */
  loadProfile() {
    this.profile = this.store.getProfile();
    this.applySettings();
    this.emit('profile', this.profile);
  }

  get settings() {
    return this.profile.settings;
  }

  get isChild() {
    return this.profile.kind === 'child';
  }

  get progress() {
    return this.store.getProgress(this.profile.id);
  }

  updateProgress(fn) {
    const progress = this.store.updateProgress(this.profile.id, fn);
    this.emit('progress', progress);
    return progress;
  }

  /** Change settings for the active profile and persist them. */
  setSettings(patch) {
    Object.assign(this.profile.settings, patch);
    this.store.saveProfile(this.profile);
    this.applySettings();
    this.emit('settings', patch);
  }

  saveProfile() {
    this.store.saveProfile(this.profile);
    this.emit('profile', this.profile);
  }

  applySettings() {
    const s = this.settings;
    setLang(s.lang);
    for (const [channel, value] of Object.entries(s.volumes)) this.synth.setVolume(channel, value);
    const root = document.documentElement;
    root.classList.toggle('contrast', Boolean(s.contrast));
    root.classList.toggle('reduce-motion', Boolean(s.reduceMotion));
    root.classList.toggle('child', this.profile.kind === 'child');
    root.style.setProperty('--note-scale', s.noteSize || 1);
    this.midi.selected = s.midiDevice || '';
  }

  switchProfile(id) {
    this.store.setActive(id);
    this.loadProfile();
  }

  /** Every song the active profile can see: packs plus the profile's own imports. */
  songs({ includeHidden = false } = {}) {
    const list = [...this.content.songs.values(), ...this.store.getImports(this.profile.id)];
    if (includeHidden) return list;
    const g = this.profile.guardian;
    return list.filter(
      (song) =>
        !g.hidden.includes(song.id) &&
        (!g.maxLevel || (song.level || 1) <= g.maxLevel) &&
        (!g.genres.length || !g.genres.includes(song.genre)),
    );
  }

  song(id) {
    return this.content.songs.get(id) || this.store.getImports(this.profile.id).find((s) => s.id === id) || null;
  }

  /** Save a finished attempt for the active profile. Returns the updated progress. */
  recordAttempt(fields) {
    const attempt = this.store.newAttempt(fields);
    this.store.addAttempt(this.profile.id, attempt);
    const progress = this.progress;
    this.emit('attempt', attempt);
    this.emit('progress', progress);
    return { attempt, progress };
  }

  /** Start listening to the microphone (loads the detector on first use). */
  async enableMic() {
    if (!this.mic) {
      const { MicInput } = await import('./input/mic.js');
      this.mic = new MicInput(this.input);
    }
    return this.mic.enable();
  }

  disableMic() {
    this.mic?.disable();
  }
}

export const app = new App();
