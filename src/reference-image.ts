// Purpose: Read and validate one bounded reference image for RelayFast edits.

import { Buffer } from "node:buffer";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import type { ImageContent } from "@earendil-works/pi-ai";

const maxBytes = 10 * 1024 * 1024;

export function referenceMime(bytes: Buffer): string {
	if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a")
		return "image/png";
	if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
	if (
		bytes.toString("ascii", 0, 4) === "RIFF" &&
		bytes.toString("ascii", 8, 12) === "WEBP"
	)
		return "image/webp";
	throw new Error("RelayFast references must be PNG, JPEG, or WebP images");
}

export function referenceFile(image: ImageContent): File {
	if (image.data.length > Math.ceil(maxBytes / 3) * 4)
		throw new Error("RelayFast reference image exceeds 10 MiB");
	const bytes = Buffer.from(image.data, "base64");
	if (bytes.length > maxBytes)
		throw new Error("RelayFast reference image exceeds 10 MiB");
	const mime = referenceMime(bytes);
	const ext = mime === "image/jpeg" ? "jpg" : mime.split("/")[1];
	return new File([new Uint8Array(bytes)], `reference.${ext}`, { type: mime });
}

export async function readReference(
	path: string,
	signal?: AbortSignal,
): Promise<ImageContent> {
	signal?.throwIfAborted();
	const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
	try {
		const stat = await handle.stat();
		if (!stat.isFile())
			throw new Error("RelayFast reference must be a local regular file");
		if (stat.size > maxBytes)
			throw new Error("RelayFast reference image exceeds 10 MiB");
		const buffer = Buffer.alloc(stat.size + 1);
		let length = 0;
		while (length < buffer.length) {
			signal?.throwIfAborted();
			const { bytesRead } = await handle.read(
				buffer,
				length,
				buffer.length - length,
				length,
			);
			if (!bytesRead) break;
			length += bytesRead;
		}
		if (length !== stat.size)
			throw new Error("RelayFast reference image changed during the read");
		const bytes = buffer.subarray(0, length);
		return {
			type: "image",
			mimeType: referenceMime(bytes),
			data: bytes.toString("base64"),
		};
	} finally {
		await handle.close();
	}
}
