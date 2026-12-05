// Inline SVG glyphs (24x24, currentColor) used by markers, the reward feed and menus.
const svg = (body) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  star: svg('<path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"/>'),
  person: svg('<circle cx="12" cy="6.5" r="3.6"/><path d="M4.5 21c.6-5 3.4-8 7.5-8s6.9 3 7.5 8z"/>'),
  coffee: svg('<path d="M4 8h12v6.5A5.5 5.5 0 0 1 10.5 20h-1A5.5 5.5 0 0 1 4 14.5z"/><path d="M16 9.5h1.6a2.9 2.9 0 0 1 0 5.8H16v-1.8h1.6a1.1 1.1 0 0 0 0-2.2H16z"/><path d="M8 2.5c1 1 1 2.2 0 3.3M11.5 2.5c1 1 1 2.2 0 3.3" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linecap="round"/>'),
  food: svg('<path d="M6 2.5h1.6v7a2.4 2.4 0 0 0 1.3 2.1V21.5H6.9V11.6A2.4 2.4 0 0 0 8.2 9.5h-.6V2.5H9v7h1.4v-7H12v7a3.8 3.8 0 0 1-2.1 3.4v8.6H7.1v-8.6A3.8 3.8 0 0 1 5 9.5v-7z"/><path d="M17.5 2.5c2 1.3 3 4 3 7 0 2-.8 3.4-2.3 3.9v8.1h-2.1v-19z"/>'),
  shop: svg('<path d="M3 9l1.6-5.5h14.8L21 9a3 3 0 0 1-5.6 1.4A3 3 0 0 1 12 12a3 3 0 0 1-3.4-1.6A3 3 0 0 1 3 9z"/><path d="M5 13.3V21h5v-5h4v5h5v-7.7a4.6 4.6 0 0 1-3.6-.9 4.7 4.7 0 0 1-6.8 0 4.6 4.6 0 0 1-3.6.9z"/>'),
  tstation: svg('<circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M6.5 7h11v3h-4v8h-3v-8h-4z"/>'),
  flag: svg('<path d="M5 2.5h1.8v19H5z"/><path d="M7.5 3.5h12l-2.6 4.2 2.6 4.3h-12z"/>'),
  checkered: svg('<path d="M4 2.5h1.8v19H4z"/><path d="M6.6 3.5H20v9H6.6z" opacity=".35"/><path d="M6.6 3.5h3.35v3H6.6zM13.3 3.5h3.35v3H13.3zM9.95 6.5h3.35v3H9.95zM16.65 6.5H20v3h-3.35zM6.6 9.5h3.35v3H6.6zM13.3 9.5h3.35v3H13.3z"/>'),
  box: svg('<path d="M12 2l9 4.5v11L12 22l-9-4.5v-11z" opacity=".35"/><path d="M12 2l9 4.5L12 11 3 6.5z"/><path d="M12 11v11l-9-4.5v-11z" opacity=".7"/>'),
  car: svg('<path d="M5.2 10.5l1.7-4.6A2 2 0 0 1 8.8 4.5h6.4a2 2 0 0 1 1.9 1.4l1.7 4.6A2.6 2.6 0 0 1 20.5 13v4.5h-2V19a1.5 1.5 0 0 1-3 0v-1.5h-7V19a1.5 1.5 0 0 1-3 0v-1.5h-2V13a2.6 2.6 0 0 1 1.7-2.5zm2.3-.5h9l-1.3-3.6H8.8zM6.5 15.3a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8zm11 0a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8z"/>'),
  taxi: svg('<path d="M9.5 2.5h5l.5 2h-6z"/><path d="M5.2 11l1.7-4.4A2 2 0 0 1 8.8 5.3h6.4a2 2 0 0 1 1.9 1.3L18.8 11a2.6 2.6 0 0 1 1.7 2.5v4.5h-2v1.5a1.5 1.5 0 0 1-3 0V18h-7v1.5a1.5 1.5 0 0 1-3 0V18h-2v-4.5A2.6 2.6 0 0 1 5.2 11zm2.3-.4h9l-1.3-3.5H8.8zM6.5 15.6a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8zm11 0a1.4 1.4 0 1 0 0-2.8 1.4 1.4 0 0 0 0 2.8z"/>'),
  duck: svg('<path d="M15.2 4a3.6 3.6 0 0 1 3.5 2.9l2.8.9-2.6 1.6a3.6 3.6 0 0 1-1.4 2.1c2.6.4 4 1.4 4 3.5 0 3.6-3.8 6-9 6-4.8 0-8.5-2.4-9-6.6l3.4 1.1c1 .3 2-.1 2.8-.8 1-.9 1.6-2.1 1.8-3.4A3.6 3.6 0 0 1 15.2 4zm.2 2.4a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/>'),
  landmark: svg('<path d="M12 2l10 5v2H2V7z"/><path d="M4 10.5h2.5v7H4zM8.5 10.5H11v7H8.5zM13 10.5h2.5v7H13zM17.5 10.5H20v7h-2.5z"/><path d="M2.5 19h19v2.5h-19z"/>'),
  medallion: svg('<circle cx="12" cy="12" r="9.5" opacity=".45"/><circle cx="12" cy="12" r="7.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 6.8l1.5 3.2 3.4.4-2.5 2.3.7 3.4-3.1-1.7-3.1 1.7.7-3.4-2.5-2.3 3.4-.4z"/>'),
  trophy: svg('<path d="M7 3h10v2h3.5v2.5A4.5 4.5 0 0 1 16.3 12 5.5 5.5 0 0 1 13 14.7V17h3.5v3.5h-9V17H11v-2.3A5.5 5.5 0 0 1 7.7 12 4.5 4.5 0 0 1 3.5 7.5V5H7zm0 4H5.5v.5A2.5 2.5 0 0 0 7.2 9.9 7 7 0 0 1 7 8.5zm10 0v1.5c0 .5 0 1-.2 1.4a2.5 2.5 0 0 0 1.7-2.4V7z"/>'),
  bell: svg('<path d="M12 2.5a1.5 1.5 0 0 1 1.5 1.5v.7A6 6 0 0 1 18 10.5v4.3l2 2.7v1H4v-1l2-2.7v-4.3a6 6 0 0 1 4.5-5.8V4A1.5 1.5 0 0 1 12 2.5z"/><path d="M9.5 20h5a2.5 2.5 0 0 1-5 0z"/>'),
  pin: svg('<path d="M12 2a7 7 0 0 1 7 7c0 5-7 13-7 13S5 14 5 9a7 7 0 0 1 7-7zm0 4.3a2.7 2.7 0 1 0 0 5.4 2.7 2.7 0 0 0 0-5.4z"/>'),
  info: svg('<circle cx="12" cy="12" r="10" opacity=".3"/><path d="M11 10.5h2V17h-2zM12 6.5a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6z"/>'),
  money: svg('<path d="M2.5 6h19v12h-19z" opacity=".35"/><path d="M12 8.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM4.5 8h2.2A2.2 2.2 0 0 1 4.5 10.2zM19.5 16h-2.2a2.2 2.2 0 0 1 2.2-2.2z"/>'),
};
