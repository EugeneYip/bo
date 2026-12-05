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
3. **Blind pair**: for each view pick the closest reference image and run
   `node tools/compare.mjs .shots/<you>-<iter>/<view>.png <reference.png> .shots/<you>-<iter>/pair_<view>.png`.
   The answer key is written to `pair_<view>.png.key.json` — never show it to the critic.
4. **Critic**: spawn a *fresh* sub-agent (Agent tool, `subagent_type: "general-purpose"`) with the
   critic prompt below and ONLY the pair image paths (and, separately, close-up images of your work
   if useful). Do not tell it which side is ours, what you changed, or what you hope to hear.
5. **Read the verdict** against the key. If the critic did not pick ours as clearly better on every
   pair, or any score is below 9/10, or it lists defects you can fix: fix the top defects and go to 1.
   Spawn a NEW critic each round (never reuse one; it must not anchor on earlier rounds).
6. **Commit** after every successful round:
   `git add -A && git commit -m "<area>: <what improved>"` (with the attribution lines given to you).
7. **Clean up** after each round: delete earlier `.shots/<you>-*` directories you no longer need,
   temp files, downloaded originals. Keep disk usage small.

Stop only when a fresh critic, blind, picks ours as better on every pair *and* scores ours ≥ 9/10
on every axis *and* says it is impressed — or when you have exhausted your budget, in which case
report precisely what is still weak.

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

## 3. Report back (your final message)

* Branch name + final commit hash (`git rev-parse --abbrev-ref HEAD`, `git rev-parse HEAD`).
* What you built (bullets), files touched, any contract changes other agents must know.
* Last critic verdict per pair (which side won, scores) and the top remaining defects.
* Performance: draw calls / triangles at your views; load-time impact.
* Do NOT push. The orchestrator merges your branch.
