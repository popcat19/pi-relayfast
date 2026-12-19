// Purpose: Gate billable audio and video uploads on the configured account's model catalog.

import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ASTRA, fetchCatalog, type MediaKind, mediaModels } from "./catalog.ts";
import { readMedia } from "./local-media.ts";
import { analyzeMedia } from "./media-analysis.ts";

export function registerMediaTool(
	pi: ExtensionAPI,
	provider: string,
	kind: MediaKind,
	allowAstra = false,
): void {
	const name = `relayfast_${kind}`;
	const pathKey = `${kind}Path`;
	const formats = kind === "audio" ? "WAV or MP3" : "MP4, WebM, or MOV";
	const policy =
		kind === "video"
			? "Requires advertised video input. Uploads the whole file including any soundtrack."
			: allowAstra
				? "GPT-6.3 Astra Responses override enabled."
				: "Requires advertised audio input.";
	pi.registerTool({
		name,
		label: `RelayFast ${kind}`,
		description: `Send one user-selected local ${formats} (up to 10 MiB) and a question to a RelayFast model for billable ${kind} analysis. Returns text. Defaults to the active RelayFast model. ${policy}`,
		promptSnippet: `Analyze a user-selected local ${kind} clip with a RelayFast model.`,
		promptGuidelines: [
			`Use ${name} only for ${kind} the user explicitly requests to send for analysis. Respect their model choice. Do not retry or switch models after a failure without permission.`,
		],
		parameters: Type.Object({
			[pathKey]: Type.String({
				minLength: 1,
				description: `Local ${formats} file path`,
			}),
			prompt: Type.String({
				minLength: 1,
				description: "Question about the clip",
			}),
			model: Type.Optional(
				Type.String({
					minLength: 1,
					description: "RelayFast model ID, without the provider prefix",
				}),
			),
		}),
		async execute(_id, params, signal, onUpdate, ctx) {
			signal?.throwIfAborted();
			if (process.env.PI_OFFLINE !== undefined)
				throw new Error(`RelayFast ${kind} is unavailable offline`);
			const model =
				params.model ??
				(ctx.model?.provider === provider ? ctx.model.id : undefined);
			if (!model)
				throw new Error(
					`Specify a RelayFast ${kind} model or select one with /model`,
				);
			const prompt = params.prompt.trim();
			if (!prompt) throw new Error(`RelayFast ${kind} requires a question`);
			const path = params[pathKey].replace(/^@/, "");
			if (
				!path.trim() ||
				(/^[a-z][\w+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path))
			)
				throw new Error(`RelayFast ${pathKey} must be a local file path`);
			const apiKey = (await ctx.modelRegistry.getProviderAuth(provider))?.auth
				.apiKey;
			if (!apiKey)
				throw new Error(
					`Missing RelayFast API key. Run /login and choose ${provider}.`,
				);
			const deadline = AbortSignal.timeout(180_000);
			const request = signal ? AbortSignal.any([signal, deadline]) : deadline;
			const { availability, pricing } = await fetchCatalog(apiKey, request);
			const ids = mediaModels(kind, availability, pricing, allowAstra);
			if (!ids.includes(model)) {
				const hint =
					kind === "audio" && model === ASTRA && !allowAstra
						? " The experimental GPT-6.3 Astra override requires astraAudio: true in relayfast.json and /reload."
						: "";
				throw new Error(
					`RelayFast ${kind} unavailable for ${model}.${hint} Available models: ${ids.join(", ") || "none"}. No ${kind} sent.`,
				);
			}
			const bytes = await readMedia(resolve(ctx.cwd, path), kind, request);
			onUpdate?.({
				content: [
					{
						type: "text",
						text: `Analyzing ${kind} with ${model} (up to 3 min; Esc cancels)`,
					},
				],
				details: { model },
			});
			try {
				const { text, requestId } = await analyzeMedia(
					kind,
					model,
					prompt,
					bytes,
					apiKey,
					request,
				);
				return {
					content: [
						{
							type: "text",
							text:
								text.length <= 32_000
									? text
									: `${text.slice(0, 32_000)}\n[${kind} analysis truncated]`,
						},
					],
					details: { model, requestId },
				};
			} catch (error) {
				if (request.aborted)
					throw new Error(
						`RelayFast ${kind} ${signal?.aborted ? "cancelled" : "timed out"}. A submitted request may still be billed.`,
					);
				throw error;
			}
		},
	});
}
