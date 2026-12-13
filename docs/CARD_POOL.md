# Marvel card pool

## Scope and pinned inputs

This report covers Manabrew `v3.102.1` (`eae43ad3586eb9a965ed32b04fcca36d5e109b3f`) and its recorded Forge submodule (`9e2a4032f7bbdaf2d5fa50b4d323534d1da45bec`). Do not combine these scripts with another Forge checkout.

MTGJSON `5.3.0+20261212` was used only for name and printing reconciliation. Temporary `SPM.json`, `MSH.json`, `MSC.json`, and `MAR.json` files must stay outside Git. Scryfall is a runtime metadata/image source, not a rules engine.

## Static inventory

The checker reads Forge's `[cards]` sheets and the `Name:` field inside candidate scripts. Matching a script does not prove that its rules, targets, AI choices, or triggered abilities work.

| Set | Forge base entries | Unique base names | Names with candidate scripts | MTGJSON printings | Token entries |
| --- | ---: | ---: | ---: | ---: | ---: |
| SPM | 193 | 193 | 193 | 301 | 6 |
| MSH | 296 | 281 | 281 | 472 | 27 |
| MSC | 866 | 616 | 616 | 866 | 27 |
| MAR | 100 | 94 | 94 | 100 | 0 |

No base-sheet name is currently in the suspected-missing-script list. Duplicate names include alternate printings within the base sheet. Additional art/frame sheets are not counted as new rules.

MTGJSON reports five combined `front // back` names in each of SPM and MSH that are not literal names in Forge's base sheet. Forge represents those faces separately. Examples are `Peter Parker // Amazing Spider-Man` and `Bruce Banner // The Incredible Hulk`; these are representation differences, not missing cards.

## Review queues, not pass counts

| Set | Special-handling candidates | AI-review candidates | Textual Java-review candidates |
| --- | ---: | ---: | ---: |
| SPM | 23 | 18 | 0 |
| MSH | 44 | 24 | 0 |
| MSC | 66 | 55 | 0 |
| MAR | 10 | 9 | 0 |

The special-handling expression matches modal/double-faced cards, transformations, meld, adventures, prototypes, and token creation. The AI expression finds decision-heavy scripts for focused testing. The Java column only finds explicit text such as `TODO` or `NotImplemented`; zero does not establish complete Java rule coverage.

MAR is `Marvel Universe` in this Forge revision. Its entries include reprints and flavor-name variants. `The Soul Stone` is in SPM and `The Mind Stone` is in MSH; the older non-Marvel `Mind Stone` is a different card.

## Focused runtime verification

Two player-controlled Legacy games were run in the official `v3.102.1` web image with Forge Web Image in the browser. Both games ended through the normal Concede flow and showed the player as eliminated. These are focused examples, not a full-set pass and not natural-win coverage.

| Set | Card | Actually verified | Still unverified |
| --- | --- | --- | --- |
| SPM | Peter Parker | Cast and resolved; created a Spider token. A later Peter was declared as an attacker and blocked by AI. | Transform, back-face rules, and web-slinging. |
| SPM | The Soul Stone | Cast and resolved onto the battlefield. | Reliable evidence of its mana ability, Harness, and the upkeep return. |
| MSH | Bruce Banner | Cast and resolved; AI targeted it with Fatal Push and it moved from battlefield to graveyard. | Draw ability, transform, and Enrage/extra combat. |
| MSH | The Mind Stone | Cast and resolved; tapped for `{W}` as part of Captain Marvel's payment. | Harness and the end-step exile/return. |
| MSH | Captain Marvel, Earth's Protector | Paid `{3}{W}{W}`, cast, and resolved as a 5/4. It later moved from battlefield to exile. | Attack, Power-up, and its reduced-cost condition. |

The first game also verified land play, spell payment, target selection with Swords to Plowshares, turn progression, player attack declaration, AI blocking, and a completed loss after concession. Captain Marvel did not produce attack evidence in the second game; do not count the attempted combat as an attack test.

The Tron opponent displayed `AI can't play these cards well` for Candelabra of Tawnos. The game continued after the warning. This is an AI-behavior warning, not a missing-script result or proof of correct Candelabra decisions.

The self-hosted Forge node connected to the local Relay and created its `hosted` room, but neither manual game used that node. Hosted-node gameplay remains unverified. Full source rebuilding of Forge Web Image was not performed on the arm64 Mac; the runtime used the pinned official image.

## Reproduce the static report

From the repository root:

```bash
python3 scripts/check-card-pool.py
python3 scripts/check-card-pool.py --mtgjson-dir /path/to/temporary/mtgjson
```

The command writes JSON to stdout. Store reports and MTGJSON input outside the repository. Do not commit MTGJSON bulk data, card images, or Scryfall image mirrors.
