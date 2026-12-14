/**
 * One upload range per attribute without a new { start, count } object per call (perf s9).
 *
 * `setUpdateRange(a, start, count)` does what `a.clearUpdateRanges(); a.addUpdateRange(start, count)`
 * does, but pushes a range object kept per attribute instead of a fresh literal. The per-frame
 * instance uploads (fleet, crowd, view twins) made one literal per attribute per frame; that site sat
 * at the top of the objects that outlive the scavenges (perf_freeze --alloc promoted), the garbage
 * behind the first major GC in play. three reads the range only while it uploads (a single range is
 * never merged or changed) and then empties the list, so the reused object is never seen stale.
 */
const _range = new WeakMap();

export function setUpdateRange(attr, start, count) {
  let r = _range.get(attr);
  if (r === undefined) {
    r = { start: 0, count: 0 };
    _range.set(attr, r);
  }
  r.start = start;
  r.count = count;
  const list = attr.updateRanges;
  list.length = 0;
  list.push(r);
}
