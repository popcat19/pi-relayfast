// Purpose: Translate Pi image requests into RelayFast image generations.

import { Buffer } from "node:buffer";
import type {
	AssistantImages,
	ImageContent,
	ImagesFunction,
} from "@earendil-works/pi-ai";
import { BASE_URL, record } from "./catalog.ts";
import { referenceFile, referenceMime } from "./reference-image.ts";
import { relayError } from "./request-errors.ts";

const ratioSizes = new Map([
	["1:1", "1024x1024"],
	["3:2", "1536x1024"],
	["2:3", "1024x1536"],
	["16:9", "1536x864"],
	["9:16", "864x1536"],
	["4:3", "1536x1152"],
	["3:4", "1152x1536"],
]);
const maxImageBytes = 12 * 1024 * 1024;

function imageSize(size?: string, ratio?: string): string | undefined {
	if (size && ratio)
		throw new Error(
			"Use either a pixel size or an aspect ratio for RelayFast images",
		);
	if (ratio) {
		const dimensions = ratioSizes.get(ratio);
		if (!dimensions)
			throw new Error(
				`Unsupported aspect ratio: ${ratio}. Pass a pixel size instead.`,
			);
		return dimensions;
	}
	if (size && !/^(auto|[1-9]\d{1,3}x[1-9]\d{1,3})$/.test(size)) {
		throw new Error(
			"RelayFast image size must be width x height (e.g. 1024x1024). For native 2K or 4K, choose a model variant.",
		);
	}
	return size;
}

function imageBlock(bytes: Buffer): ImageContent {
	if (bytes.length > maxImageBytes)
		throw new Error("RelayFast image exceeded the 12 MiB output limit");
	let mimeType: string;
	try {
		mimeType = /^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6))
			? "image/gif"
			: referenceMime(bytes);
	} catch {
		throw new Error("RelayFast returned an unsupported image format");
	}
	return { type: "image", data: bytes.toString("base64"), mimeType };
}

async function downloadImage(
	url: URL,
	fetcher: typeof fetch,
	signal: AbortSignal,
): Promise<ImageContent> {
	if (url.origin !== new URL(BASE_URL).origin || url.username || url.password) {
		throw new Error("RelayFast returned an image URL outside relay.fast");
	}
	const response = await fetcher(url, { signal, redirect: "error" });
	if (!response.ok) throw relayError(response);
	return imageBlock(await readBytes(response, maxImageBytes));
}

async function readBytes(response: Response, limit: number): Promise<Buffer> {
	if (!response.body) return Buffer.alloc(0);
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let length = 0;
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		length += value.byteLength;
		if (length > limit) {
			void reader.cancel().catch(() => {});
			throw new Error("RelayFast image response exceeded the output limit");
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks, length);
}

export const generateImages: ImagesFunction = async (
	model,
	context,
	options,
) => {
	const result: AssistantImages = {
		api: model.api,
		provider: model.provider,
		model: model.id,
		output: [],
		stopReason: "stop",
		timestamp: Date.now(),
	};
	const timeoutMs = Math.min(options?.timeoutMs ?? 180_000, 180_000);
	const deadline = AbortSignal.timeout(
		timeoutMs > 0 ? Math.ceil(timeoutMs) : 180_000,
	);
	try {
		if (!options?.apiKey) throw new Error("Missing RelayFast API key");
		options.signal?.throwIfAborted();
		const references = context.input.filter((block) => block.type === "image");
		if (references.length > 1)
			throw new Error(
				"This RelayFast extension accepts one reference image per edit",
			);
		const reference = references[0];
		if (reference && !model.input.includes("image"))
			throw new Error(
				`RelayFast image model ${model.id} does not support reference images`,
			);
		const prompt = context.input
			.flatMap((block) => (block.type === "text" ? [block.text] : []))
			.join("\n")
			.trim();
		if (!prompt)
			throw new Error("RelayFast image generation requires a prompt");
		const size = imageSize(options.size, options.aspectRatio);
		const signal = AbortSignal.any([
			deadline,
			...(options.signal ? [options.signal] : []),
		]);
		const payload = {
			model: model.id,
			prompt,
			n: 1,
			...(size ? { size } : {}),
		};
		const fetcher = options.fetch ?? fetch;
		const headers = new Headers();
		for (const [key, value] of Object.entries(options.headers ?? {}))
			if (value !== null) headers.set(key, value);
		headers.set("Authorization", `Bearer ${options.apiKey}`);
		let body: BodyInit;
		if (reference) {
			const form = new FormData();
			for (const [key, value] of Object.entries(payload))
				form.set(key, String(value));
			form.set("image", referenceFile(reference));
			const edited = (await options.onPayload?.(form, model)) ?? form;
			if (!(edited instanceof FormData))
				throw new Error(
					"RelayFast edit payload must remain multipart form data",
				);
			headers.delete("Content-Type");
			body = edited;
		} else {
			headers.set("Content-Type", "application/json");
			body = JSON.stringify(
				(await options.onPayload?.(payload, model)) ?? payload,
			);
		}
		signal.throwIfAborted();
		const response = await fetcher(
			`${BASE_URL}/images/${reference ? "edits" : "generations"}`,
			{
				method: "POST",
				headers,
				body,
				signal,
				redirect: "error",
			},
		);
		const requestId = response.headers.get("x-request-id");
		if (requestId) result.responseId = requestId;
		await options.onResponse?.(
			{
				status: response.status,
				headers: Object.fromEntries(response.headers),
			},
			model,
		);
		const raw = await readBytes(
			response,
			Math.ceil((maxImageBytes * 4) / 3) + 64 * 1024,
		);
		let data: Record<string, unknown> | undefined;
		try {
			data = record(JSON.parse(raw.toString("utf8")));
		} catch {
			/* The HTTP status still explains non-JSON errors. */
		}
		if (!response.ok || data?.error) throw relayError(response, data);
		const item = Array.isArray(data?.data) ? record(data.data[0]) : undefined;
		if (typeof item?.b64_json === "string" && item.b64_json) {
			if (item.b64_json.length > (maxImageBytes * 4) / 3 + 4)
				throw new Error("RelayFast image exceeded the 12 MiB output limit");
			result.output = [imageBlock(Buffer.from(item.b64_json, "base64"))];
		} else if (typeof item?.url === "string" && item.url) {
			result.output = [
				await downloadImage(new URL(item.url, BASE_URL), fetcher, signal),
			];
		} else {
			throw new Error("RelayFast returned no image");
		}
	} catch (error) {
		result.stopReason = options?.signal?.aborted ? "aborted" : "error";
		const request = result.responseId ? ` (request ${result.responseId})` : "";
		result.errorMessage = options?.signal?.aborted
			? `RelayFast image generation cancelled${request}. A submitted job may still finish.`
			: deadline.aborted
				? `RelayFast image generation timed out${request}. Check usage before trying again; a submitted job may still finish.`
				: error instanceof Error
					? error.message
					: "RelayFast image generation failed";
	}
	return result;
};
