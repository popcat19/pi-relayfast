# pi-relayfast

RelayFast chat discovery and text-to-image generation for Pi 1.7.0 or newer.

```sh
pi install git:github.com/PopCat19/pi-relayfast@v0.1.0
```

Run `/reload`, then `/login` → RelayFast, or set `RELAY_FAST_API_KEY` before
starting Pi. `/model` shows RelayFast chat models with published tool support
and token limits. An existing `relayfastA` entry pointing at `https://relay.fast/v1`
is detected automatically, preserving its auth, chat overrides, and default.

## Images

- `/relayfast` opens a searchable default image model picker. The current choice appears first.
- `/relayfast <model-id>` sets the default directly. Press Tab for model ID completions.
- `/relayfast reset` restores `gpt-image-2` as the default.
- `/relayfast refresh` refreshes the catalog and reports the model counts.

Ask Pi to generate an image. `relayfast_image` uses the selected default unless
an explicit model is requested. The tool returns a preview and a temp file path.
The default has no effect on the chat model. Image models are also registered
with Pi's native `models.generateImages()` API for codemode and extensions.

Images are billable. The tool makes one request, never retries, and stops waiting
after three minutes or cancellation. A submitted job can still finish. Errors
include RelayFast's request ID and `Retry-After` when supplied. RelayFast usage
logs are authoritative for charges. Pi does not total per-image prices, and
some chat prices are unavailable as token rates. Video and image editing are
out of scope for this release.

## Fleet config

Optionally put `relayfast.json` in the Pi agent directory (`~/.pi/agent` by
default). `/relayfast` writes the image default here. This file contains no credentials.

```json
{
  "provider": "relayfast",
  "imageModel": "gpt-image-2"
}
```

Add the package source to `settings.json` on managed machines. Keep auth in Pi's
credential store or in the environment. Set `provider` only to reuse an
existing Pi provider ID starting with `relayfast` and pointing at RelayFast.
Reload after editing the file.

The extension joins authenticated [`/v1/models`](https://relay.fast/reference/api.md#models)
with public [`pricing.json`](https://relay.fast/pricing.json). Cached IDs are
scoped to the key with a five-minute freshness window. Refresh errors preserve
the matching cached catalog. `PI_OFFLINE=1` disables discovery requests.

## Checks

```sh
npm ci
npm run check
npm test
```
