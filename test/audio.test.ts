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
import { loadConfig, saveImageModel } from "../src/config.ts";
import { maxBytes, readMedia } from "../src/local-media.ts";
import { analyzeMedia, audioFormat } from "../src/media-analysis.ts";
import { registerMediaTool } from "../src/media-tool.ts";

const wav = Buffer.from(
	"524946462600000057415645666d74201000000001000100803e0000007d00000200100064617461020000000000",
	"hex",
);
const mp3 = Buffer.from("49443304000000000000fffb906400", "hex");
const omni = "qwen3.8-omni-flash";
const row = {
	model_name: omni,
	supported_endpoint_types: ["openai"],
	input_modalities: ["text", "audio"],
	output_modalities: ["text"],
};
const pricing = {
	success: true,
	data: [
		row,
		{ ...row, model_name: ASTRA, input_modalities: ["text", "file"] },
		{ ...row, model_name: "gpt-6.2-astra", input_modalities: ["text"] },
		{ ...row, model_name: "private" },
		{ ...row, model_name: "tts", output_modalities: ["audio"] },
		{ ...row, model_name: "other", supported_endpoint_types: ["unknown"] },
	],
};
const availability = {
	object: "list",
	data: pricing.data
		.filter((r) => r.model_name !== "private")
		.map((r) => ({ id: r.model_name })),
};

test("audio requires account access and matching endpoint and modalities, not Pi tool support", () => {
	assert.deepEqual(mediaModels("audio", availability, pricing, false), [omni]);
	assert.deepEqual(mediaModels("audio", availability, pricing, true), [
		omni,
		ASTRA,
	]);
	assert.deepEqual(
		mediaModels("audio", { object: "list", data: [] }, pricing, true),
		[],
	);
	assert.throws(
		() => mediaModels("audio", {}, pricing, true),
		/unexpected response/,
	);
});

test("Astra override is explicit, boolean, and preserved when selecting images", async (t) => {
	const dir = await mkdtemp(join(tmpdir(), "relayfast-audio-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const file = join(dir, "relayfast.json");
	assert.equal((await loadConfig(dir)).config.astraAudio, undefined);
	await writeFile(file, JSON.stringify({ astraAudio: "true" }));
	await assert.rejects(loadConfig(dir), /boolean/);
	await writeFile(file, JSON.stringify({ astraAudio: true }));
	await saveImageModel(dir, "image");
	assert.equal((await loadConfig(dir)).config.astraAudio, true);
});

test("sniffs WAV and MP3 frames and bounds file reads", async (t) => {
	assert.equal(audioFormat(wav), "wav");
	assert.equal(audioFormat(mp3), "mp3");
	assert.equal(audioFormat(mp3.subarray(10)), "mp3");
	for (const bytes of [
		Buffer.from("ID3"),
		Buffer.from("RIFF0000WAVE"),
		Buffer.alloc(100),
		Buffer.from("fff1508000", "hex"),
	])
		assert.throws(() => audioFormat(bytes), /WAV or MP3/);
	const dir = await mkdtemp(join(tmpdir(), "relayfast-audio-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	const path = join(dir, "clip.wav");
	await writeFile(path, wav);
	await truncate(path, maxBytes + 1);
	await assert.rejects(readMedia(path, "audio"), /10 MiB/);
	await assert.rejects(readMedia(dir, "audio"), /regular file/);
});

test("Astra sends an embedded audio URL to Responses and extracts only message text", async () => {
	const result = await analyzeMedia(
		"audio",
		ASTRA,
		"Listen",
		wav,
		"test",
		new AbortController().signal,
		async (url, init) => {
			assert.equal(url, `${BASE_URL}/responses`);
			assert.equal(init?.redirect, "error");
			assert.deepEqual(JSON.parse(String(init?.body)), {
				model: ASTRA,
				store: false,
				input: [
					{
						role: "user",
						content: [
							{
								type: "input_audio",
								audio_url: `data:audio/wav;base64,${wav.toString("base64")}`,
							},
							{ type: "input_text", text: "Listen" },
						],
					},
				],
			});
			return Response.json(
				{
					output: [
						{
							type: "reasoning",
							content: [{ type: "output_text", text: "hidden" }],
						},
						{
							type: "message",
							content: [
								{ type: "output_text", text: "hello" },
								{ type: "output_text", text: "world" },
							],
						},
					],
				},
				{ headers: { "x-request-id": "abc" } },
			);
		},
	);
	assert.deepEqual(result, { text: "hello\nworld", requestId: "abc" });
});

test("never replays HTTP, in-band, incomplete, empty or cancelled audio requests", async () => {
	for (const [response, error] of [
		[
			new Response("Busy", { status: 429, headers: { "retry-after": "5" } }),
			/429.*Retry-After: 5/,
		],
		[Response.json({ error: { message: "invalid audio" } }), /invalid audio/],
		[
			Response.json({ status: "incomplete", output_text: "partial" }),
			/incomplete/,
		],
		[Response.json({ output: [] }), /no audio analysis/],
		[new Response("x".repeat(2 * 1024 * 1024 + 1)), /output limit/],
		[undefined, /abort/i],
	] as const) {
		let count = 0;
		const controller = new AbortController();
		await assert.rejects(
			analyzeMedia(
				"audio",
				ASTRA,
				"Listen",
				wav,
				"test",
				controller.signal,
				async () => {
					count++;
					if (!response) controller.abort();
					return response ?? Response.json({});
				},
			),
			error,
		);
		assert.equal(count, 1);
	}
});

test("Pi tool uses configured auth, gates uploads, and sends one Chat Completions request", async (t) => {
	const cwd = await mkdtemp(join(tmpdir(), "relayfast-audio-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	await writeFile(join(cwd, "clip.wav"), mp3);
	const offline = process.env.PI_OFFLINE;
	t.after(() => {
		if (offline === undefined) delete process.env.PI_OFFLINE;
		else process.env.PI_OFFLINE = offline;
	});
	const ctx = {
		cwd,
		model: { id: omni, provider: "relayfastA" },
		modelRegistry: {
			getProviderAuth: async (provider: string) => {
				assert.equal(provider, "relayfastA");
				return { auth: { apiKey: "test" } };
			},
		},
	} as unknown as ExtensionToolContext;
	let tool!: ToolDefinition;
	registerMediaTool(
		{
			registerTool(def: ToolDefinition) {
				tool = def;
			},
		} as ExtensionAPI,
		"relayfastA",
		"audio",
		false,
	);
	assert.equal(tool.name, "relayfast_audio");
	const call = (audioPath: string, model?: string) =>
		tool.execute(
			"id",
			{ prompt: "Listen", audioPath, model },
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
		assert.equal(init.redirect, "error");
		assert.deepEqual(JSON.parse(String(init.body)), {
			model: omni,
			messages: [
				{
					role: "user",
					content: [
						{ type: "text", text: "Listen" },
						{
							type: "input_audio",
							input_audio: { format: "mp3", data: mp3.toString("base64") },
						},
					],
				},
			],
		});
		return Response.json({ choices: [{ message: { content: "speech" } }] });
	});
	process.env.PI_OFFLINE = "1";
	await assert.rejects(call("clip.wav"), /offline/);
	delete process.env.PI_OFFLINE;
	await assert.rejects(call("https://example.com/clip.mp3"), /local file/);
	await assert.rejects(call("missing", ASTRA), /astraAudio/);
	await assert.rejects(call("missing", "private"), /No audio sent/);
	assert.equal(posts, 0);
	const result = await call("@clip.wav");
	assert.deepEqual(result.content, [{ type: "text", text: "speech" }]);
	assert.equal(posts, 1);
});
