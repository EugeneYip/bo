// Coffee, food and corner shops: walk up, press F, pick from the menu, pay. Purchases grant small
// buffs (coffee = energy, food = health) and feed the economy, stats and achievements.
import { POIS } from '../world/mapdata.js';
import { fmtMoney } from './geo.js';

const COFFEE = [
  { id: 'regular', name: 'Regular coffee', sub: 'Cream and two sugars. The house standard.', price: 2.75, effect: 'caffeine' },
  { id: 'iced', name: 'Iced coffee', sub: 'Yes, even in January. Especially in January.', price: 3.25, effect: 'caffeine' },
  { id: 'coldbrew', name: 'Cold brew', sub: 'Steeped all night. Wakes the dead.', price: 4.5, effect: 'caffeine', strength: 1.5 },
  { id: 'cream_donut', name: 'Boston cream donut', sub: 'Custard, chocolate, regret.', price: 2.25, effect: 'food', heal: 10 },
  { id: 'muffin', name: 'Blueberry muffin', sub: 'Wild blueberries, crunchy sugar top.', price: 3.0, effect: 'food', heal: 12 },
];
const MENUS = {
  coffee: COFFEE,
  sals_pasticceria: [
    { id: 'cannoli', name: 'Cannoli', sub: 'Filled to order. Never ahead of time.', price: 4.5, effect: 'food', heal: 15 },
    { id: 'sfogliatella', name: 'Sfogliatella', sub: 'A thousand flaky layers and orange ricotta.', price: 4.75, effect: 'food', heal: 15 },
    { id: 'espresso', name: 'Espresso', sub: 'Small cup, big opinions.', price: 3.0, effect: 'caffeine', strength: 1.3 },
    { id: 'lobster_tail', name: 'Lobster tail pastry', sub: 'No lobster. All cream.', price: 6.0, effect: 'food', heal: 20 },
  ],
  lansdowne_franks: [
    { id: 'frank', name: 'Ballpark frank', sub: 'Steamed bun, yellow mustard, relish.', price: 5.5, effect: 'food', heal: 20 },
    { id: 'sausage', name: 'Sausage and peppers', sub: 'Grilled onions, the works.', price: 8.0, effect: 'food', heal: 30 },
    { id: 'fried_dough', name: 'Fried dough', sub: 'Powdered sugar everywhere. Everywhere.', price: 6.0, effect: 'food', heal: 15 },
    { id: 'lemonade', name: 'Fresh lemonade', sub: 'Squeezed while you wait.', price: 4.0, effect: 'food', heal: 5 },
  ],
  golden_dumpling: [
    { id: 'soup_dumplings', name: 'Soup dumplings', sub: 'Six to a basket. Mind the broth.', price: 9.5, effect: 'food', heal: 30 },
    { id: 'scallion', name: 'Scallion pancake', sub: 'Crispy, chewy, gone in a minute.', price: 6.0, effect: 'food', heal: 20 },
    { id: 'bubble_tea', name: 'Bubble tea', sub: 'Brown sugar milk tea.', price: 5.5, effect: 'caffeine' },
  ],
  copley_deli: [
    { id: 'roast_beef', name: 'Roast beef sandwich', sub: 'North Shore style, three-way.', price: 11.0, effect: 'food', heal: 35 },
    { id: 'italian_sub', name: 'Italian sub', sub: 'Oil, vinegar, hots on request.', price: 10.5, effect: 'food', heal: 35 },
    { id: 'chowder_cup', name: 'Cup of chowder', sub: 'Thick enough to stand a spoon in.', price: 6.5, effect: 'food', heal: 20 },
  ],
  dock_square_chowder: [
    { id: 'chowder', name: 'New England clam chowder', sub: 'Oyster crackers on top. Not on the side.', price: 8.5, effect: 'food', heal: 30 },
    { id: 'lobster_roll', name: 'Lobster roll', sub: 'Warm with butter or cold with mayo. Choose wisely.', price: 28.0, effect: 'food', heal: 60 },
    { id: 'fried_clams', name: 'Fried clams', sub: 'Whole bellies, tartar sauce.', price: 19.0, effect: 'food', heal: 45 },
    { id: 'frappe', name: 'Coffee frappe', sub: 'It\'s a milkshake. Don\'t argue.', price: 6.0, effect: 'caffeine' },
  ],
  causeway_slice: 'pizza',
  kenmore_pizza: 'pizza',
  pizza: [
    { id: 'cheese', name: 'Cheese slice', sub: 'Big, floppy, perfect.', price: 4.0, effect: 'food', heal: 20 },
    { id: 'pepperoni', name: 'Pepperoni slice', sub: 'Cupped and crispy.', price: 4.5, effect: 'food', heal: 22 },
    { id: 'calzone', name: 'Calzone', sub: 'A whole pizza wearing a jacket.', price: 9.0, effect: 'food', heal: 45 },
  ],
  charles_st_market: [
    { id: 'trail_map', name: 'Freedom Trail map', sub: 'Marks the three nearest hidden medallions for a while.', price: 5.0, effect: 'reveal' },
    { id: 'water', name: 'Bottled water', sub: 'For when the bubbler is broken.', price: 2.0, effect: 'food', heal: 8 },
    { id: 'sunglasses', name: 'Sunglasses', sub: 'Golden hour hits different.', price: 15.0, effect: 'none' },
    { id: 'umbrella', name: 'Umbrella', sub: 'Nor\'easter insurance.', price: 12.0, effect: 'none' },
  ],
};

