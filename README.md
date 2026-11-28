# Turkey Run: The Great Gobble Escape

![bounty](https://make.fun/badge/turkey-run-game-01.svg)
![rank](https://make.fun/badge/turkey-run-game-01/vjmunggahari-ui/turkey-run-game-01-ono10-r3/rank.svg)
![reward](https://make.fun/badge/turkey-run-game-01/vjmunggahari-ui/turkey-run-game-01-ono10-r3/reward.svg)

A turkey runs for its life, escaping Thanksgiving dinner while the farmer
closes in from behind. Outrun him across the farmyard, the barn, and the
kitchen — and slip through the forest gate at 1500m to freedom.

## How to play

Open `game/index.html` in a desktop browser. Keyboard + mouse only.

- **Space / Up / W** — jump
- **Down / S** — duck under low beams
- **Shift / X** — dash (phases through exactly one hazard, costs 1 gap, 3s cooldown)
- **H** — hide in a haystack (distance freezes, farmer still closes at half rate, max 1.2s, 4s cooldown)
- **R** — restart after being caught or escaping
- **M** — mute

## The chase

- **Farmer gap meter**: the farmer closes from behind. Gap 0 = caught.
  Clean dodges push him back (+2.0 per clean dodge, +1.5 per passed hazard).
  The meter reads SAFE, CLOSING IN, or RUN!
- **3 lives** (feathers). A hit costs a feather and a chunk of gap.
- **Corn** +6 score, +0.4 gap. **Near-miss** +12. **Hay dodge** +12.
- **Hazards**: fences, low beams (duck or jump), ovens (0.4s priming glow,
  then a flame jet), pots, falling knives (watch the landing markers),
  sweeping knife arcs. Hazards sometimes come in pairs — jump the first late
  so you land past the second, or dash through one of them.
- **3 stages**: farmyard (0–400m), barn (400–900m), kitchen (900–1500m),
  each with its own dusk palette and landmarks. Speed and hazard density rise
  within each stage and ease briefly at stage changes.
- **Escape** at the 1500m forest gate.

## Tech

Static files only — no network requests, no audio files. Flat-color pixel
art, integer pixels, pooled particles, sprite pose/state machines, parallax
farm background, trauma screen shake, 60ms hit-stop, squash-and-stretch,
WebAudio synth SFX. Deterministic fixtures: `?shot=title|chase|nearmiss|escaped`
and `?selftest=1` (8 checks). `main.ts` (Node 22) builds the dossier with
`vendor/makefun-game.ts` and writes `dossier.json` to `$MAKEFUN_OUTPUT_DIR`
(or `output/`).

## License

MIT — see [LICENSE](LICENSE).
