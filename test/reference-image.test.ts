import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ImageModel, ImagesContext } from "@earendil-works/pi-ai";
import { BASE_URL, IMAGE_API, mergeCatalog } from "../src/catalog.ts";
import { DEFAULT_IMAGE } from "../src/config.ts";
import { generateImages } from "../src/image-generation.ts";
import { readReference } from "../src/reference-image.ts";

const png =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==";
const ref = { type: "image", data: png, mimeType: "image/png" } as const;
const context: ImagesContext = {
	input: [{ type: "text", text: "Paint the background red" }, ref],
};
const model: ImageModel<typeof IMAGE_API> = {
	type: "image",
	id: DEFAULT_IMAGE,
	name: DEFAULT_IMAGE,
	api: IMAGE_API,
	provider: "relayfast",
	baseUrl: BASE_URL,
	input: ["text", "image"],
	output: ["image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
};

test("advertises edits when RelayFast explicitly lists the edit endpoint", () => {
	assert.equal(DEFAULT_IMAGE, "gpt-image-2.6-sunburst");
	const rows = [
		{
			model_name: DEFAULT_IMAGE,
			description: "Supports /v1/images/generations and /v1/images/edits.",
			input_modalities: ["text"],
		},
		{
			model_name: "generation-only",
			description: "Use model-other for edits.",
			input_modalities: ["text", "image"],
		},
	].map((row) => ({
		...row,
		supported_endpoint_types: ["image-generation"],
		output_modalities: ["image"],
	}));
	assert.deepEqual(
		mergeCatalog(
			{ object: "list", data: rows.map((row) => ({ id: row.model_name })) },
			{ success: true, data: rows },
		).map((m) => m.input),
		[["text", "image"], ["text"]],
	);
});

test("sends one multipart edit using sniffed format and lets fetch set the boundary", async () => {
	let calls = 0;
	const result = await generateImages(model, context, {
		apiKey: "test",
		size: "1024x1024",
		headers: { "Content-Type": "application/json" },
		fetch: async (url, init) => {
			calls++;
			assert.equal(url, `${BASE_URL}/images/edits`);
			assert.equal(init?.method, "POST");
			assert.equal(new Headers(init?.headers).has("content-type"), false);
			assert.ok(init?.body instanceof FormData);
			assert.equal(init.body.get("model"), DEFAULT_IMAGE);
			assert.equal(init.body.get("prompt"), "Paint the background red");
			assert.equal(init.body.get("n"), "1");
			assert.equal(init.body.get("size"), "1024x1024");
			const file = init.body.get("image");
			assert.ok(file instanceof File);
			assert.equal(file.type, "image/png");
			assert.equal(
				Buffer.from(await file.arrayBuffer()).toString("base64"),
				png,
			);
			return Response.json({ data: [{ b64_json: png }] });
		},
	});
	assert.equal(calls, 1);
	assert.equal(result.stopReason, "stop", result.errorMessage);
	assert.deepEqual(result.output, [ref]);
});

test("rejects unsupported, excess, and invalid references before the POST", async () => {
	const cases: [ImageModel<typeof IMAGE_API>, ImagesContext, RegExp][] = [
		[{ ...model, input: ["text"] }, context, /does not support/],
		[model, { input: [...context.input, ref] }, /one reference/],
		[
			model,
			{ input: [context.input[0], { ...ref, data: "bm90IGFuIGltYWdl" }] },
			/must be PNG/,
		],
	];
	for (const [entry, input, error] of cases) {
		let calls = 0;
		const result = await generateImages(entry, input, {
			apiKey: "test",
			fetch: async () => {
				calls++;
				throw new Error("unexpected fetch");
			},
		});
		assert.equal(calls, 0);
		assert.equal(result.stopReason, "error");
		assert.match(result.errorMessage ?? "", error);
	}
});

test("local reference validates the bytes instead of trusting the extension", async () => {
	const dir = await mkdtemp(join(tmpdir(), "relayfast-ref-"));
	try {
		const path = join(dir, "photo.jpg");
		await writeFile(path, Buffer.from(png, "base64"));
		assert.deepEqual(await readReference(path), ref);
		await assert.rejects(readReference(dir), /regular file/);
	} finally {
		await rm(dir, { force: true, recursive: true });
	}
});
