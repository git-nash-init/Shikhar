# Shikhar brand files

The mark is **A4, Summit Gaze close-up**: a climber's snow goggles mirroring the peak, over a zipped storm collar.

| File | Use |
|---|---|
| `logo.svg` | Colour master, full-bleed square. Mask it to the shape you need. |
| `logo-mono.svg` | One colour (round badge with real holes). |
| `logo-small.svg` | Simplified cut for **24 px and below** (also the favicon). |
| `store/play-icon-512.png` | Google Play icon (square, opaque; Play applies the mask). |
| `store/feature-graphic-1024x500.png` | Google Play feature graphic (type: Inter). |
| `previews/launcher-check.png` | Android layers rendered from the XML: masks, themed icon, splash, legacy PNGs. |
| `concepts/`, `iterations/`, `*.md` | Record of how the mark was chosen. |

Android: `drawable/ic_launcher_foreground.xml`, `ic_launcher_monochrome.xml`, `ic_splash_icon.xml`,
background colour `#D9482B`, and legacy PNGs in `mipmap-*`. Web: `public/`.
The XML and PNG files are generated from this artwork; if the master changes, regenerate them too.

## Palette
| Name | Hex |
|---|---|
| Vermilion (jacket) | `#d9482b` (light `#f4714a`, shade `#a02c19`, deep `#8e2413`, collar `#c23c22`) |
| Slate | `#0b1016` |
| Parchment (fur, frame) | `#e8e2d0` |
| Gold (strap, zip) | `#f2c14e` |
| Sunset lens | `#ffe07a` → `#f7a534` → `#d24a1e` |
| Peak | `#2b3d5a`, `#142034`, snow `#fff6e4`, `#b7c6e0` |

## Sizes
Full colour from 48 px up. At 24 px and below use `logo-small.svg`. Keep goggles and peak inside the 66 dp
safe circle of the 108 dp adaptive canvas.

## Not yet done
No trademark or look-alike search has been carried out. Have one done before release.
