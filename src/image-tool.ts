// Purpose: Generate an image through Pi using the user's selected default.

import { Buffer } from "node:buffer";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ImagesInputContent } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { DEFAULT_IMAGE } from "./config.ts";
import { readReference } from "./reference-image.ts";

const extensions: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
};

export function registerImageTool(
	pi: ExtensionAPI,
	provider: string,
	getDefault: () => string | undefined,
): void {
	pi.registerTool({
		name: "relayfast_image",
		label: "RelayFast image",
		description:
			"Generate or edit a billable still image. Pass referencePath for a user-selected local PNG, JPEG, or WebP. Omit model to use the RelayFast image default. Returns a preview and a temp file path.",
		promptSnippet:
			"Generate a still image or use a local reference image for a generative edit.",
		promptGuidelines: [
			"Use relayfast_image when the user asks for imagegen. For a generative edit or study based on an attached image, pass its local path as referencePath. For exact guides that must preserve the underlying artwork, draw an overlay directly unless the user explicitly wants imagegen.",
			"Use relayfast_image only for user-requested images. Do not automatically retry a failed, cancelled, or timed-out call or switch paid providers after failure.",
		],
		parameters: Type.Object({
			prompt: Type.String({ minLength: 1 }),
			referencePath: Type.Optional(
				Type.String({
					minLength: 1,
					description:
						"Path to one user-selected local PNG, JPEG, or WebP reference (up to 10 MiB)",
				}),
			),
			model: Type.Optional(
				Type.String({ description: "Optional RelayFast image model ID" }),
			),
			size: Type.Optional(
				Type.String({
					description:
						"Optional pixel size, e.g. 1024x1024. Defaults to the model's own size.",
				}),
			),
		}),
		async execute(_id, params, signal, onUpdate, ctx) {
			const id = params.model ?? getDefault() ?? DEFAULT_IMAGE;
			let model = ctx.modelRegistry.findOfType("image", provider, id);
			if (
				!model &&
				process.env.PI_OFFLINE === undefined &&
				ctx.modelRegistry.getProviderAuthStatus(provider).configured
			) {
				const deadline = AbortSignal.timeout(6_000);
				const refresh = await ctx.modelRegistry.refresh({
					providers: [provider],
					signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
				});
				signal?.throwIfAborted();
				const error = refresh.errors.get(provider);
				if (error) throw error;
				if (refresh.aborted)
					throw new Error("RelayFast catalog refresh timed out");
				model = ctx.modelRegistry.findOfType("image", provider, id);
			}
			if (!model)
				throw new Error(
					`RelayFast image model ${id} is unavailable. Run /relayfast refresh and select an available default with /relayfast.`,
				);
			const input: ImagesInputContent[] = [
				{ type: "text", text: params.prompt },
			];
			if (params.referencePath) {
				if (!model.input.includes("image"))
					throw new Error(
						`RelayFast image model ${id} does not support reference images. Select a model that supports edits.`,
					);
				if (/^[a-z][\w+.-]*:\/\//i.test(params.referencePath))
					throw new Error("RelayFast referencePath must be a local file path");
				input.push(
					await readReference(resolve(ctx.cwd, params.referencePath), signal),
				);
			}
			onUpdate?.({
				content: [
					{
						type: "text",
						text: `${params.referencePath ? "Editing" : "Generating"} with ${id} (up to 3 min; Esc cancels)`,
					},
				],
				details: { model: id },
			});
			const result = await ctx.modelRegistry.generateImages(
				model,
				{ input },
				{ signal, size: params.size },
			);
			const image = result.output.find((block) => block.type === "image");
			if (result.stopReason !== "stop" || !image)
				throw new Error(result.errorMessage ?? "RelayFast returned no image");
			const path = join(
				await mkdtemp(join(tmpdir(), "pi-relayfast-")),
				`image.${extensions[image.mimeType] ?? "bin"}`,
			);
			await writeFile(path, Buffer.from(image.data, "base64"), { mode: 0o600 });
			return {
				content: [
					{ type: "text", text: `Saved ${id} image to ${path}` },
					image,
				],
				details: { model: id, path, requestId: result.responseId },
			};
		},
	});
}
