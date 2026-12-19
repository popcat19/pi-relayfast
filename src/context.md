# RelayFast extension

Purpose: Connect Pi's model registry and media tools to RelayFast.

- `index.ts`: Register RelayFast discovery, image generation, and media analysis with Pi.
- `media-analysis.ts`: Send one embedded audio or video clip to RelayFast and extract the model’s text.
- `media-tool.ts`: Gate billable audio and video uploads on the configured account’s model catalog.
- `video-format.ts`: Identify supported video containers and check for a video track.
- `catalog.ts`: Join key-visible RelayFast model IDs with supported Pi capabilities.
- `commands.ts`: Pick and refresh RelayFast models through Pi's command UI.
- `config.ts`: Read the agent's RelayFast config and save its image default.
- `image-generation.ts`: Translate Pi image requests into RelayFast generations or edits.
- `image-tool.ts`: Generate an image through Pi using the user's selected default.
- `local-media.ts`: Read bounded local files for RelayFast media uploads.
- `response-body.ts`: Bound RelayFast media response bodies during download.
- `model-picker.ts`: Provide a searchable default image picker with Pi's TUI components.
- `reference-image.ts`: Read and validate one bounded reference image for RelayFast edits.
- `request-errors.ts`: Explain RelayFast failures without retrying billable requests.
