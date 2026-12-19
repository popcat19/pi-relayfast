// Purpose: Read the agent's RelayFast config and save its image default.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { BASE_URL, PROVIDER, record } from "./catalog.ts";

export const DEFAULT_IMAGE = "gpt-image-2.6-sunburst";
export const LEGACY_PROVIDER = "relayfastA";

export interface Config {
	provider?: string;
	imageModel?: string;
	astraAudio?: boolean;
}

async function readJson(
	path: string,
): Promise<Record<string, unknown> | undefined> {
	try {
		const document = record(JSON.parse(await readFile(path, "utf8")));
		if (!document) throw new Error("Expected a JSON object");
		return document;
	} catch (error) {
		if (record(error)?.code === "ENOENT") return;
		throw new Error(
			`Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

export async function loadConfig(
	dir: string,
): Promise<{ provider: string; config: Config }> {
	const file = await readJson(join(dir, "relayfast.json"));
	const provider = file?.provider;
	const imageModel = file?.imageModel;
	if (
		provider !== undefined &&
		(typeof provider !== "string" || !/^relayfast[\w-]*$/i.test(provider))
	)
		throw new Error(
			"relayfast.json: provider must be a Pi provider ID starting with relayfast",
		);
	if (
		imageModel !== undefined &&
		(typeof imageModel !== "string" || !/^[\w./:-]+$/.test(imageModel))
	)
		throw new Error("relayfast.json: imageModel must be a RelayFast model ID");
	const astraAudio = file?.astraAudio;
	if (astraAudio !== undefined && typeof astraAudio !== "boolean")
		throw new Error("relayfast.json: astraAudio must be a boolean");
	const config: Config = { provider, imageModel };
	if (astraAudio !== undefined) config.astraAudio = astraAudio;
	const models = await readJson(join(dir, "models.json")).catch(
		() => undefined,
	);
	const providers = record(models?.providers);
	const legacy = record(providers?.[LEGACY_PROVIDER]);
	const id =
		provider ?? (legacy?.baseUrl === BASE_URL ? LEGACY_PROVIDER : PROVIDER);
	const baseUrl = record(providers?.[id])?.baseUrl;
	if (
		baseUrl !== undefined &&
		baseUrl !== BASE_URL &&
		baseUrl !== `${BASE_URL}/`
	) {
		throw new Error(`RelayFast provider ${id} must use ${BASE_URL}`);
	}
	return { provider: id, config };
}

export async function saveImageModel(
	dir: string,
	imageModel: string | undefined,
): Promise<void> {
	const path = join(dir, "relayfast.json");
	const existing = await readJson(path);
	await mkdir(dir, { recursive: true });
	const temp = join(dir, `relayfast.${randomUUID()}.tmp`);
	try {
		await writeFile(
			temp,
			`${JSON.stringify({ ...existing, imageModel }, null, 2)}\n`,
			{ mode: 0o600, flag: "wx" },
		);
		await rename(temp, path);
	} finally {
		await rm(temp, { force: true });
	}
}
