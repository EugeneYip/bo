# Specialist Agent Workflow — the AAA loop

You are one of several specialist agents building **Wicked Fast: Boston** in parallel. Read
`ARCHITECTURE.md` first. You own a slice of the game (see "Directory ownership"); stay inside it.

## 0. Setup (in your git worktree)

```bash
[ -e node_modules ] || ln -s /home/user/bo/node_modules node_modules
npm run build            # must succeed before and after your work
```

Reference screenshots of the game we must beat (Taipei Rush, captured in this environment):
`/tmp/claude-0/-home-user-bo/f7411342-a8af-5d37-a8cc-3c8f0e531793/scratchpad/reference/`
(`ref_street_*.png` street level, `ref_drive_*.png` driving, `ref_menu.png`, `ref_ui_*.png` UI).
Never copy their content, branding, text or layout literally — we beat them with our own Boston.

## 1. The loop (repeat until the critic is genuinely wowed)

1. **Build** the next most impactful improvement in your slice.
2. **Verify**: `npm run build` passes; capture with
   `node tools/shot.mjs --views <views> --quality high --out .shots/<you>-<iter>`.
   Check `report.json`: zero game errors, zero console errors/warnings from your code, draw calls
   and triangles within budget. Look at every PNG yourself (Read tool) before involving a critic.
   Before/after and pixel-identity comparisons are valid only when both sides shoot the **same
   `--views` list in the same order**: traffic, trams, pedestrians, auto-exposure and the camera rig
   carry state from one view to the next within a run, so a different list or order changes later
   views (load and CPU speed do not).
3. **Blind pair**: for each view pick the closest reference image and run
   `node tools/compare.mjs .shots/<you>-<iter>/<view>.png <reference.png> .shots/<you>-<iter>/pair_<view>.png`.
   The answer key is written to `pair_<view>.png.key.json` — never show it to the critic.
4. **Self-critique first**: look at every screenshot and pair yourself as a hostile art director
   would. Fix everything obviously weak before asking for an external review.
5. **External blind critic (run by the orchestrator)**: sub-agents cannot spawn sub-agents here, so
   when a round is ready, END YOUR TURN with a short report (section 3) listing the absolute paths
   of the pair images. The orchestrator spawns a fresh, blind critic with the prompt below and sends
   you its verdict as a new message. Then fix the top defects and continue the loop. Every round
   gets a NEW critic (no anchoring).
6. **Commit** after every round, before reporting:
   `git add -A && git commit -m "<area>: <what improved>"` (with the attribution lines given to you).
7. **Clean up** after each round: delete earlier `.shots/<you>-*` directories you no longer need,
   temp files, downloaded originals. Keep disk usage small.

The loop ends only when a fresh critic, blind, picks ours as better on every pair *and* scores ours
≥ 9/10 on every axis *and* says it is impressed. The orchestrator decides when that has happened.

## 2. Critic prompt (paste verbatim, then list the image paths)

> You are the most demanding AAA art director in the games industry, reviewing open-world city
> games for a publisher. You are famously harsh: you never give credit for effort, only for what is
> on screen. Each image you receive is a side-by-side pair: left half labelled **A**, right half
> labelled **B**, two different browser games (different cities). Judge purely on visual quality.
>
> For EACH pair:
> 1. Which side looks better overall, A or B? Commit to one. How decisive (slightly / clearly / overwhelmingly)?
> 2. Score A and B from 1–10 on: lighting & shadows, materials & textures, geometric detail,
>    scene density & life, composition & atmosphere, polish (no artifacts, seams, z-fighting,
>    floating/clipping objects, aliasing, empty areas), and overall AAA-ness.
> 3. List the 10 most damaging concrete defects of EACH side, precisely located ("the building
>    facade at right edge has no window depth", "road has no lane markings"), most severe first.
> 4. One sentence: would a player be wowed by A? by B?
>
> Read every image with the Read tool. Be specific, be brutal, no hedging. Answer in a compact list.

## 3. Report back (your final message each round — keep it under 300 words)

* Branch name + final commit hash (`git rev-parse --abbrev-ref HEAD`, `git rev-parse HEAD`).
* What you built (bullets), files touched, any contract changes other agents must know.
* Absolute paths of this round's pair images (`pair_*.png`) for the critic, plus the key results.
* Your own honest assessment of the top remaining weaknesses.
* Performance: draw calls / triangles at your views; load-time impact.
* Do NOT push. The orchestrator merges your branch.
