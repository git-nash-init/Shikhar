# Downloaded assets

Every picture in `public/assets/` comes from [Poly Haven](https://polyhaven.com) and is
[CC0](https://creativecommons.org/publicdomain/zero/1.0/): free for any use, no credit required (we give it anyway).
`node scripts/fetch-assets.mjs` downloads the originals and makes these files again.

Total: 7.2 MB (5.6 MB of surfaces, 1.6 MB of skies). The budget is 14 MB.

## Surfaces

Each has three files: `_diff` (colour, 1024 px), `_nor` (normal, OpenGL, 512 px) and `_arh` (occlusion, roughness,
height, 512 px). Large blotches are evened out so the tile repeats less visibly, and the rock is made greyer.

| Name | Used for | Source | Licence | Size |
|---|---|---|---|---|
| meadow | Alpine meadow | [forrest_ground_01](https://polyhaven.com/a/forrest_ground_01) | CC0 | 654 KB |
| forest | Forest floor with needles and twigs | [forest_leaves_04](https://polyhaven.com/a/forest_leaves_04) | CC0 | 749 KB |
| trail | Trodden dirt and gravel trail | [rocky_trail](https://polyhaven.com/a/rocky_trail) | CC0 | 662 KB |
| pebbles | River shingle and bed | [ganges_river_pebbles](https://polyhaven.com/a/ganges_river_pebbles) | CC0 | 528 KB |
| cliff | Cliff faces | [marble_rock_03](https://polyhaven.com/a/marble_rock_03) | CC0 | 421 KB |
| boulder | Boulders, scree; its cracks also shape the ice | [marble_cliff_05](https://polyhaven.com/a/marble_cliff_05) | CC0 | 482 KB |
| snow | Fresh snow | [snow_02](https://polyhaven.com/a/snow_02) | CC0 | 292 KB |
| packed | Old, trodden snow | [snow_01](https://polyhaven.com/a/snow_01) | CC0 | 420 KB |
| bark | Deodar and pine bark | [bark_brown_02](https://polyhaven.com/a/bark_brown_02) | CC0 | 581 KB |
| planks | Weathered wood | [weathered_brown_planks](https://polyhaven.com/a/weathered_brown_planks) | CC0 | 344 KB |
| masonry | Dry stone masonry of the ruins | [castle_wall_slates](https://polyhaven.com/a/castle_wall_slates) | CC0 | 579 KB |

Poly Haven has no scanned glacier ice. The ice uses the cracks of the `boulder` scan under an ice colour of our own.

## Skies

One 4096 x 1024 file each: the upper half of the 4K HDRI, with its high range kept as `sqrt( x / ( x + 2 ) )` where 1 is the
average brightness of that sky. The same file is the visible sky and the source of the lighting and reflections.

| Name | Used for | Source | Licence | Size |
|---|---|---|---|---|
| day | Clear mountain day | [kloofendal_48d_partly_cloudy_puresky](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) | CC0 | 366 KB |
| golden | Golden hour | [kloppenheim_06_puresky](https://polyhaven.com/a/kloppenheim_06_puresky) | CC0 | 312 KB |
| dusk | Dusk and first light | [belfast_sunset_puresky](https://polyhaven.com/a/belfast_sunset_puresky) | CC0 | 214 KB |
| overcast | Mist, snowfall and blizzard | [overcast_soil_puresky](https://polyhaven.com/a/overcast_soil_puresky) | CC0 | 189 KB |
| night | Night | [qwantani_night_puresky](https://polyhaven.com/a/qwantani_night_puresky) | CC0 | 544 KB |
