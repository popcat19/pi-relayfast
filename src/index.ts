// Purpose: Register RelayFast discovery, image generation, and media analysis with Pi.

import { createHash } from "node:crypto";
import type { AnyModel } from "@earendil-works/pi-ai";
import {
	createProvider,
	envApiKeyAuth,
	isModelType,
	openAICompletionsApi,
} from "@earendil-works/pi-ai/compat";
import {
	type ExtensionAPI,
	getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { BASE_URL, fetchCatalog, IMAGE_API, mergeCatalog } from "./catalog.ts";
import { registerCommands } from "./commands.ts";
import { LEGACY_PROVIDER, loadConfig } from "./config.ts";
import { generateImages } from "./image-generation.ts";
import { registerImageTool } from "./image-tool.ts";
import { registerMediaTool } from "./media-tool.ts";

export default async function relayfast(pi: ExtensionAPI): Promise<void> {
	const dir = getAgentDir();
	const { provider: id, config } = await loadConfig(dir);
	const envVars =
		id === LEGACY_PROVIDER
			? [LEGACY_PROVIDER, "RELAY_FAST_API_KEY"]
			: ["RELAY_FAST_API_KEY"];
	let models: readonly AnyModel[] = [];
	let imageModel = config.imageModel;
	const provider = createProvider({
		id,
		name: "RelayFast",
		baseUrl: BASE_URL,
		auth: { apiKey: envApiKeyAuth("RelayFast API key", envVars) },
		models: [],
		api: openAICompletionsApi(),
		images: { [IMAGE_API]: { generateImages } },
	});
	pi.registerProvider({
		...provider,
		getModels: () => models.filter((model) => isModelType(model, "chat")),
		getAllModels: () => models,
		async refreshModels(context) {
			const key =
				context.credential?.type === "api_key"
					? context.credential.key
					: context.allowNetwork
						? undefined
						: envVars.map((name) => process.env[name]).find(Boolean);
			// Use a local validator to keep cached availability scoped to the key without storing the key.
			const tag = key
				? `relayfast-v2:${createHash("sha256").update(key).digest("hex")}`
				: undefined;
			const cached =
				tag && context.stored?.etag === tag ? context.stored : undefined;
			if (
				!(await context.publish({
					update: () => {
						models = cached?.models ?? [];
					},
				}))
			)
				return;
			if (!context.allowNetwork || !key) return;
			if (!context.force && Date.now() - (cached?.checkedAt ?? 0) < 300_000)
				return;
			const { availability, pricing } = await fetchCatalog(key, context.signal);
			const discovered = mergeCatalog(availability, pricing, id);
			await context.publish({
				persist: { models: discovered, checkedAt: Date.now(), etag: tag },
				update: () => {
					models = discovered;
				},
			});
		},
	});

	registerCommands(
		pi,
		dir,
		id,
		() => imageModel,
		(value) => {
			imageModel = value;
		},
		() =>
			models
				.filter((model) => isModelType(model, "image"))
				.map((model) => model.id),
	);
	registerImageTool(pi, id, () => imageModel);
	registerMediaTool(pi, id, "audio", config.astraAudio === true);
	registerMediaTool(pi, id, "video");

	// Pi's TUI already refreshes models in the background on startup.
	pi.on("session_start", async (event, ctx) => {
		if (
			(ctx.mode === "tui" && event.reason === "startup") ||
			process.env.PI_OFFLINE !== undefined
		)
			return;
		await ctx.modelRegistry.refresh({
			providers: [id],
			signal: AbortSignal.timeout(6_000),
		});
	});
}
