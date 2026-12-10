# NextGen bounded site mirror

`node site/mirror-cli.mjs /absolute/mirror-config.json` creates a **new** output folder.

Example configuration:

```json
{
  "url": "https://example.org/",
  "outputDirectory": "C:\\Users\\AHMED\\Desktop\\DownloadX Ultimate\\Data\\OfflineSites\\example",
  "maxPages": 20,
  "maxAssets": 100,
  "maxDepth": 2,
  "politeDelayMs": 80
}
```

- Same-origin only; refuses cross-origin redirects and non-HTTP(S) links.
- Respects `robots.txt`; if robots is inaccessible for reasons other than 404/410, refuses by default.
- Bounded HTML/image/CSS, limits resource size and overall archive size, and prevents overwriting an existing output folder.
- Rewrites links to collected local page/asset names; injects a restrictive offline CSP and removes script tags.
- **Not** a complete JS-rendering web archiver or full CSS rewriting/synchronization engine. Save only publicly available content or content you have permission to archive.
