// Brand typefaces (latin subsets only, bundled by Vite): Barlow Condensed for display and
// numerals, Inter for body text.
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/inter/latin-600.css';
import '@fontsource/inter/latin-700.css';
import '@fontsource/inter/latin-400-italic.css';
import '@fontsource/inter/latin-500-italic.css';
import '@fontsource/barlow-condensed/latin-500.css';
import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/barlow-condensed/latin-900.css';
import '@fontsource/barlow-condensed/latin-800-italic.css';
import '@fontsource/barlow-condensed/latin-900-italic.css';

const FACES = [
  '400 16px Inter', '500 16px Inter', '600 16px Inter', '700 16px Inter', 'italic 500 16px Inter',
  '500 16px "Barlow Condensed"', '600 16px "Barlow Condensed"', '700 16px "Barlow Condensed"',
  '800 16px "Barlow Condensed"', 'italic 900 16px "Barlow Condensed"', 'italic 800 16px "Barlow Condensed"',
];

/** Kick off font loads early (canvas text never triggers them by itself). */
export function preloadFonts() {
  if (!document.fonts?.load) return Promise.resolve();
  return Promise.all(FACES.map((f) => document.fonts.load(f).catch(() => null))).then(() => undefined);
}
