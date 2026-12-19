# pi-relayfast

RelayFast chat discovery, audio and video analysis, image generation, and reference edits for Pi 1.7.0 or newer.

```sh
pi install git:github.com/PopCat19/pi-relayfast@v0.4.0
```

Run `/reload`, then `/login` → RelayFast, or set `RELAY_FAST_API_KEY` before
starting Pi. `/model` shows RelayFast chat models with published tool support
and token limits. An existing `relayfastA` entry pointing at `https://relay.fast/v1`
is detected automatically, preserving its auth, chat overrides, and default.

## Video input

Ask Pi: “Use relayfast_video with gemini-4-hydrogen to describe what changes
in `./clip.mp4`.” The tool accepts `videoPath`, `prompt`, and an optional `model`.
Omit the model to use the active RelayFast chat model. The account must have
access to a model advertising text and video input and text output.

The tool uploads one local MP4, WebM, or MOV (up to 10 MiB) as a `video_url`
data URL in a Chat Completions request. **The entire file is sent**, including
any soundtrack and metadata. Only the text answer (up to 32,000 characters)
returns to chat. Video input support varies by route and codec. The tool does
not extract frames, generate videos, or fall back to a different model.

Video analysis is billable. Each call checks the catalog before upload, makes
at most one inference request, and stops waiting after three minutes or
cancellation. Submitted requests can still incur charges. Offline mode disables
uploads. The experimental Astra audio flag does not enable video.

## Audio input

Ask Pi: “Use relayfast_audio with qwen3.8-omni-flash to describe the sounds in
`./clip.wav`.” Omit the model to use the active RelayFast chat model. The tool
accepts `audioPath`, `prompt`, and an optional `model`. It sends the question and
one local WAV or MP3 (up to 10 MiB) directly to RelayFast. Only the text result
(up to 32,000 characters) goes back into chat. No transcription service, voice
output, or Pi core changes are involved.

Each call checks the authenticated catalog and public pricing metadata before
uploading. Models must advertise audio input and text output on the OpenAI
route. The tool uses Chat Completions for these models. To allow experimental
`gpt-6.3-astra` audio through Responses even when audio isn't advertised, add
`"astraAudio": true` to the existing `relayfast.json` and run `/reload`. This
only overrides the audio flag for that exact model. Account availability still
applies. RelayFast returned HTTP 503 during the Astra test, so audio support on
that route is unconfirmed. Leave the flag unset or false to disable the override.

Audio requests are billable. Use only files you intend to share. The tool
never retries or switches models, and stops waiting after three minutes or
cancellation. A submitted request can still be billed. Check RelayFast usage
logs for charges. Offline mode disables audio requests.

## Images

- `/relayfast` opens a searchable default image model picker. The current choice appears first.
- `/relayfast <model-id>` sets the default directly. Press Tab for model ID completions.
- `/relayfast reset` restores `gpt-image-2.6-sunburst` as the default.
- `/relayfast refresh` refreshes the catalog and reports the model counts.

Ask Pi to generate an image. `relayfast_image` uses the selected default unless
an explicit model is requested. The tool returns a preview and a temp file path.
For an edit, attach or name a local PNG, JPEG, or WebP and ask Pi to use it
as the reference. `relayfast_image` takes one `referencePath` (up to 10 MiB)
and uploads that file to RelayFast. Use only images you intend to share with
RelayFast. The selected model must support edits, which varies by model ID.
The default has no effect on the chat model. Image models are also registered
with Pi's native `models.generateImages()` API for codemode and extensions.

Images are billable. The tool makes one request, never retries, and stops waiting
after three minutes or cancellation. A submitted job can still finish. Errors
include RelayFast's request ID and `Retry-After` when supplied. RelayFast usage
logs are authoritative for charges. Pi does not total per-image prices, and
some chat prices are unavailable as token rates.

## Fleet config

Optionally put `relayfast.json` in the Pi agent directory (`~/.pi/agent` by
default). `/relayfast` writes the image default here. This file contains no credentials.

```json
{
  "provider": "relayfast",
  "imageModel": "gpt-image-2.6-sunburst"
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
