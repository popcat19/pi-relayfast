# RelayFast extension

Purpose: Connect Pi's chat and image model registry to RelayFast.

- `index.ts`: Register RelayFast discovery and image generation with Pi.
- `catalog.ts`: Join key-visible RelayFast model IDs with supported Pi capabilities.
- `commands.ts`: Pick and refresh RelayFast models through Pi's command UI.
- `config.ts`: Read the agent's RelayFast config and save its image default.
- `image-generation.ts`: Translate Pi image requests into RelayFast generations or edits.
- `image-tool.ts`: Generate an image through Pi using the user's selected default.
- `model-picker.ts`: Provide a searchable default image picker with Pi's TUI components.
- `reference-image.ts`: Read and validate one bounded reference image for RelayFast edits.
- `request-errors.ts`: Explain RelayFast failures without retrying billable requests.
