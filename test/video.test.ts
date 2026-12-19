import assert from "node:assert/strict";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type {
	ExtensionAPI,
	ExtensionToolContext,
	ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { ASTRA, BASE_URL, mediaModels } from "../src/catalog.ts";
import { maxBytes } from "../src/local-media.ts";
import { analyzeMedia } from "../src/media-analysis.ts";
import { registerMediaTool } from "../src/media-tool.ts";
import { videoMime } from "../src/video-format.ts";

const model = "gemini-4-hydrogen";
const row = {
	model_name: model,
	supported_endpoint_types: ["openai"],
	input_modalities: ["text", "video"],
	output_modalities: ["text"],
};
const pricing = {
	success: true,
	data: [
		row,
		{ ...row, model_name: ASTRA, input_modalities: ["text", "file"] },
		{ ...row, model_name: "audio", input_modalities: ["text", "audio"] },
		{ ...row, model_name: "private" },
		{ ...row, model_name: "generator", output_modalities: ["video"] },
		{
			...row,
			model_name: "wrong-route",
			supported_endpoint_types: ["openai-video"],
		},
	],
};
const availability = {
	object: "list",
	data: pricing.data
		.filter((r) => r.model_name !== "private")
		.map((r) => ({ id: r.model_name })),
};

function box(type: string, payload: Buffer) {
	const header = Buffer.alloc(8);
	header.writeUInt32BE(8 + payload.length);
	header.write(type, 4);
	return Buffer.concat([header, payload]);
}
function clip(brand: string, handler: string) {
	const hdlr = box(
		"hdlr",
		Buffer.concat([Buffer.alloc(8), Buffer.from(handler)]),
	);
	return Buffer.concat([
		box("ftyp", Buffer.from(`${brand}0000`)),
		box("mdat", Buffer.from("clip")),
		box("moov", box("trak", box("mdia", hdlr))),
	]);
}
const mp4 = clip("isom", "vide");
const webm = Buffer.from(
	"1a45dfa39f4282847765626d1654ae6b898685565f565039",
	"hex",
);

test("video requires an authorized text-returning video model, independent of the Astra audio override", () => {
	assert.deepEqual(mediaModels("video", availability, pricing, true), [model]);
	assert.deepEqual(
		mediaModels("video", { object: "list", data: [] }, pricing),
		[],
	);
});

test("sniffs video containers and rejects truncated boxes, audio tracks, and non-video input", () => {
	assert.equal(videoMime(mp4), "video/mp4");
	assert.equal(videoMime(clip("qt  ", "vide")), "video/quicktime");
	assert.equal(videoMime(webm), "video/webm");
	for (let i = 0; i < mp4.length; i++)
		assert.throws(() => videoMime(mp4.subarray(0, i)), /video track/);
	for (const size of [0, 1, 2, 7, 0xffffffff]) {
		const broken = Buffer.from(mp4);
		broken.writeUInt32BE(size, 16);
		assert.throws(() => videoMime(broken), /video track/);
	}
	for (const data of [
		clip("isom", "soun"),
		clip("avif", "vide"),
		Buffer.from("not video"),
		webm.subarray(0, 16),
	])
		assert.throws(() => videoMime(data), /video track/);
});

test("relayfast_video gates local files, sends the entire clip once, and returns text only", async (t) => {
	const cwd = await mkdtemp(join(tmpdir(), "rf-video-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	await writeFile(join(cwd, "clip.bin"), mp4);
	await writeFile(join(cwd, "invalid.mp4"), "not a video");
	await writeFile(join(cwd, "large.mp4"), mp4);
	await truncate(join(cwd, "large.mp4"), maxBytes + 1);
	const offline = process.env.PI_OFFLINE;
	t.after(() => {
		if (offline === undefined) delete process.env.PI_OFFLINE;
		else process.env.PI_OFFLINE = offline;
	});
	let tool!: ToolDefinition;
	registerMediaTool(
		{
			registerTool(def: ToolDefinition) {
				tool = def;
			},
		} as ExtensionAPI,
		"relayfastA",
		"video",
	);
	assert.equal(tool.name, "relayfast_video");
	assert.ok("required" in tool.parameters);
	assert.deepEqual(tool.parameters.required, ["videoPath", "prompt"]);
	const ctx = {
		cwd,
		model: { id: model, provider: "relayfastA" },
		modelRegistry: {
			getProviderAuth: async (provider: string) => {
				assert.equal(provider, "relayfastA");
				return { auth: { apiKey: "test" } };
			},
		},
	} as unknown as ExtensionToolContext;
	const call = (videoPath: string, selected?: string) =>
		tool.execute(
			"id",
			{ videoPath, prompt: "What changes?", model: selected },
			undefined,
			undefined,
			ctx,
		);
	let posts = 0;
	t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
		const auth = new Headers(init.headers).get("authorization");
		if (url === "https://relay.fast/pricing.json") {
			assert.equal(auth, null);
			return Response.json(pricing);
		}
		assert.equal(auth, "Bearer test");
		if (url === `${BASE_URL}/models`) return Response.json(availability);
		posts++;
		assert.equal(url, `${BASE_URL}/chat/completions`);
		assert.equal(init.method, "POST");
		assert.equal(init.redirect, "error");
		assert.deepEqual(JSON.parse(String(init.body)), {
			model,
			messages: [
				{
					role: "user",
					content: [
						{ type: "text", text: "What changes?" },
						{
							type: "video_url",
							video_url: {
								url: `data:video/mp4;base64,${mp4.toString("base64")}`,
							},
						},
					],
				},
			],
		});
		return Response.json(
			{ choices: [{ message: { content: "A square moves." } }] },
			{ headers: { "x-request-id": "abc" } },
		);
	});
	process.env.PI_OFFLINE = "1";
	await assert.rejects(call("clip.bin"), /offline/);
	delete process.env.PI_OFFLINE;
	await assert.rejects(call("https://example.org/video.mp4"), /local file/);
	await assert.rejects(call("missing.mp4", ASTRA), /No video sent/);
	await assert.rejects(call("missing.mp4", "private"), /No video sent/);
	await assert.rejects(call("invalid.mp4"), /video track/);
	await assert.rejects(call("large.mp4"), /10 MiB/);
	assert.equal(posts, 0);
	assert.deepEqual(await call("@clip.bin"), {
		content: [{ type: "text", text: "A square moves." }],
		details: { model, requestId: "abc" },
	});
	assert.equal(posts, 1);
});

test("video does not fall back to frames or retry after failure or cancellation", async () => {
	for (const [response, expected] of [
		[
			Response.json({ error: { message: "Unavailable" } }, { status: 503 }),
			/503.*Unavailable/,
		],
		[Response.json({ choices: [] }), /no video analysis/],
		[
			Response.json({
				choices: [{ finish_reason: "length", message: { content: "partial" } }],
			}),
			/incomplete video analysis/,
		],
		[undefined, /abort/i],
	] as const) {
		let calls = 0;
		const controller = new AbortController();
		await assert.rejects(
			analyzeMedia(
				"video",
				model,
				"Describe",
				webm,
				"test",
				controller.signal,
				async (_url, init) => {
					calls++;
					assert.match(String(init?.body), /data:video\/webm;base64,/);
					if (!response) controller.abort();
					return response ?? Response.json({});
				},
			),
			expected,
		);
		assert.equal(calls, 1);
	}
});
