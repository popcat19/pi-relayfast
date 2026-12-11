// Purpose: Generate an image through Pi using the user's selected default.

import { Buffer } from "node:buffer";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { DEFAULT_IMAGE } from "./config.ts";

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
			"Generate a billable still image from a text prompt. Omit model to use the RelayFast image default. Returns a preview and a temp file path.",
		promptSnippet:
			"Generate a still image with the selected RelayFast image model.",
		promptGuidelines: [
			"Use relayfast_image only when the user asks to generate an image. Do not automatically retry a failed, cancelled, or timed-out relayfast_image call.",
		],
		parameters: Type.Object({
			prompt: Type.String({ minLength: 1 }),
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
			onUpdate?.({
				content: [
					{
						type: "text",
						text: `Generating with ${id} (up to 3 min; Esc cancels)`,
					},
				],
				details: { model: id },
			});
			const result = await ctx.modelRegistry.generateImages(
				model,
				{ input: [{ type: "text", text: params.prompt }] },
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
