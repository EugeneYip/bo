// Story missions + repeatable side jobs. All characters, dialogue and shop names are original.
//
// Cast
//   Dot Fitzgerald — retired duck-boat captain from Dorchester, lived downstairs from your family in
//                    the triple-decker. Warm, blunt, very funny. Calls you "kid" and "hon".
//   Kevin          — Dot's nephew, a street-racing show-off with a souped-up hatchback.
//   Sal            — North End baker, gruff, generous.
//   Frankie        — Kenmore cabbie with a bad back.  Phil — a ballpark fan who left early.
import { P, ROADS } from '../world/mapdata.js';
import { sidewalkPoint, lanePoint, alongPolyline, polylineLength, poiById, landmarkById } from './geo.js';
import { RNG } from '../core/rng.js';

export const SPEAKERS = {
  Dot: '#ffb547',
  'Dot (on the phone)': '#ffb547',
  Kevin: '#5fd4ff',
  Sal: '#8ee07a',
  Frankie: '#ffd84a',
  Phil: '#c7a4ff',
  'Mrs. Albano': '#ff9fc4',
  Fare: '#c7a4ff',
  Dispatcher: '#9fe0ff',
};

const AMBER = '#ffb547';
const xz = (x, n) => P(x, n); // authoring helper: (x, metres north)

// Key places --------------------------------------------------------------------------------------
export const PLACES = {
  // Dot waits on the path by the Frog Pond (the Common's skating pond), facing Park Street
  meetDot: { ...xz(86, -4), heading: -Math.PI / 2 },
  dotCar: { ...xz(241, 12), heading: 0 },
  newbury: xz(-600, -40),
  arlington: xz(-405, -122),
  stateHouse: xz(60, 158),
  oldStateHouse: xz(372, 230),
  faneuil: xz(555, 300),
  oldNorth: xz(712, 605),
  salsCounter: () => {
    const s = poiById('sals_pasticceria');
    return { x: s.pos.x, z: s.pos.z };
  },
  salsScooter: () => lanePoint('Hanover Street', 0.47, 1),
  mountVernon: xz(-24, 228.3),
  kevin: xz(-215, 345),
  taxiStand: () => {
    const s = poiById('taxi_kenmore');
    return { x: s.pos.x, z: s.pos.z };
  },
  taxiCab: () => lanePoint('Brookline Avenue', 0.12, 1),
  fenwayPickup: () => lanePoint('Lansdowne Street', 0.35, 1),
  gardenDrop: xz(-394, -3),
  duckDock: () => {
    const s = poiById('duck_dock');
    return { x: s.pos.x, z: s.pos.z };
  },
};

// Storrow Drive race course: from below the Longfellow Bridge west to Mass Ave.
// follows the Storrow Drive centerline in the map data (east end by the Longfellow, west to Mass Ave)
const STORROW = [xz(-198, 420), xz(-215, 362), xz(-238, 310), xz(-275, 255), xz(-340, 222), xz(-430, 213), xz(-1150, 213)];
export function storrowCheckpoints() {
  const pts = [];
  const n = 9;
  for (let i = 1; i <= n; i++) pts.push(alongPolyline(STORROW, i / n, 6.0));
  return pts;
}
export const storrowStart = () => alongPolyline(STORROW, 18 / polylineLength(STORROW), 2.8);
const MEDALS = { gold: 46, silver: 56, bronze: 68 };

// Duck tour route: Science Park dock -> splash into the Charles -> under the Longfellow -> Esplanade.
export const DUCK_PATH = [
  xz(-80, 532), xz(-84, 548), xz(-100, 566), xz(-128, 584), xz(-230, 600), xz(-380, 590), xz(-560, 520),
  xz(-700, 400), xz(-790, 310), xz(-800, 266), xz(-800, 246), xz(-806, 236),
];

const say = (who, text, secs) => [who, text, secs];

