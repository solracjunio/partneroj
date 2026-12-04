# App icons

The approved artwork in `app-icon.svg` is the source for all the brand icons. The files in `../public` are committed so the build needs no image tool:

- `app-icon.svg` → `pwa-192x192.png`, `pwa-512x512.png`, `maskable-512x512.png`, `apple-touch-icon-180x180.png`
- `pwa-512x512.png` → `partneroj-favicon.png` (48 px, for the browser tab)

Launchers crop icons to their own shapes. Render the exported app artwork as-is and apply masks only in previews:

- Android shows only the central circle of an adaptive (maskable) icon: 66 of 108 dp, about 61% of the size. Some launchers zoom in further. The W3C safe zone (80%) is not enough.
- A browser that makes a shortcut instead of an installed app (Brave, on Android) uses the `any` icon, and the launcher crops that one too.

The tighter circular preview keeps the face visible but cuts off part of the paper and shoulder. Push notifications reuse `pwa-192x192.png`.

To render again after changing `app-icon.svg`, with sharp in a scratch folder outside the repo:

```js
for (const [name, size] of [
  ["pwa-192x192.png", 192],
  ["pwa-512x512.png", 512],
  ["maskable-512x512.png", 512],
  ["apple-touch-icon-180x180.png", 180],
]) {
  await sharp("app-icon.svg")
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(`../public/${name}`);
}
```

Then regenerate the favicon from the 512 px render, with Pillow, from this directory:

```python
from PIL import Image

with Image.open("../public/pwa-512x512.png") as artwork:
    favicon = artwork.convert("RGB").resize((48, 48), Image.Resampling.LANCZOS)
    favicon.save("../public/partneroj-favicon.png", optimize=True)
```
