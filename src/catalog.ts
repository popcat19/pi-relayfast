// Purpose: Join key-visible RelayFast model IDs with supported Pi capabilities.

import type { AnyModel, Model, ModelCost } from "@earendil-works/pi-ai";

import { relayError } from "./request-errors.ts";

export const PROVIDER = "relayfast";
export const BASE_URL = "https://relay.fast/v1";
export const IMAGE_API = "relayfast-images";

export function record(value: unknown): Record<string, unknown> | undefined {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function includes(value: unknown, item: string): boolean {
	return Array.isArray(value) && value.includes(item);
}

function nonnegative(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0
		? value
		: undefined;
}

function positiveInteger(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

const unpriced = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

function chatCost(row: Record<string, unknown>): ModelCost {
	const group = nonnegative(record(row.group_ratio)?.default);
	const ratio = nonnegative(row.model_ratio);
	const completion = nonnegative(row.completion_ratio);
	// These are flat default-group estimates. RelayFast bills tiered expressions and source overrides itself.
	if (
		row.billing_mode === "tiered_expr" ||
		row.quota_type !== 0 ||
		group === undefined ||
		ratio === undefined ||
		completion === undefined
	) {
		return unpriced;
	}
	const input = 2 * ratio * group;
	return {
		input,
		output: input * completion,
		cacheRead: input * (nonnegative(row.cache_ratio) ?? 0),
		cacheWrite: input * (nonnegative(row.create_cache_ratio) ?? 0),
	};
}

function availableRows(availability: unknown, pricing: unknown) {
	const allowed = record(availability);
	const metadata = record(pricing);
	if (
		allowed?.object !== "list" ||
		!Array.isArray(allowed.data) ||
		metadata?.success !== true ||
		!Array.isArray(metadata.data)
	) {
		throw new Error("RelayFast catalog returned an unexpected response");
	}
	const ids = new Set(allowed.data.map((entry: unknown) => record(entry)?.id));
	const rows = new Map<string, Record<string, unknown>>();
	for (const entry of metadata.data as unknown[]) {
		const row = record(entry);
		const id = row?.model_name;
		if (!row || typeof id !== "string" || !id.trim() || !ids.has(id)) continue;
		rows.set(id, row);
	}
	return rows;
}

export const ASTRA = "gpt-6.3-astra";

export type MediaKind = "audio" | "video";

export function mediaModels(
	kind: MediaKind,
	availability: unknown,
	pricing: unknown,
	allowAstra = false,
): string[] {
	const ids: string[] = [];
	for (const [id, row] of availableRows(availability, pricing)) {
		if (
			includes(row.supported_endpoint_types, "openai") &&
			includes(row.input_modalities, "text") &&
			includes(row.output_modalities, "text") &&
			(includes(row.input_modalities, kind) ||
				(kind === "audio" && allowAstra && id === ASTRA))
		)
			ids.push(id);
	}
	return ids;
}

export function mergeCatalog(
	availability: unknown,
	pricing: unknown,
	provider = PROVIDER,
): AnyModel[] {
	const models = new Map<string, AnyModel>();
	for (const [id, row] of availableRows(availability, pricing)) {
		const base = { id, name: id, provider, baseUrl: BASE_URL };
		if (
			includes(row.supported_endpoint_types, "image-generation") &&
			includes(row.output_modalities, "image")
		) {
			// Some edit-capable listings report text-only input for the generation endpoint.
			const edits =
				includes(row.supported_endpoint_types, "image-edit") ||
				(typeof row.description === "string" &&
					/\/v1\/images\/edits\b/.test(row.description));
			models.set(id, {
				...base,
				type: "image",
				api: IMAGE_API,
				input: edits ? ["text", "image"] : ["text"],
				output: ["image"],
				cost: unpriced,
			});
		} else if (
			includes(row.supported_endpoint_types, "openai") &&
			includes(row.output_modalities, "text") &&
			includes(row.input_modalities, "text") &&
			includes(row.capabilities, "tools") &&
			positiveInteger(row.context_length) &&
			positiveInteger(row.max_output_tokens) &&
			row.max_output_tokens <= row.context_length
		) {
			const input: Model<"openai-completions">["input"] = includes(
				row.input_modalities,
				"image",
			)
				? ["text", "image"]
				: ["text"];
			models.set(id, {
				...base,
				type: "chat",
				api: "openai-completions",
				input,
				reasoning: includes(row.capabilities, "reasoning"),
				contextWindow: row.context_length,
				maxTokens: row.max_output_tokens,
				cost: chatCost(row),
			});
		}
	}
	return [...models.values()];
}

export async function fetchCatalog(apiKey: string, signal: AbortSignal) {
	const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(5_000)]);
	const get = async (url: string, headers?: HeadersInit): Promise<unknown> => {
		const response = await fetch(url, {
			headers,
			signal: requestSignal,
			redirect: "error",
		});
		const body: unknown = await response.json().catch(() => undefined);
		requestSignal.throwIfAborted();
		if (!response.ok || record(body)?.error)
			throw relayError(response, record(body));
		return body;
	};
	const [availability, pricing] = await Promise.all([
		get(`${BASE_URL}/models`, { Authorization: `Bearer ${apiKey}` }),
		get("https://relay.fast/pricing.json"),
	]);
	return { availability, pricing };
}
