// [perf] perf s10: plan data that nothing reads after load is let go at the end of boot.
//
//   dropPlanData(ctx) -> { outskirtLots, outskirtTrees }   (counts let go)
//
// ctx.world.outskirts.lots / .trees (world/outskirts.js planOutskirts: ~8 MB of band lot footprints
// with their polygons, and tree masses; pushLot 6.0 MB + addTree 1.9 MB live in the s9 heap census)
// are read while the world is built only: world.js (band colliders, band masses), outskirts.js
// (band geometry, tree masses). No system, test, tool or window.__game consumer reads them later
// (s10: every reader of `outskirts` in src/ and tools/). ARCHITECTURE.md publishes
// world.outskirts.lots "for building impostors": a builder that reads it during the load still sees
// it (this runs after every builder and the warm-up); one that reads it in play must remove the drop.
// The arrays are emptied rather than deleted, so a late reader iterates nothing instead of throwing.
// world.outskirts.streets and .masses stay.

export function dropPlanData(ctx) {
  const out = { outskirtLots: 0, outskirtTrees: 0 };
  const o = ctx.world?.outskirts;
  if (o) {
    out.outskirtLots = o.lots?.length || 0;
    out.outskirtTrees = o.trees?.length || 0;
    o.lots = [];
    o.trees = [];
  }
  return out;
}
