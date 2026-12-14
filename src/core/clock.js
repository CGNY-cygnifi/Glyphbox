// The shared playback clock. Position is kept in beats so tempo changes, pause
// and seeking never move the music; everything (falling notes, staff cursor,
// audio scheduling, matching) reads the same clock.

export class PlaybackClock {
  /**
   * @param {object} [opts]
   * @param {() => number} [opts.now] time source in seconds (inject for tests)
   * @param {number} [opts.bpm] quarter notes per minute
   * @param {number} [opts.rate] tempo multiplier chosen by the student (1 = written tempo)
   */
  constructor({ now = () => performance.now() / 1000, bpm = 100, rate = 1 } = {}) {
    this.now = now;
    this.bpm = bpm;
    this.rate = rate;
    this.running = false;
    this.loop = null;
    this._anchorBeat = 0;
    this._anchorTime = 0;
  }

  /** Beats per second at the current tempo and rate. */
  get beatsPerSecond() {
    return (this.bpm * this.rate) / 60;
  }

  get secondsPerBeat() {
    return 1 / this.beatsPerSecond;
  }

  /** Current position in beats. */
  get beat() {
    if (!this.running) return this._anchorBeat;
    return this._anchorBeat + (this.now() - this._anchorTime) * this.beatsPerSecond;
  }

  _reanchor(beat = this.beat) {
    this._anchorBeat = beat;
    this._anchorTime = this.now();
  }

  start() {
    if (this.running) return;
    this._anchorTime = this.now();
    this.running = true;
  }

  pause() {
    if (!this.running) return;
    this._anchorBeat = this.beat;
    this.running = false;
  }

  seek(beat) {
    this._reanchor(beat);
  }

  setBpm(bpm) {
    this._reanchor();
    this.bpm = bpm;
  }

  setRate(rate) {
    this._reanchor();
    this.rate = rate;
  }

  /** Loop between two beat positions; `to` must be greater than `from`. */
  setLoop(from, to) {
    this.loop = to > from ? { from, to } : null;
  }

  clearLoop() {
    this.loop = null;
  }

  /**
   * Call once per frame. Wraps the position when a loop end is passed.
   * @returns {{ beat: number, wrapped: boolean }}
   */
  tick() {
    let beat = this.beat;
    let wrapped = false;
    if (this.loop && this.running && beat >= this.loop.to) {
      const len = this.loop.to - this.loop.from;
      beat = this.loop.from + ((beat - this.loop.to) % len);
      this._reanchor(beat);
      wrapped = true;
    }
    return { beat, wrapped };
  }

  /** Time (same domain as `now`) at which `beat` is reached if nothing changes. */
  timeAtBeat(beat) {
    const base = this.running ? this._anchorTime : this.now();
    return base + (beat - this._anchorBeat) / this.beatsPerSecond;
  }

  /** Beat position at a given time, for timestamped input events. */
  beatAtTime(time) {
    if (!this.running) return this._anchorBeat;
    return this._anchorBeat + (time - this._anchorTime) * this.beatsPerSecond;
  }
}
