// Placeholder massing (replaced by the full model).
export default function build(b, def) {
  const { w, d } = def.footprint;
  b.box(w * 0.8, 12, d * 0.8, 'granite', { y0: 0 });
  b.solid(w * 0.8, 12, d * 0.8);
}
