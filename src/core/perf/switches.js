// Runtime A/B switches of the render-path perf components (all on). ?perfdbg=no<name> leaves a
// component uninstalled for the whole session; these turn an installed one off and on again in the
// same page, so that its cost is measured on the same game state (tools: in-page paired benches):
//   window.__perfOn.viewcull = false
// Read once per call by each component (a property read).
export const perfOn = { emptyskip: true, twopass: true, batchgrid: true, viewcull: true, aotransp: true };
if (typeof window !== 'undefined') window.__perfOn = perfOn;
