// Guided learning of one piece: a plan of small steps – one section at a time,
// hands apart, hands together, slowly in tempo – ending with the whole piece.
// Pure logic; the player walks through the steps.

/**
 * @param {object} score a Score from core/score.js
 * @returns {Array<{id:string, section:{name:string|null, from:number, to:number, whole:boolean},
 *   mode:'wait'|'tempo', hands:'R'|'L'|'both', rate:number}>} bar indices are 0-based
 */
export function guideSteps(score) {
  const first = score.firstBarNumber ?? 1;
  const last = score.bars - 1;
  let sections = (score.sections || []).map((s) => ({ name: s.name, from: Math.max(0, s.from - first), to: Math.min(last, s.to - first), whole: false }));
  if (!sections.length && score.bars > 6) {
    // No sections in the song: practise four bars at a time.
    for (let from = 0; from <= last; from += 4) {
      const to = Math.min(last, from + 3);
      sections.push({ name: `${from + first}–${to + first}`, from, to, whole: false });
    }
  }
  if (sections.length < 2) sections = [];
  const whole = { name: null, from: 0, to: last, whole: true };
  const two = score.notes.some((n) => n.hand === 'L') && score.notes.some((n) => n.hand !== 'L');

  const steps = [];
  const add = (section, mode, hands, rate) => steps.push({ id: `${steps.length}`, section, mode, hands, rate });
  const apart = (section) => {
    const inside = (n) => n.bar >= section.from && n.bar <= section.to;
    if (two && score.notes.some((n) => inside(n) && n.hand !== 'L')) add(section, 'wait', 'R', 1);
    if (two && score.notes.some((n) => inside(n) && n.hand === 'L')) add(section, 'wait', 'L', 1);
  };
  for (const section of sections) {
    apart(section);
    add(section, 'wait', 'both', 1);
    add(section, 'tempo', 'both', 0.7);
  }
  if (!sections.length) apart(whole);
  add(whole, 'wait', 'both', 1);
  add(whole, 'tempo', 'both', 0.8);
  add(whole, 'tempo', 'both', 1);
  return steps;
}

/** A step counts as done when the performance earned at least one star. */
export const stepPassed = (result) => Boolean(result) && (result.stars || 0) >= 1;
