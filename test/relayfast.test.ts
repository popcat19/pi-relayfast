import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ImageModel, ImagesContext } from "@earendil-works/pi-ai";
import { BASE_URL, IMAGE_API, mergeCatalog } from "../src/catalog.ts";
import { loadConfig, saveImageModel } from "../src/config.ts";
import { generateImages } from "../src/image-generation.ts";

const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const model: ImageModel<typeof IMAGE_API> = {
	type: "image",
	id: "gpt-image-2",
	name: "test",
	api: IMAGE_API,
	provider: "relayfast",
	baseUrl: BASE_URL,
	input: ["text"],
	output: ["image"],
	cost,
};
const context: ImagesContext = {
	input: [{ type: "text", text: "A red lighthouse" }],
};
const png =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";

test("catalog intersects authorization and metadata and excludes unsupported operations", () => {
	const chat = {
		model_name: "chat",
		supported_endpoint_types: ["openai"],
		output_modalities: ["text"],
		input_modalities: ["text", "image"],
		capabilities: ["tools", "reasoning"],
		context_length: 128000,
		max_output_tokens: 8192,
	};
	const image = {
		model_name: "image",
		supported_endpoint_types: ["image-generation"],
		output_modalities: ["image"],
	};
	const data = [
		chat,
		image,
		{ ...chat, model_name: "private" },
		{ ...chat, model_name: "incomplete", max_output_tokens: null },
		{
			...image,
			model_name: "video",
			supported_endpoint_types: ["openai-video"],
			output_modalities: ["video"],
		},
	];
	const models = mergeCatalog(
		{
			object: "list",
			data: ["chat", "image", "incomplete", "video"].map((id) => ({ id })),
		},
		{ success: true, data },
		"custom",
	);
	assert.deepEqual(
		models.map((m) => [m.type, m.id, m.provider, m.input]),
		[
			["chat", "chat", "custom", ["text", "image"]],
			["image", "image", "custom", ["text"]],
		],
	);
	assert.throws(
		() => mergeCatalog({}, { success: true, data }),
		/unexpected response/,
	);
});

test("preserves config fields and resets the image default", async () => {
	const dir = await mkdtemp(join(tmpdir(), "relayfast-config-"));
	try {
		assert.equal((await loadConfig(dir)).provider, "relayfast");
		await writeFile(
			join(dir, "models.json"),
			JSON.stringify({ providers: { relayfastA: { baseUrl: BASE_URL } } }),
		);
		assert.equal((await loadConfig(dir)).provider, "relayfastA");
		await writeFile(
			join(dir, "relayfast.json"),
			JSON.stringify({ provider: "relayfast-team", extra: true }),
		);
		await saveImageModel(dir, "gpt-image-2.6");
		assert.deepEqual((await loadConfig(dir)).config, {
			provider: "relayfast-team",
			imageModel: "gpt-image-2.6",
		});
		await saveImageModel(dir, undefined);
		assert.deepEqual(
			JSON.parse(await readFile(join(dir, "relayfast.json"), "utf8")),
			{ provider: "relayfast-team", extra: true },
		);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});

test("decodes a base64 response after RelayFast keepalive newlines", async () => {
	const result = await generateImages(model, context, {
		apiKey: "test",
		aspectRatio: "1:1",
		fetch: async (input, init) => {
			assert.equal(input, `${BASE_URL}/images/generations`);
			assert.equal(init?.redirect, "error");
			assert.deepEqual(JSON.parse(String(init?.body)), {
				model: model.id,
				prompt: "A red lighthouse",
				n: 1,
				size: "1024x1024",
			});
			return new Response(
				`\n\n${JSON.stringify({ data: [{ b64_json: png }] })}`,
			);
		},
	});
	assert.equal(result.stopReason, "stop");
	assert.deepEqual(result.output, [
		{ type: "image", mimeType: "image/png", data: png },
	]);
});

test("fetches same-origin generated assets without the API key and rejects foreign URLs", async () => {
	let fetches = 0;
	const result = await generateImages(model, context, {
		apiKey: "test",
		fetch: async (input, init) => {
			fetches++;
			if (fetches === 1)
				return Response.json({
					data: [{ url: "https://relay.fast/generated/test.png" }],
				});
			assert.equal(String(input), "https://relay.fast/generated/test.png");
			assert.equal(new Headers(init?.headers).get("authorization"), null);
			assert.equal(init?.redirect, "error");
			return new Response(Buffer.from(png, "base64"));
		},
	});
	assert.equal(result.stopReason, "stop");
	assert.equal(fetches, 2);
	const foreign = await generateImages(model, context, {
		apiKey: "test",
		fetch: async () =>
			Response.json({ data: [{ url: "https://example.com/image.png" }] }),
	});
	assert.match(foreign.errorMessage ?? "", /outside relay.fast/);
});

test("reports HTTP and in-band errors without resubmitting", async () => {
	for (const status of [200, 429]) {
		let calls = 0;
		const result = await generateImages(model, context, {
			apiKey: "test",
			fetch: async () => {
				calls++;
				return Response.json(
					{
						error: { message: "Busy", code: "small_request_concurrency_limit" },
					},
					{
						status,
						headers: { "x-request-id": "request-123", "retry-after": "5" },
					},
				);
			},
		});
		assert.equal(result.stopReason, "error");
		assert.match(result.errorMessage ?? "", /request-123.*Retry-After: 5/);
		assert.equal(calls, 1);
	}
});

test("cancellation terminates the request without replay", async () => {
	const abort = new AbortController();
	let calls = 0;
	const result = await generateImages(model, context, {
		apiKey: "test",
		signal: abort.signal,
		fetch: async (_input, init) => {
			calls++;
			abort.abort();
			init?.signal?.throwIfAborted();
			throw new Error("Not cancelled");
		},
	});
	assert.equal(result.stopReason, "aborted");
	assert.match(result.errorMessage ?? "", /may still finish/);
	assert.equal(calls, 1);
});

test("a deadline aborts a stalled response body", async () => {
	const keepAlive = setTimeout(() => {}, 1_000);
	try {
		const result = await generateImages(model, context, {
			apiKey: "test",
			timeoutMs: 10,
			fetch: async (_input, init) => {
				const body = new ReadableStream({
					start(controller) {
						init?.signal?.addEventListener(
							"abort",
							() => controller.error(init.signal?.reason),
							{ once: true },
						);
					},
				});
				return new Response(body, {
					headers: { "x-request-id": "stalled-request" },
				});
			},
		});
		assert.equal(result.stopReason, "error");
		assert.match(result.errorMessage ?? "", /timed out.*stalled-request/);
	} finally {
		clearTimeout(keepAlive);
	}
});