function menuFor(poi) {
  let m = MENUS[poi.id] || MENUS[poi.kind] || COFFEE;
  if (typeof m === 'string') m = MENUS[m];
  return m;
}

export function createShops(game) {
  const { ctx, hud, markers } = game;
  const list = POIS.filter((p) => p.kind === 'coffee' || p.kind === 'food' || p.kind === 'shop').map((p) => ({ ...p, menu: menuFor(p) }));
  const byId = new Map(list.map((s) => [s.id, s]));
  const marks = [];
  let checkT = 0;
  let near = null;

  const shops = {
    list,
    focus: null,
    get: (id) => byId.get(id),
    get near() {
      return near;
    },
    init() {
      for (const s of list) {
        const m = markers.add({
          x: s.pos.x, z: s.pos.z, radius: 1.4, icon: s.kind === 'food' ? 'food' : s.kind === 'shop' ? 'shop' : 'coffee',
          color: s.kind === 'food' ? '#ff9a5c' : s.kind === 'shop' ? '#7fd1ff' : '#d9a066', small: true, label: '', showDistance: false,
          beam: false, ring: true, maxDistance: 70, kind: 'shop', iconHeight: 2.8, wallHeight: 0.6,
        });
        marks.push(m);
      }
    },
    open(id) {
      const s = byId.get(id);
      if (!s) return;
      game.audio?.play?.('door');
      if (!game.store.data.discoveries.shops.includes(s.id)) game.store.data.discoveries.shops.push(s.id);
      const money = game.money;
      hud.openMenu({
        title: s.name,
        subtitle: s.kind === 'coffee' ? 'Coffee & donuts · open late' : s.kind === 'shop' ? 'Corner market · since forever' : 'Order at the counter',
        icon: s.kind === 'food' ? 'food' : s.kind === 'shop' ? 'shop' : 'coffee',
        color: s.kind === 'food' ? '#ff9a5c' : s.kind === 'shop' ? '#7fd1ff' : '#d9a066',
        wallet: fmtMoney(money),
        keepOpen: true,
        items: s.menu.map((it) => ({ label: it.name, sub: it.sub, price: `$${it.price.toFixed(2)}`, disabled: false })),
        onSelect: (i) => {
          shops.buy(s.id, s.menu[i].id);
          if (hud.menuOpen) hud.closeMenu(true);
        },
      });
    },
    buy(shopId, itemId) {
      const s = byId.get(shopId);
      const it = s?.menu.find((m) => m.id === itemId);
      if (!it) return false;
      if (!game.spend(it.price, `${it.name} · ${s.name}`)) {
        game.audio?.play?.('deny');
        hud.feed({ text: 'Not enough cash', sub: `${it.name} costs $${it.price.toFixed(2)}`, icon: 'money', color: '#e8473f' });
        return false;
      }
      game.audio?.play?.('purchase');
      const st = game.store.data.stats;
      st.purchases = (st.purchases || 0) + 1;
      applyEffect(it);
      if (it.effect === 'caffeine') game.achievements.unlock('caffeinated');
      if (it.id === 'lobster_roll') game.achievements.unlock('lobster_roll');
      if (st.purchases >= 10) game.achievements.unlock('regular');
      const data = { shop: s.id, item: it.id, price: it.price, name: it.name };
      ctx.events.emit('shop:purchase', data);
      game.director.signal('shop:purchase', data);
      game.autosave('purchase');
      return true;
    },
    update(dt) {
      checkT -= dt;
      if (checkT <= 0) {
        checkT = 0.15;
        near = null;
        if (!game.inVehicle() && !game.ride.active) {
          const p = game.pos();
          let best = 3.2;
          for (const s of list) {
            const d = Math.hypot(s.pos.x - p.x, s.pos.z - p.z);
            if (d < best) {
              best = d;
              near = s;
            }
          }
        }
      }
      game.requestPrompt(near ? ['F', `Order at ${near.name}`] : null, 'shop');
      if (near && game.promptOwner === 'shop' && ctx.input?.pressed?.('interact') && !hud.menuOpen) shops.open(near.id);
    },
  };

  function applyEffect(it) {
    if (it.effect === 'caffeine') {
      const secs = 120 * (it.strength || 1);
      game.buffs.caffeine = Math.max(game.buffs.caffeine || 0, secs);
      hud.feed({ text: it.name, sub: `Caffeinated · ${Math.round(secs)} s of extra pep`, amount: -it.price, icon: 'coffee', color: '#d9a066' });
      ctx.events.emit('player:buff', { type: 'caffeine', seconds: secs, multiplier: 1.18 });
    } else if (it.effect === 'food') {
      const p = ctx.player;
      if (p && typeof p.health === 'number') p.health = Math.min(p.maxHealth || 100, p.health + (it.heal || 10));
      hud.feed({ text: it.name, sub: 'Delicious. Health restored', amount: -it.price, icon: 'food', color: '#ff9a5c' });
      ctx.events.emit('player:heal', { amount: it.heal || 10 });
    } else if (it.effect === 'reveal') {
      game.collectibles.revealNearest(3, 240);
      hud.feed({ text: it.name, sub: 'Three medallions marked nearby', amount: -it.price, icon: 'medallion', color: '#c98a4b' });
    } else {
      hud.feed({ text: it.name, sub: 'Looking sharp', amount: -it.price, icon: 'shop', color: '#7fd1ff' });
    }
  }

  return shops;
}
