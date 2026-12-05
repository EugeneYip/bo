// Achievements: unlocked once, persisted in the save, announced in the reward feed.
export const ACHIEVEMENTS = [
  { id: 'wicked_welcome', name: 'Wicked Welcome', desc: 'Meet Dot on the Common.' },
  { id: 'caffeinated', name: 'Running on Coffee', desc: 'Buy your first coffee.' },
  { id: 'regular', name: 'A Regular', desc: 'Make 10 purchases around town.' },
  { id: 'lobster_roll', name: 'Splurge', desc: 'Order a lobster roll.' },
  { id: 'patriot', name: 'Patriot', desc: 'Walk the Freedom Trail end to end.' },
  { id: 'handle_with_care', name: 'Handle With Care', desc: 'Deliver the cannoli in better than 75% condition.' },
  { id: 'storrowed_it', name: 'Storrowed It', desc: 'Win gold on Storrow Drive.' },
  { id: 'meters_running', name: "Meter's Running", desc: 'Complete your first taxi fare.' },
  { id: 'quack', name: 'Quack Attack', desc: 'Ride a duck boat into the Charles.' },
  { id: 'wicked_local', name: 'Wicked Local', desc: 'Finish the story.' },
  { id: 'tourist', name: 'Tourist', desc: 'Discover 10 landmarks.' },
  { id: 'know_it_all', name: 'Know-It-All', desc: 'Discover every landmark.' },
  { id: 'neighborhoods', name: 'Neighborhood Watch', desc: 'Visit every neighborhood.' },
  { id: 'bronze_age', name: 'Bronze Age', desc: 'Find a hidden medallion.' },
  { id: 'trail_blazer', name: 'Trail Blazer', desc: 'Find 10 medallions.' },
  { id: 'hidden_history', name: 'Hidden History', desc: 'Find 25 medallions.' },
  { id: 'medallion_master', name: 'Medallion Master', desc: 'Find all 50 medallions.' },
  { id: 'straphanger', name: 'Straphanger', desc: 'Ride the T five times.' },
  { id: 'bells', name: 'Hear the Bells', desc: 'Stand near the Old North Church as the bells ring the hour.' },
  { id: 'big_spender', name: 'Wicked Rich', desc: 'Have $5,000 in your pocket.' },
];

export function createAchievements(game) {
  const byId = new Map(ACHIEVEMENTS.map((a) => [a.id, a]));
  return {
    list: ACHIEVEMENTS,
    has: (id) => game.store.data.achievements.includes(id),
    unlock(id) {
      const a = byId.get(id);
      if (!a || game.store.data.achievements.includes(id)) return false;
      game.store.data.achievements.push(id);
      game.audio?.play?.('achievement');
      game.hud.feed({ text: `Achievement · ${a.name}`, sub: a.desc, icon: 'trophy', color: '#f2c14e', seconds: 6 });
      game.ctx.events.emit('achievement:unlocked', a);
      game.autosave('achievement');
      return true;
    },
    progress() {
      return { unlocked: game.store.data.achievements.length, total: ACHIEVEMENTS.length };
    },
  };
}