// =================================================================================================
export const MISSIONS = [
  {
    id: 'welcome_home',
    title: 'Welcome Home',
    tag: 'Story',
    color: AMBER,
    giver: 'Dot',
    summary: 'Ten years away. Dot is waiting for you by the Frog Pond on the Common.',
    reward: 50,
    autoStart: true,
    next: 'coffee_run',
    nextDelay: 1.2,
    cast: [{ id: 'dot', name: 'Dot', at: PLACES.meetDot, act: 'phone' }],
    steps: [
      {
        type: 'goto', at: PLACES.meetDot, radius: 3.5, icon: 'person', label: 'Dot',
        objective: 'Meet Dot by the Frog Pond on the Common',
        // a phone call: Dot isn't in sight yet, so nothing here pretends she can see you
        say: [
          say('Dot (on the phone)', "Hon? It's Dot. You out of Park Street yet? Ten years — I can't believe it.", 6),
          say('Dot (on the phone)', "I'm down by the Frog Pond on the Common. Stick to the paths — the grass belongs to the dogs and the pigeons.", 6),
        ],
        hint: ['Getting around', 'Walk with [W][A][S][D] and look with the mouse. Hold [Shift] to run, [Space] to jump.', 12],
      },
      {
        type: 'talk', npc: { at: PLACES.meetDot, cast: 'dot', name: 'Dot' },
        lines: [
          say('Dot', "C'mere, gimme a hug. You're wicked skinny — they don't feed you out there?", 5),
          say('Dot', 'Welcome home, hon. The city changed a lot. The potholes, though? They remember you.', 5),
          say('Dot', 'First things first. Nobody in this town does anything before coffee. Not me, not the mayor, not the pigeons.', 6),
        ],
      },
    ],
  },
  {
    id: 'coffee_run',
    title: 'Wicked Good Coffee',
    tag: 'Story',
    color: AMBER,
    giver: 'Dot',
    summary: 'Dot runs on caffeine. Fetch two from the corner shop.',
    requires: ['welcome_home'],
    autoStart: true,
    reward: 40,
    next: 'back_bay',
    nextDelay: 1.2,
    cast: [{ id: 'dot', name: 'Dot', at: PLACES.meetDot, act: 'none' }],
    steps: [
      {
        type: 'shop', shop: 'tremont_coffee', category: 'coffee',
        objective: 'Grab two coffees at Tremont Corner Coffee',
        sub: 'Corner of Tremont and Summer Street',
        say: [say('Dot', "Corner of Tremont and Summer. Get me a regular — that's cream and two sugars, don't let 'em tell you different.", 6)],
        hint: ['Shops', 'Walk up to a shop and press [F] to order. Coffee gives you a burst of energy for a couple of minutes.', 11],
      },
      {
        type: 'goto', at: PLACES.meetDot, radius: 5, icon: 'person', label: 'Dot',
        objective: 'Bring the coffee back to Dot by the Frog Pond',
      },
      {
        type: 'talk', npc: { at: PLACES.meetDot, cast: 'dot', name: 'Dot', act: 'coffee' },
        lines: [
          say('Dot', "Ahh. That's the stuff. You remembered — I could cry.", 4),
          say('Dot', "I'm parked right out front on Tremont. You're driving. My eyes are fine, it's my patience that's shot.", 6),
        ],
      },
    ],
  },
  {
    id: 'back_bay',
    title: 'Back Bay Bound',
    tag: 'Story',
    color: AMBER,
    giver: 'Dot',
    summary: "Drive Dot's car across town to Newbury Street.",
    requires: ['coffee_run'],
    autoStart: true,
    reward: 75,
    next: 'freedom_trail',
    nextDelay: 1.5,
    steps: [
      {
        type: 'vehicle', spawn: { ...PLACES.dotCar, model: 'sedan' }, label: "Dot's car", prompt: "Get in Dot's car", allowCurrent: true,
        objective: "Get in Dot's car on Tremont Street",
        hint: ['Driving', 'Press [F] by a car to get in. [W] gas, [S] brake and reverse, [A][D] steer, [Space] handbrake, [H] horn.', 12],
      },
      {
        type: 'goto', at: PLACES.newbury, radius: 11, inVehicle: true, icon: 'pin', label: 'Newbury St', checkpoint: true,
        objective: 'Drive to Newbury Street in Back Bay',
        exitSub: 'Get back in the car — Dot is not walking to Back Bay.',
        say: [
          say('Dot', 'Head west along Boylston, then up to Newbury. And use your blinker. Kidding — nobody here does.', 6),
          say('Dot', "Fun fact: Back Bay used to be a mud flat. They filled it in with gravel by the trainload. Now it's six-dollar lattes.", 7),
        ],
      },
      {
        type: 'talk',
        lines: [
          say('Dot', 'Pull over anywhere. This is Newbury — brownstones, boutiques and little dogs in sweaters.', 5),
          say('Dot', "But you're not really back till you've walked the Freedom Trail. We'll take the T. Parking by the State House costs more than my first apartment.", 7),
        ],
      },
    ],
  },
  {
    id: 'freedom_trail',
    title: 'The Freedom Trail',
    tag: 'Story',
    color: '#e8473f',
    giver: 'Dot',
    summary: 'Take the T, then follow the red brick line through three centuries.',
    requires: ['back_bay'],
    autoStart: true,
    reward: 200,
    achievement: 'patriot',
    completeText: 'Freedom Trail walked end to end',
    next: 'cannoli_run',
    steps: [
      {
        type: 'goto', at: PLACES.arlington, radius: 4, onFoot: true, icon: 'tstation', color: '#3d8bff', label: 'Arlington',
        objective: 'Walk to Arlington station',
        sub: 'Leave the car — press [F] to get out',
        say: [say('Dot', "Arlington station's on the corner by the Public Garden. Leave the car. It'll be fine. Probably.", 5)],
      },
      {
        type: 'transit', from: 'arlington', to: 'park_street',
        objective: 'Ride the Green Line to Park Street',
        hint: ['Riding the T', 'At any T station press [F] to ride to another station you have visited. A fare is $2.40.', 11],
      },
      {
        type: 'goto', at: PLACES.stateHouse, radius: 6, icon: 'landmark', color: '#e8473f', label: 'State House', checkpoint: true,
        objective: 'Visit the Massachusetts State House',
        say: [
          say('Dot', "See the red brick line in the sidewalk? That's the Freedom Trail. Two and a half miles of history, and tourists going the wrong way.", 7),
          say('Dot', "First stop: the State House. Big gold dome. Can't miss it — unless you're staring at your phone.", 6),
        ],
      },
      {
        type: 'talk',
        lines: [
          say('Dot', 'That dome is real gold leaf. They painted it gray during the war so bombers couldn\'t find it. Best disguise in Boston history.', 7),
          say('Dot', "Before the gold, Paul Revere's company sheathed it in copper. The man had a side hustle for every occasion.", 6),
        ],
      },
      { type: 'goto', at: PLACES.oldStateHouse, radius: 6, icon: 'landmark', color: '#e8473f', label: 'Old State House', objective: 'Follow the trail to the Old State House' },
      {
        type: 'talk',
        lines: [
          say('Dot', 'In 1776 they read the Declaration of Independence off that balcony. Then they burned the lion and the unicorn off the roof. Very Boston.', 7),
          say('Dot', 'Right out front is where the Boston Massacre happened. So, y\'know. Watch your step.', 5),
        ],
      },
      { type: 'goto', at: PLACES.faneuil, radius: 7, icon: 'landmark', color: '#e8473f', label: 'Faneuil Hall', objective: 'Continue to Faneuil Hall' },
      {
        type: 'talk',
        lines: [
          say('Dot', 'Faneuil Hall. The Cradle of Liberty. Look up — that grasshopper weathervane has been up there since before the Revolution.', 7),
          say('Dot', "Get a chowder at the market sometime. Oyster crackers on top, not on the side. I don't make the rules.", 6),
        ],
      },
      { type: 'goto', at: PLACES.oldNorth, radius: 7, icon: 'landmark', color: '#e8473f', label: 'Old North Church', objective: 'Finish at the Old North Church in the North End' },
      {
        type: 'talk',
        lines: [
          say('Dot', 'One if by land, two if by sea. Two lanterns hung in that steeple in 1775, and the rest is your history homework.', 7),
          say('Dot', 'You walked the whole trail, hon. Your grandfather would have cried. Then complained about the parking.', 6),
          say('Dot', "Oh — swing by Sal's bakery on Hanover Street. He's got a job for you, and he pays in cash and pastry.", 6),
        ],
      },
    ],
  },
  {
    id: 'cannoli_run',
    title: 'Handle With Care',
    tag: 'Story',
    color: '#8ee07a',
    giver: 'Sal',
    summary: "Rush two dozen cannoli to Beacon Hill. Don't crush them.",
    requires: ['freedom_trail'],
    start: () => ({ ...PLACES.salsCounter(), icon: 'box', label: "Sal's" }),
    reward: (game, run) => 120 + Math.round(80 * Math.max(0, 1 - run.damage)),
    next: 'storrow_sprint',
    onComplete(game, run) {
      if (run.damage < 0.25) game.achievements.unlock('handle_with_care');
      game.store.data.stats.deliveries++;
      run.results.bannerSmall = `Cannoli condition ${Math.round(100 * Math.max(0, 1 - run.damage))}%`;
    },
    steps: [
      {
        type: 'talk',
        lines: [
          say('Sal', "You're Dot's kid? Good. Two dozen cannoli for a christening on Beacon Hill, and my driver's got the flu.", 6),
          say('Sal', "Mount Vernon Street. Two and a half minutes or the ricotta goes warm. And don't hit nothin'.", 6),
        ],
      },
      {
        type: 'vehicle', spawn: () => ({ ...PLACES.salsScooter(), model: 'van' }), label: "Sal's van", prompt: 'Drive the delivery van', checkpoint: true,
        retryAt: () => ({ ...PLACES.salsCounter(), heading: 0.74 }),
        objective: "Get in Sal's delivery van",
      },
      {
        type: 'goto', at: PLACES.mountVernon, radius: 8, inVehicle: true, icon: 'box', color: '#8ee07a', label: 'Delivery', timeLimit: 150, damage: true,
        failText: 'The ricotta went warm', crushText: 'The cannoli are crushed', meterLabel: 'CANNOLI CONDITION', exitSub: 'Get back in the van!',
        objective: 'Deliver the cannoli to Mount Vernon Street, Beacon Hill',
        sub: 'Every bump costs you tip money',
      },
      {
        type: 'talk',
        lines: [
          say('Mrs. Albano', "Oh, they're perfect! You tell Sal he's forgiven for the wedding cake.", 5),
          say('Dot', 'Sal called. Says you drive like a lunatic but the cannoli were pristine. From Sal, that\'s a love letter.', 6),
        ],
      },
    ],
  },
  {
    id: 'storrow_sprint',
    title: 'Storrow Sprint',
    tag: 'Story',
    color: '#5fd4ff',
    giver: 'Kevin',
    summary: "Race Kevin's time along Storrow Drive. Low bridges, no trucks, no mercy.",
    requires: ['cannoli_run'],
    start: () => ({ ...PLACES.kevin, icon: 'checkered', label: 'Kevin' }),
    reward: (game, run) => ({ gold: 300, silver: 200, bronze: 120 })[run.results.medal] || 80,
    next: 'taxi_fare',
    onComplete(game, run) {
      const t = run.results.time;
      const rec = (game.store.data.story.records.storrow ||= {});
      if (!rec.best || t < rec.best) rec.best = Math.round(t * 100) / 100;
      if (run.results.medal === 'gold') game.achievements.unlock('storrowed_it');
      run.results.bannerSmall = `${run.results.medal ? run.results.medal.toUpperCase() + ' · ' : ''}${t.toFixed(2)} s`;
    },
    steps: [
      {
        type: 'talk',
        lines: [
          say('Kevin', "So you're the long-lost almost-cousin Auntie Dot won't shut up about.", 5),
          say('Kevin', "Storrow Drive, here to Mass Ave. Beat my time and you can borrow the hatchback whenever. Lose, and you're washing it.", 7),
        ],
      },
      {
        type: 'vehicle', spawn: () => ({ ...storrowStart(), model: 'sports' }), label: "Kevin's hatchback", prompt: 'Get in the hatchback', checkpoint: true,
        retryAt: () => ({ ...PLACES.kevin, heading: 2.5 }),
        objective: "Get in Kevin's hatchback on Storrow Drive",
      },
      { type: 'custom', objective: 'Get ready…', enter: (game, run) => game.countdown(run), update: (game, run) => run.data.goTime === true },
      {
        type: 'checkpoints', points: storrowCheckpoints, radius: 13, gateHalfWidth: 5.8, inVehicle: true, raceClock: true, failAfter: 95,
        raceGoal: `GOLD ${MEDALS.gold}s · SILVER ${MEDALS.silver}s · BRONZE ${MEDALS.bronze}s`,
        objective: 'Race west along Storrow Drive to Mass Ave', failText: 'Kevin was already at the finish',
        say: [say('Kevin', 'And remember — trucks that try Storrow get their roofs peeled off. Keep it low. Go!', 5)],
        onComplete(game, run) {
          const t = run.results.time;
          run.results.medal = t <= MEDALS.gold ? 'gold' : t <= MEDALS.silver ? 'silver' : t <= MEDALS.bronze ? 'bronze' : null;
        },
      },
      {
        type: 'talk',
        lines: (game, run) =>
          run.results.medal === 'gold'
            ? [say('Kevin', "No way. NO way. Fine — you're officially wicked fast. Don't tell Auntie Dot I said that.", 6)]
            : run.results.medal
              ? [say('Kevin', `Not bad, not bad. ${run.results.time.toFixed(1)} seconds. I've seen faster, but mostly from me.`, 6)]
              : [say('Kevin', "You finished. That's… something. The sponge is in the trunk.", 5)],
      },
    ],
  },
  {
    id: 'taxi_fare',
    title: "Meter's Running",
    tag: 'Story',
    color: '#ffd84a',
    giver: 'Frankie',
    summary: "Frankie's back is out. Take one fare from the ballpark crowd.",
    requires: ['storrow_sprint'],
    start: () => ({ ...PLACES.taxiStand(), icon: 'taxi', label: 'Frankie' }),
    reward: (game, run) => 45 + (run.results.tip || 0),
    next: 'duck_tour',
    onComplete(game, run) {
      game.store.data.stats.fares++;
      game.achievements.unlock('meters_running');
      run.results.bannerSmall = `Fare $45 · Tip $${run.results.tip || 0}`;
    },
    steps: [
      {
        type: 'talk',
        lines: [
          say('Frankie', "Dot's kid? Keys are in it. One fare, nice and easy. Don't touch my radio presets.", 5),
          say('Frankie', 'Game just let out on Lansdowne. Somebody always needs a ride and nobody ever has exact change.', 6),
        ],
      },
      {
        type: 'vehicle', spawn: () => ({ ...PLACES.taxiCab(), model: 'taxi' }), label: "Frankie's cab", prompt: 'Get in the cab', checkpoint: true,
        retryAt: () => ({ ...PLACES.taxiStand(), heading: 2.6 }), objective: "Get in Frankie's cab",
      },
      {
        type: 'goto', at: PLACES.fenwayPickup, radius: 7, inVehicle: true, stop: true, dwell: 1.0, icon: 'person', color: '#ffd84a', label: 'Fare',
        objective: 'Pick up a fare outside the ballpark on Lansdowne Street', sub: 'Stop next to the marker',
      },
      {
        type: 'goto', at: PLACES.gardenDrop, radius: 8, inVehicle: true, stop: true, dwell: 0.6, icon: 'taxi', color: '#ffd84a', label: 'Drop-off',
        timeLimit: 120, damage: true, failText: 'Your fare got out and walked', crushText: 'Your fare was too shaken up to stay', meterLabel: 'RIDE COMFORT',
        objective: 'Drive the fare to the Public Garden on Arlington Street',
        say: [
          say('Phil', 'Public Garden, Arlington Street side. And step on it — my wife thinks I left in the seventh inning.', 6),
          say('Phil', 'Which I did. But she doesn\'t need the details.', 4),
        ],
        chatter: [
          [22, 'Phil', 'You see that last play? Me neither. I was in line for a hot dog for three innings.'],
          [48, 'Phil', 'Oh, nice, a rotary. Nothing says Boston like four lanes of people who all think they have the right of way.'],
        ],
        onComplete(game, run) {
          const left = run.timer ? run.timer.left / run.timer.total : 0;
          run.results.tip = Math.max(0, Math.round(40 * left - 25 * run.damage));
        },
      },
      { type: 'talk', lines: [say('Phil', "Keep the change, kid. Actually there is no change. Here's a tip instead.", 5)] },
    ],
  },
  {
    id: 'duck_tour',
    title: 'Making a Splash',
    tag: 'Story',
    color: AMBER,
    giver: 'Dot',
    summary: 'Ride shotgun on a duck boat with its most decorated captain.',
    requires: ['taxi_fare'],
    start: () => ({ ...PLACES.duckDock(), icon: 'duck', label: 'Dot' }),
    reward: 500,
    achievement: 'wicked_local',
    completeText: 'Welcome home. The city is yours.',
    onComplete(game) {
      game.achievements.unlock('quack');
    },
    steps: [
      {
        type: 'talk',
        lines: [
          say('Dot', 'Thirty-one years I drove these ducks. Today you ride up front and I show you the city the way it ought to be seen.', 7),
          say('Dot', 'Hands inside the vehicle. And when I say quack, you quack.', 4),
        ],
      },
      {
        type: 'ride', path: DUCK_PATH, speed: 9.5, objective: 'Enjoy the duck tour on the Charles', sub: 'Press [H] to quack',
        chatter: [
          [2, 'Dot', 'Hold on to your coffee — here comes the splash!'],
          [13, 'Dot', "That's the Charles. Cleanest it's been in a hundred years. I still wouldn't drink it."],
          [26, 'Dot', 'Coming up on the Longfellow Bridge. See the towers? Everybody calls them the salt and pepper shakers.'],
          [41, 'Dot', "Over there's Cambridge. Smart people, expensive rent, and they still can't merge."],
          [56, 'Dot', 'And that\'s the Esplanade. Fourth of July, the whole city sits on that grass and pretends the fireworks are just for them.'],
          [71, 'Dot', 'Quack at the rowers! They love it. They hate it. Around here that\'s the same thing.'],
          [84, 'Dot', 'Look at that skyline in the gold light. Told you you\'d miss it.'],
        ],
      },
      {
        type: 'talk',
        lines: [
          say('Dot', 'So. The city\'s yours again, kid. The coffee, the T, the trail, the traffic — all of it.', 6),
          say('Dot', 'Go see it. Find the bronze medallions, get lost in the North End, call me on Sundays. Welcome home.', 7),
        ],
      },
    ],
  },

  // ---------------------------------------------------------------------------------------------
  // Repeatable side jobs (unlocked by the story)
  // ---------------------------------------------------------------------------------------------
  ...['taxi_kenmore', 'taxi_south_station', 'taxi_copley'].map((stand) => ({
    id: `job_${stand}`,
    title: 'Taxi Fare',
    tag: 'Side job',
    color: '#ffd84a',
    repeatable: true,
    requires: ['taxi_fare'],
    start: () => {
      const s = poiById(stand);
      return { x: s.pos.x, z: s.pos.z, icon: 'taxi', label: 'Taxi' };
    },
    generate: (game, seed) => taxiJob(stand, seed),
    reward: (game, run) => run.params.fare + (run.results.tip || 0),
    onComplete(game, run) {
      game.store.data.stats.fares++;
      run.results.bannerSmall = `Fare $${run.params.fare} · Tip $${run.results.tip || 0}`;
    },
    steps: [
      {
        type: 'vehicle', spawn: (game, run) => ({ ...run.params.cab, model: 'taxi' }), label: 'Cab', prompt: 'Get in the cab', allowCurrent: false,
        objective: 'Get in the cab',
      },
      {
        type: 'goto', at: (g, run) => run.params.pickup, radius: 7, inVehicle: true, stop: true, dwell: 1, icon: 'person', color: '#ffd84a', label: 'Fare',
        objective: (g, run) => `Pick up a fare at ${run.params.pickupName}`,
      },
      {
        type: 'goto', at: (g, run) => run.params.drop, radius: 8, inVehicle: true, stop: true, dwell: 0.6, icon: 'taxi', color: '#ffd84a', label: 'Drop-off',
        timeLimit: (g, run) => run.params.time, damage: true, failText: 'Your fare got out and walked',
        objective: (g, run) => `Drive the fare to ${run.params.dropName}`,
        say: (g, run) => [say('Fare', run.params.line, 5)],
        onComplete(game, run) {
          const left = run.timer ? run.timer.left / run.timer.total : 0;
          run.results.tip = Math.max(0, Math.round(run.params.fare * 0.6 * left - 20 * run.damage));
        },
      },
    ],
  })),
  {
    id: 'job_sals',
    title: "Sal's Deliveries",
    tag: 'Side job',
    color: '#8ee07a',
    repeatable: true,
    requires: ['cannoli_run'],
    start: () => {
      const c = PLACES.salsCounter();
      return { x: c.x - 4, z: c.z - 3, icon: 'box', label: 'Deliveries' };
    },
    generate: (game, seed) => deliveryJob(seed),
    reward: (game, run) => Math.round(run.params.pay * Math.max(0.3, 1 - run.damage)),
    onComplete(game) {
      game.store.data.stats.deliveries++;
    },
    steps: [
      { type: 'vehicle', spawn: () => ({ ...PLACES.salsScooter(), model: 'van' }), label: 'Van', prompt: 'Drive the van', objective: "Get in Sal's van", allowCurrent: true },
      {
        type: 'goto', at: (g, run) => run.params.drop, radius: 8, inVehicle: true, icon: 'box', color: '#8ee07a', label: 'Delivery', damage: true,
        timeLimit: (g, run) => run.params.time, failText: 'The pastry went stale',
        objective: (g, run) => `Deliver ${run.params.item} to ${run.params.dropName}`,
      },
    ],
  },
  {
    id: 'job_storrow',
    title: 'Storrow Time Trial',
    tag: 'Side job',
    color: '#5fd4ff',
    repeatable: true,
    requires: ['storrow_sprint'],
    start: () => ({ x: PLACES.kevin.x + 4, z: PLACES.kevin.z, icon: 'checkered', label: 'Time trial' }),
    reward: (game, run) => ({ gold: 150, silver: 90, bronze: 50 })[run.results.medal] || 20,
    onComplete(game, run) {
      const t = run.results.time;
      const rec = (game.store.data.story.records.storrow ||= {});
      const pb = !rec.best || t < rec.best;
      if (pb) rec.best = Math.round(t * 100) / 100;
      if (run.results.medal === 'gold') game.achievements.unlock('storrowed_it');
      run.results.bannerSmall = `${t.toFixed(2)} s${pb ? ' · NEW PERSONAL BEST' : ''}`;
    },
    steps: [
      { type: 'vehicle', spawn: () => ({ ...storrowStart(), model: 'sports' }), label: 'Hatchback', prompt: 'Get in', objective: "Get in Kevin's hatchback", allowCurrent: true, checkpoint: true },
      { type: 'custom', objective: 'Get ready…', enter: (game, run) => game.countdown(run), update: (game, run) => run.data.goTime === true },
      {
        type: 'checkpoints', points: storrowCheckpoints, radius: 13, gateHalfWidth: 5.8, inVehicle: true, raceClock: true, failAfter: 95,
        raceGoal: `GOLD ${MEDALS.gold}s`, objective: 'Beat your best time on Storrow Drive', failText: 'Too slow',
        onComplete(game, run) {
          const t = run.results.time;
          run.results.medal = t <= MEDALS.gold ? 'gold' : t <= MEDALS.silver ? 'silver' : t <= MEDALS.bronze ? 'bronze' : null;
        },
      },
    ],
  },
];

