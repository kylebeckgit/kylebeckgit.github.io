// Which panel owns a held computer or MIDI note. noteUp goes back to the panel
// that received that note's noteDown, including after the visible tab changes.
// Leaving a panel releases every note it still holds, so a voice cannot stay
// on across a tab switch.

export function createNoteRouter(panels) {
  const owner = new Map();
  const panel = (name) => panels[name] || {};

  return {
    down(name, midi, velocity) {
      const previous = owner.get(midi);
      if (previous && previous !== name) {
        owner.delete(midi);
        panel(previous).up?.(midi);
      }
      owner.set(midi, name);
      panel(name).down?.(midi, velocity);
    },
    up(midi) {
      const name = owner.get(midi);
      if (!name) return;
      owner.delete(midi);
      panel(name).up?.(midi);
    },
    leave(name) {
      const midis = [];
      for (const [midi, heldBy] of owner) {
        if (heldBy === name) midis.push(midi);
      }
      for (const midi of midis) owner.delete(midi);
      if (!midis.length) return;
      const target = panel(name);
      if (target.releaseAll) target.releaseAll(midis);
      else for (const midi of midis) target.up?.(midi);
    },
  };
}
