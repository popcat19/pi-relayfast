// Purpose: Gate billable audio uploads on the configured account's model catalog.

import { resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { analyzeAudio } from "./audio-analysis.ts";
import { ASTRA, audioModels, fetchCatalog } from "./catalog.ts";
import { readMedia } from "./local-media.ts";

export function registerAudioTool(
	pi: ExtensionAPI,
	provider: string,
	allowAstra: boolean,
): void {
	pi.registerTool({
		name: "relayfast_audio",
		label: "RelayFast audio",
		description: `Send one user-selected local WAV or MP3 (up to 10 MiB) and a question to a RelayFast model for billable audio analysis. Returns text. Defaults to the active RelayFast model. ${allowAstra ? "GPT-6.3 Astra Responses override enabled." : "Requires advertised audio input."}`,
		promptSnippet:
			"Analyze a user-selected local audio clip with a RelayFast model.",
		promptGuidelines: [
			"Use relayfast_audio only for audio the user explicitly requests to send for analysis. Respect their model choice. Do not retry or switch models after a failure without permission.",
		],
		parameters: Type.Object({
			audioPath: Type.String({
				minLength: 1,
				description: "Local WAV or MP3 file path",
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
				throw new Error("RelayFast audio is unavailable offline");
			const model =
				params.model ??
				(ctx.model?.provider === provider ? ctx.model.id : undefined);
			if (!model)
				throw new Error(
					"Specify a RelayFast audio model or select one with /model",
				);
			const prompt = params.prompt.trim();
			if (!prompt) throw new Error("RelayFast audio requires a question");
			const path = params.audioPath.replace(/^@/, "");
			if (
				!path.trim() ||
				(/^[a-z][\w+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path))
			)
				throw new Error("RelayFast audioPath must be a local file path");
			const apiKey = (await ctx.modelRegistry.getProviderAuth(provider))?.auth
				.apiKey;
			if (!apiKey)
				throw new Error(
					`Missing RelayFast API key. Run /login and choose ${provider}.`,
				);
			const deadline = AbortSignal.timeout(180_000);
			const request = signal ? AbortSignal.any([signal, deadline]) : deadline;
			const { availability, pricing } = await fetchCatalog(apiKey, request);
			const ids = audioModels(availability, pricing, allowAstra);
			if (!ids.includes(model)) {
				const hint =
					model === ASTRA && !allowAstra
						? " The experimental GPT-6.3 Astra override requires astraAudio: true in relayfast.json and /reload."
						: "";
				throw new Error(
					`RelayFast audio unavailable for ${model}.${hint} Available models: ${ids.join(", ") || "none"}. No audio sent.`,
				);
			}
			const bytes = await readMedia(resolve(ctx.cwd, path), "audio", request);
			onUpdate?.({
				content: [
					{
						type: "text",
						text: `Analyzing audio with ${model} (up to 3 min; Esc cancels)`,
					},
				],
				details: { model },
			});
			try {
				const { text, requestId } = await analyzeAudio(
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
									: `${text.slice(0, 32_000)}\n[Audio analysis truncated]`,
						},
					],
					details: { model, requestId },
				};
			} catch (error) {
				if (request.aborted)
					throw new Error(
						`RelayFast audio ${signal?.aborted ? "cancelled" : "timed out"}. A submitted request may still be billed.`,
					);
				throw error;
			}
		},
	});
}
