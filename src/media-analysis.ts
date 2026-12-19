// Purpose: Send one embedded audio or video clip to RelayFast and extract the model's text.

import type { Buffer } from "node:buffer";
import { ASTRA, BASE_URL, type MediaKind, record } from "./catalog.ts";
import { relayError } from "./request-errors.ts";
import { readBytes } from "./response-body.ts";
import { videoMime } from "./video-format.ts";

export function audioFormat(bytes: Buffer): "wav" | "mp3" {
	if (
		bytes.length > 44 &&
		bytes.toString("latin1", 0, 4) === "RIFF" &&
		bytes.toString("latin1", 8, 12) === "WAVE"
	)
		return "wav";
	let start = 0;
	if (bytes.toString("latin1", 0, 3) === "ID3" && bytes.length >= 10) {
		start = 10;
		let size = 0;
		for (const byte of bytes.subarray(6, 10)) size = size * 128 + byte;
		start += size;
	}
	if (
		start + 4 < bytes.length &&
		bytes[start] === 0xff &&
		(bytes[start + 1] & 0xe6) === 0xe2 &&
		(bytes[start + 1] & 0x18) !== 0x08 &&
		(bytes[start + 2] & 0xf0) !== 0xf0 &&
		(bytes[start + 2] & 0x0c) !== 0x0c
	)
		return "mp3";
	throw new Error("RelayFast audio must be a WAV or MP3 file");
}

function responseText(body: Record<string, unknown>): string {
	if (typeof body.output_text === "string") return body.output_text;
	const parts: string[] = [];
	if (Array.isArray(body.output)) {
		for (const item of body.output) {
			const message = record(item);
			if (message?.type !== "message" || !Array.isArray(message.content))
				continue;
			for (const block of message.content) {
				const part = record(block);
				if (part?.type === "output_text" && typeof part.text === "string")
					parts.push(part.text);
			}
		}
	}
	return parts.join("\n");
}

export async function analyzeMedia(
	kind: MediaKind,
	model: string,
	prompt: string,
	bytes: Buffer,
	apiKey: string,
	signal: AbortSignal,
	fetcher = fetch,
) {
	signal.throwIfAborted();
	const format = kind === "audio" ? audioFormat(bytes) : undefined;
	const mime =
		kind === "video"
			? videoMime(bytes)
			: format === "wav"
				? "audio/wav"
				: "audio/mpeg";
	const data = bytes.toString("base64");
	const responses = kind === "audio" && model === ASTRA;
	const payload = responses
		? {
				model,
				store: false,
				input: [
					{
						role: "user",
						content: [
							{
								type: "input_audio",
								audio_url: `data:${mime};base64,${data}`,
							},
							{ type: "input_text", text: prompt },
						],
					},
				],
			}
		: {
				model,
				messages: [
					{
						role: "user",
						content: [
							{ type: "text", text: prompt },
							kind === "video"
								? {
										type: "video_url",
										video_url: { url: `data:${mime};base64,${data}` },
									}
								: { type: "input_audio", input_audio: { data, format } },
						],
					},
				],
			};
	const response = await fetcher(
		`${BASE_URL}/${responses ? "responses" : "chat/completions"}`,
		{
			method: "POST",
			headers: {
				Authorization: `Bearer ${apiKey}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify(payload),
			signal,
			redirect: "error",
		},
	);
	const requestId = response.headers.get("x-request-id") ?? undefined;
	const raw = await readBytes(response, 2 * 1024 * 1024);
	signal.throwIfAborted();
	let body: Record<string, unknown> | undefined;
	try {
		body = record(JSON.parse(raw.toString("utf8")));
	} catch {
		// Preserve HTTP diagnostics even for non-JSON error pages.
	}
	if (!response.ok || !body || body.error || body.status === "failed")
		throw relayError(response, body);
	const choice = Array.isArray(body.choices)
		? record(body.choices[0])
		: undefined;
	const text = responses
		? responseText(body)
		: record(choice?.message)?.content;
	const context = requestId ? ` (request ${requestId})` : "";
	if (body.status === "incomplete" || choice?.finish_reason === "length")
		throw new Error(`RelayFast returned incomplete ${kind} analysis${context}`);
	if (typeof text !== "string" || !text.trim())
		throw new Error(`RelayFast returned no ${kind} analysis${context}`);
	return { text: text.trim(), requestId };
}
