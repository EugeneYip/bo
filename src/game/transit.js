// T-station fast travel. Visit a station once to unlock it; at any station press F, pick a
// destination, pay the fare, ride underground (fade + train audio) and come up at the other end.
import { POIS } from '../world/mapdata.js';
import { fmtMoney, headingTo } from './geo.js';

export const LINE_COLORS = { red: '#da291c', green: '#00843d', blue: '#003da5', orange: '#ed8b00', silver: '#7c878e' };
export const FARE = 2.4;

export function createTransit(game) {
  const { ctx, hud } = game;
  const stations = POIS.filter((p) => p.kind === 'tstation');
  const byId = new Map(stations.map((s) => [s.id, s]));
  let near = null;
  let checkT = 0;
  let trip = null; // { to, phase, t }

  const transit = {
    stations,
    suggest: null,
    get near() {
      return near;
    },
    get busy() {
      return !!trip;
    },
    station: (id) => byId.get(id) || null,
    discovered: (id) => game.store.data.discoveries.stations.includes(id),
    unlock(id, announce = false) {
      if (!byId.has(id) || transit.discovered(id)) return false;
      game.store.data.discoveries.stations.push(id);
      if (announce) hud.feed({ text: `${byId.get(id).name} station`, sub: 'T station unlocked for fast travel', icon: 'tstation', color: '#3d8bff' });
      return true;
    },
    open(fromId) {
      const from = byId.get(fromId);
      if (!from) return;
      transit.unlock(fromId);
      const options = stations
        .filter((s) => s.id !== fromId)
        .sort((a, b) => (b.id === transit.suggest) - (a.id === transit.suggest) || transit.discovered(b.id) - transit.discovered(a.id) || a.name.localeCompare(b.name));
      game.audio?.play?.('click');
      hud.openMenu({
        title: `${from.name}`,
        subtitle: `Inbound & outbound · fare $${FARE.toFixed(2)}`,
        icon: 'tstation',
        color: '#3d8bff',
        wallet: fmtMoney(game.money),
        items: options.map((s) => ({
          label: s.name,
          sub: transit.discovered(s.id) ? (s.id === transit.suggest ? 'Recommended' : `${s.line.map((l) => l[0].toUpperCase() + l.slice(1)).join(' / ')} Line`) : 'Not visited yet',
          price: `$${FARE.toFixed(2)}`,
          dots: s.line.map((l) => LINE_COLORS[l] || '#999'),
          disabled: !transit.discovered(s.id),
        })),
        onSelect: (i) => transit.ride(fromId, options[i].id),
      });
    },
    ride(fromId, toId) {
      const to = byId.get(toId), from = byId.get(fromId);
      if (!to || trip) return false;
      if (!game.spend(FARE, `T fare to ${to.name}`)) {
        hud.feed({ text: 'Not enough for the fare', sub: 'A ride costs $2.40', icon: 'tstation', color: '#e8473f' });
        game.audio?.play?.('deny');
        return false;
      }
      const shared = (from?.line || []).find((l) => to.line.includes(l)) || to.line[0];
      trip = { from: fromId, to: toId, phase: 'out', t: 0 };
      game.audio?.play?.('turnstile');
      hud.fadeTo(1, 0.6, `${shared[0].toUpperCase() + shared.slice(1)} Line → ${to.name}`, () => {
        trip.phase = 'ride';
        trip.t = 0;
        game.audio?.play?.('train', { volume: 0.9 });
        const s = to.pos;
        // come up beside the headhouse, facing the street
        game.teleport(s.x + 2.5, s.z + 2.5, headingTo(s.x, s.z, s.x + 6, s.z + 6));
      });
      return true;
    },
    update(dt) {
      if (trip) {
        trip.t += dt;
        if (trip.phase === 'ride' && trip.t > 1.8) {
          trip.phase = 'in';
          hud.fadeTo(0, 0.8, '', () => {
            const id = trip.to;
            trip = null;
            const st = game.store.data.stats;
            st.rides = (st.rides || 0) + 1;
            if (st.rides >= 5) game.achievements.unlock('straphanger');
            ctx.events.emit('transit:arrive', { id, station: byId.get(id) });
            game.director.signal('transit:arrive', { id });
            game.autosave('transit');
          });
        }
        game.requestPrompt(null, 'transit');
        return;
      }
      checkT -= dt;
      if (checkT <= 0) {
        checkT = 0.15;
        near = null;
        if (!game.inVehicle() && !game.ride.active) {
          const p = game.pos();
          for (const s of stations) {
            const d = Math.hypot(s.pos.x - p.x, s.pos.z - p.z);
            if (d < 25) transit.unlock(s.id, true);
            if (d < 5) near = s;
          }
        }
      }
      game.requestPrompt(near ? ['F', `Ride the T from ${near.name}`] : null, 'transit');
      if (near && game.promptOwner === 'transit' && ctx.input?.pressed?.('interact') && !hud.menuOpen) transit.open(near.id);
    },
  };
  return transit;
}
