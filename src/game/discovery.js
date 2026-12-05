// Landmark / neighborhood discovery bonuses and POI proximity events.
//   landmark:discovered(def)  district:enter(district)  poi:enter(poi)
import { LANDMARKS, POIS, DISTRICTS } from '../world/mapdata.js';
import { districtAt } from './geo.js';

const BIG = { zakim: 140, fenwaypark: 95, prudential: 80, hancock: 75, bunkerhill: 70, ussconstitution: 70, longfellow: 90, tdgarden: 70, mitdome: 70, statehouse: 60, quincymarket: 55, cityhall: 60 };

export function createDiscovery(game) {
  const { ctx, hud } = game;
  let t = 0;
  let district = null;
  const insidePoi = new Set();
  const d = game.store.data.discoveries;

  const api = {
    get district() {
      return district;
    },
    discovered: (id) => d.landmarks.includes(id),
    discover(l, silent = false) {
      if (d.landmarks.includes(l.id)) return false;
      d.landmarks.push(l.id);
      if (!silent) {
        game.audio?.play?.('discover');
        game.addMoney(50, null);
        hud.feed({ text: `Landmark discovered`, sub: l.name, amount: 50, icon: 'landmark', color: '#ffd27a', seconds: 5 });
      }
      if (d.landmarks.length >= 10) game.achievements.unlock('tourist');
      if (d.landmarks.length >= LANDMARKS.length) game.achievements.unlock('know_it_all');
      ctx.events.emit('landmark:discovered', l);
      game.autosave('discovery');
      return true;
    },
    update(dt) {
      if ((t -= dt) > 0 || game.ride.active === 'cutscene') return;
      t = 0.25;
      const p = game.pos();
      if (!game.started) return;
      for (const l of LANDMARKS) {
        if (d.landmarks.includes(l.id)) continue;
        if (Math.hypot(l.pos.x - p.x, l.pos.z - p.z) < (BIG[l.id] || 45)) api.discover(l);
      }
      const dist = districtAt(p.x, p.z);
      if (dist && dist !== district) {
        district = dist;
        // the UI layer announces districts itself (and emits district:enter); avoid a second banner
        if (typeof ctx.ui?.banner !== 'function') ctx.events.emit('district:enter', dist);
        if (!d.districts.includes(dist.id)) {
          d.districts.push(dist.id);
          if (d.districts.length > 1) {
            game.addMoney(25, null);
            hud.feed({ text: `New neighborhood`, sub: dist.name, amount: 25, icon: 'pin', color: '#7fd1ff' });
          }
          if (d.districts.length >= DISTRICTS.length) game.achievements.unlock('neighborhoods');
        }
      } else if (!dist) district = null;
      for (const poi of POIS) {
        const inside = Math.hypot(poi.pos.x - p.x, poi.pos.z - p.z) < 6;
        const key = poi.id || poi.name;
        if (inside && !insidePoi.has(key)) {
          insidePoi.add(key);
          ctx.events.emit('poi:enter', poi);
        } else if (!inside && insidePoi.has(key) && Math.hypot(poi.pos.x - p.x, poi.pos.z - p.z) > 9) insidePoi.delete(key);
      }
      if (game.money >= 5000) game.achievements.unlock('big_spender');
    },
  };
  return api;
}
