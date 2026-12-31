# Logo A, second round

![Candidates](sheet.png)

In all four the diagonal bar is gone, the lens has a warm sky, a far range, a two-faced snow-capped peak
with a shoulder, and a curved glint; the goggles have a frame and strap; the fur and hood have two or more tones.

- **A1:** closest to the original, with tufted fur and a wrapped scarf with soft cloth folds.
- **A2:** larger lens, softer ruff (mostly tucked behind the goggles) and a slate neck gaiter that separates face from hood.
- **A3:** head turned and tilted, hood seam, strap and buckle visible; the most movement, the smallest peak at 48 px.
- **A4:** full-bleed close-up, the lens is the icon, with a zipped storm collar.

**Recommendation: A4.** The mountain is largest and is what you see first at 48 px, and the lower face needs no
guessing: it is a zip. Trade-off: it reads less as a whole hooded figure than A1 to A3, and at kit stage the
hood and straps must be extended into the 108 dp bleed of the adaptive icon. A2 is the second choice if the
whole head should show.

Files per candidate: `aN.svg` (colour), `aN-mono.svg`, `aN-small.svg` (24 px), `icon-aN.png`, `icon-aN-circle.png`.
At 24 px only the small cuts should be used.

## Audit (`svg_audit.py`), findings left in place
- Colour count and gradients: intentional, for the depth asked for. The one-colour files are the flat masters.
- Near-miss angles: ridge lines, fur, strap and tilted parts are deliberately irregular.
- A4 "overflow" and anchor count: the straps bleed off the full-bleed tile on purpose; the anchors are mostly fur and zip teeth.
- A3 off-centre: the turned head is weighted to one side.
- Transparency (lens glint, goggle shadow): convertible to Android `fillAlpha`. Android vector conversion itself is not yet tested.
