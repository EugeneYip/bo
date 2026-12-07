#!/usr/bin/env node
// Visible pop-in gate for traffic and parked cars: drives the drive_test city routes with traffic and
// parked cars on and counts cars that appear or disappear while drawn, on screen and unoccluded.
// Same options as tools/drive_test.mjs (--only, --quality, --speed, --bridges, --out), plus
// --max-pops <n> (default 0). Exit code 1 when a route has more visible pops than that.
//
//   node tools/popin_probe.mjs [--only <regex>] [--quality high] [--max-pops 0]
//
// See the --popin notes at the top of tools/drive_test.mjs for what counts as a pop.
if (!process.argv.includes('--popin')) process.argv.push('--popin');
await import('./drive_test.mjs');