// ---- side-job generators (deterministic per run count) ------------------------------------------
const FARE_SPOTS = [
  { name: 'the Public Garden', at: xz(-394, -3) },
  { name: 'Copley Square', at: () => lanePoint('Boylston Street', 0.6, 1) },
  { name: 'Faneuil Hall', at: () => lanePoint('Congress Street', 0.75, 1) },
  { name: 'the Aquarium', at: () => lanePoint('Atlantic Avenue', 0.55, 1) },
  { name: 'Chinatown Gate', at: () => lanePoint('Essex Street', 0.55, 1) },
  { name: 'North Station', at: () => lanePoint('Causeway Street', 0.5, 1) },
  { name: 'Kenmore Square', at: () => lanePoint('Commonwealth Avenue', 0.05, 1) },
  { name: 'Charles Street, Beacon Hill', at: () => lanePoint('Charles Street', 0.55, 1) },
  { name: 'South Station', at: () => lanePoint('Atlantic Avenue', 0.1, 1) },
  { name: 'the Seaport', at: () => lanePoint('Seaport Boulevard', 0.4, 1) },
  { name: 'Mass General', at: () => lanePoint('Cambridge Street', 0.2, 1) },
];
const FARE_LINES = [
  'Take the scenic route. Kidding. Please don\'t.',
  "I'm late for a meeting I scheduled myself. Long story.",
  'Is it always this busy? Don\'t answer, I can see it is.',
  "First time in Boston! Is it true you can't pronounce the letter R?",
  'Just get me there before my phone dies. It\'s at two percent and so am I.',
];
const pick = (s) => (typeof s.at === 'function' ? s.at() : s.at);

