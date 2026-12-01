# Avatar bending research

Status: **partial**, checked November 30, 2026. This is a starting catalog, not a claim that every form or appearance is indexed.

## Release scope

- [Paramount+ animated viewing guide](https://www.paramountplus.com/sneak-peak/avatar-the-last-airbender-animated-viewing-order-guide) identifies the original *Avatar: The Last Airbender* and *The Legend of Korra*. The scope includes all three and four books, respectively.
- Netflix live action includes [season one](https://www.netflix.com/title/80237957) and the seven episodes of [season two](https://www.netflix.com/tudum/articles/avatar-the-last-airbender-season-2), released June 25, 2026. [Season three](https://www.netflix.com/tudum/articles/avatar-the-last-airbender-season-3) is announced for 2027.
- [Paramount+ confirms all 13 episodes of *Avatar: Seven Havens* Book One](https://www.paramountplus.com/sneak-peak/everything-you-need-to-know-about-avatar-seven-havens/) are streaming. Books Two through Four and the ordered series *Avatar Kuruk: Wave of Chaos* are not in this pass.
- Both [*The Last Airbender* (2010)](https://avatar.fandom.com/wiki/Film:The_Last_Airbender) and [*Avatar Aang: The Last Airbender* (2026)](https://avatar.fandom.com/wiki/Avatar_Aang:_The_Last_Airbender) are in the catalog as separate works, not as TV episodes. Paramount+ dates the latter's [streaming release](https://www.paramountplus.com/sneak-peak/the-legend-of-aang-the-last-airbender-everything-you-need-to-know/) to July 25, 2026.

## Evidence and terminology

1. Use the Avatar Wiki element entries ([water](https://avatar.fandom.com/wiki/Waterbending), [earth](https://avatar.fandom.com/wiki/Earthbending), [fire](https://avatar.fandom.com/wiki/Firebending), [air](https://avatar.fandom.com/wiki/Airbending)) and [specialized techniques](https://avatar.fandom.com/wiki/Specialized_bending_techniques) to find candidate names and examples. Names are marked as spoken, established in the reference literature, or editorial descriptions. A style or sub-skill and a distinct move are different fields.
2. Index a scene against its episode or film, with a character list and a URL. Prefer scene action in transcripts. Use fan [duel catalogs](https://avatar.fandom.com/wiki/Duels_(399_AG)) and episode or character summaries when they describe the action. `source-supported` means the written source supports the scene, not that its animation was reviewed. `unverified` means the citation is a lead, not sufficient evidence for the attribution. An episode can contain more than one scene. Do not count performers as separate scene rows by default.
3. Use [The Essence of Bending](https://avatar.fandom.com/wiki/Transcript:The_Essence_of_Bending_with_Bryan_Konietzko_and_Sifu_Kisu), [Kisu's 2012 interview](https://avatar.fandom.com/wiki/Transcript:Kisu_on_The_Legend_of_Korra,_April_9,_2012), and [Kisu's Polygon interview](https://www.polygon.com/animation-cartoons/21512840/avatar-the-last-airbender-aesthetic-fights-martial-arts-explained) to distinguish an element's broad inspiration from direct attribution to a form or character. Tai Chi, Hung Gar, Northern Shaolin, and Baguazhang are orientation, not labels for every scene. Verify Chu Gar, Xing Yi, and other variants at character or sequence level. Do not carry animated-series attribution into adaptations without separate evidence.
4. Separate appearance evidence from practice data. A synopsis does not establish hip angle, hand articulation, or timing. Null stance and empty mechanics/key poses mean no drill was measured or authored for that row. `authored` poses are slow, non-contact game prompts, not recovered choreography or a martial-arts assessment. No episode media was downloaded.

## Coverage

Each element cell shows distinct moves with a source-supported appearance and the number of source-supported appearance rows. An episode is indexed if it has at least one supported row, not necessarily if someone reviewed it end to end. A missing episode has no supported row, not necessarily no bending. Run `node scripts/bending-coverage.mjs --write` to refresh both tables. `node --test test/bending.test.mjs` rejects stale tables.

<!-- coverage:start -->
| Work | Water | Earth | Fire | Air | Energy |
| --- | ---: | ---: | ---: | ---: | ---: |
| Avatar: The Last Airbender (animated) | 14 / 16 | 14 / 17 | 11 / 19 | 6 / 12 | 1 / 1 |
| The Legend of Korra | 5 / 6 | 7 / 9 | 6 / 6 | 5 / 6 | 3 / 4 |
| Avatar: The Last Airbender (Netflix) | 5 / 7 | 5 / 6 | 2 / 7 | 3 / 6 | 0 / 0 |
| Avatar: Seven Havens | 4 / 4 | 9 / 14 | 4 / 6 | 3 / 6 | 2 / 4 |
| The Last Airbender (2010 film) | 4 / 4 | 2 / 3 | 3 / 3 | 2 / 2 | 0 / 0 |
| Avatar Aang: The Last Airbender (2026 film) | 5 / 5 | 5 / 5 | 1 / 1 | 3 / 3 | 1 / 1 |

| Work | Season | Indexed / released | Episodes without a supported row |
| --- | ---: | ---: | --- |
| Avatar: The Last Airbender (animated) | 1 | 11 / 20 | 10, 11, 13, 14, 15, 17, 18, 19, 20 |
| Avatar: The Last Airbender (animated) | 2 | 10 / 20 | 1, 3, 5, 7, 8, 10, 14, 15, 17, 18 |
| Avatar: The Last Airbender (animated) | 3 | 5 / 21 | 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 14, 15, 16, 17, 19, 20 |
| The Legend of Korra | 1 | 5 / 12 | 3, 4, 5, 7, 8, 10, 11 |
| The Legend of Korra | 2 | 2 / 14 | 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13 |
| The Legend of Korra | 3 | 3 / 13 | 1, 2, 3, 4, 5, 6, 7, 9, 10, 11 |
| The Legend of Korra | 4 | 1 / 13 | 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12 |
| Avatar: The Last Airbender (Netflix) | 1 | 6 / 8 | 5, 8 |
| Avatar: The Last Airbender (Netflix) | 2 | 7 / 7 | None |
| Avatar: Seven Havens | 1 | 13 / 13 | None |
<!-- coverage:end -->

## Tutorial data contract

`curriculum.json` lists move IDs per element, prerequisites first. Difficulty is an editorial ordering aid, not a claim about required skill in a real martial art. Browse all moves. Only `authored` or future `measured` rows with nonempty `keyPoses` are eligible for a scoring prototype. Do not substitute zero angles or infer timing for `unavailable` rows. An angle is the unsigned interior angle in degrees at the middle index of `[a,b,c]` in the same coordinate set. `pose` uses the [MediaPipe 33-body-landmark map](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker). `leftHand` and `rightHand` each use the independent [21-hand-landmark map](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker). Use world coordinates for these targets. Do not treat these sparse angles as enough to reconstruct an entire mentor rig. This dataset does not implement the lesson UI or live scoring.

## What remains

See the [episode and film audit ledger](AUDIT.md) for per-work status, sources, and limits. The targeted passes cover Netflix season two, Seven Havens, the five prior Netflix season-one gaps, and seven animated Book One episodes. Some notes have no indexed move yet. An indexed appearance does not certify a full scene audit.

- Audit public transcripts and published scene breakdowns in broadcast order. Record a no-bending outcome only after review. This pass did not review all 141 episodes or both films end to end. Direct requests to Avatar Wiki returned HTTP 403. Indexed public excerpts were used where they gave enough scene detail.
- Identify forms that generalize beyond one appearance. Split variants when their action or choreography differs, not merely because a new person uses the move. Verify that aliases do not conflate a family with a specific move.
- Expand the plant, sand, fire and pro-bending variants, and look for additional appearances of spiritual projection. Resolve the Netflix seismic-sense lead and the Seven Havens flame-blade lesson with scene-specific evidence. A character profile or announced move does not confirm that it happened on screen.
- To add measured targets, log an authorized still or published source with a location marker, camera perspective, visible joints, and measurement method. Use multiple views or reference-performer recordings for occluded or stylized poses. Leave unobservable joints unset. Neither the current angle prompts nor their timing were checked against performers or camera footage.

## Appendix: separate media

- [Super Deformed Shorts](https://avatar.fandom.com/wiki/Super_Deformed_Shorts) are officially released DVD parodies. [Bending Battle](https://avatar.fandom.com/wiki/Transcript:Bending_Battle) includes a palm tornado, a water pinwheel, and a tiny earth pyramid. Keep parody continuity separate from TV appearance totals. This appendix is not a shorts inventory.
- [The Promise Part Three](https://avatar.fandom.com/wiki/The_Promise_Part_3) includes metalbending by Toph's students. Comics, novels, and games are not used to establish any TV appearance. No games were cataloged in this pass.
