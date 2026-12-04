# App icons

Two sources, rendered to the files in `../public`, which are committed so the build needs no image tool:

| Source         | Files                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------- |
| `app-icon.svg` | `pwa-192x192.png`, `pwa-512x512.png`, `maskable-512x512.png`, `apple-touch-icon-180x180.png` |
| `favicon.svg`  | `favicon.svg` (a copy), for the browser tab                                                  |

Launchers crop icons to their own shapes. Render the exported app artwork as-is and apply masks only in previews:

- Android shows only the central circle of an adaptive (maskable) icon: 66 of 108 dp, about 61% of the size. Some launchers zoom in further. The W3C safe zone (80%) is not enough.
- A browser that makes a shortcut instead of an installed app (Brave, on Android) uses the `any` icon, and the launcher crops that one too.

The tighter circular preview keeps the face visible but cuts off part of the paper and shoulder. The browser tab still uses the separate favicon.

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