function taxiJob(stand, seed) {
  const rng = new RNG(`taxi-${stand}-${seed}`);
  const standPoi = poiById(stand);
  const near = FARE_SPOTS.slice().sort((a, b) => dist(pick(a), standPoi.pos) - dist(pick(b), standPoi.pos));
  const p = near[rng.int(0, 2)];
  let d = rng.pick(FARE_SPOTS);
  while (d === p) d = rng.pick(FARE_SPOTS);
  const pickup = pick(p), drop = pick(d);
  const km = dist(pickup, drop) / 1000;
  const cab = nearestLane(standPoi.pos);
  return {
    cab, pickup, drop, pickupName: p.name, dropName: d.name, line: rng.pick(FARE_LINES),
    fare: Math.round(18 + km * 30), time: Math.round(30 + (dist(pickup, drop) * 1.35) / 12),
  };
}

const DELIVERY_SPOTS = [
  { name: 'Acorn Street', at: xz(-60, 226) },
  { name: 'City Hall Plaza', at: xz(390, 400) },
  { name: 'Union Wharf', at: () => lanePoint('Commercial Street', 0.8, 1) },
  { name: 'the Custom House', at: () => lanePoint('State Street', 0.85, 1) },
  { name: 'Downtown Crossing', at: () => lanePoint('Washington Street', 0.45, 1) },
  { name: 'Bowdoin Street', at: () => lanePoint('Bowdoin Street', 0.5, 1) },
  { name: 'the Greenway', at: () => lanePoint('Surface Road', 0.55, 1) },
];
const ITEMS = ['a box of sfogliatelle', 'a tray of tiramisu', 'two dozen amaretti', 'a birthday cake', 'a sack of fresh bread'];

function deliveryJob(seed) {
  const rng = new RNG(`sals-${seed}`);
  const d = rng.pick(DELIVERY_SPOTS);
  const drop = pick(d);
  const from = poiById('sals_pasticceria').pos;
  return { drop, dropName: d.name, item: rng.pick(ITEMS), pay: Math.round(50 + dist(from, drop) / 10), time: Math.round(35 + (dist(from, drop) * 1.4) / 9) };
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}
function nearestLane(p) {
  let best = null;
  for (const r of ROADS) {
    if (r.bridge || r.type === 'highway' || r.type === 'lane') continue;
    for (let i = 0; i <= 20; i++) {
      const q = lanePoint(r.name, i / 20, 1);
      const d = dist(q, p);
      if (!best || d < best.d) best = { d, q };
    }
  }
  return best.q;
}

export { landmarkById, sidewalkPoint };
