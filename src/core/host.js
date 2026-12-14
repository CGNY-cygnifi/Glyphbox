// Where the app runs. The copy published as a Claude artifact may not reach
// other sites or register a service worker, so the parts that need the
// network are hidden there. See tools/artifact.mjs.
export const FULL_APP = 'https://tonfall.cygnifi.tech';
export const inArtifact = () => globalThis.document?.querySelector?.('meta[name="tonfall:host"]')?.content === 'artifact';
/** Can the app fetch from other sites (ListenBrainz, BitMidi)? */
export const online = () => !inArtifact();
