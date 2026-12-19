// Purpose: Read and validate one bounded reference image for RelayFast edits.

import { Buffer } from "node:buffer";
import type { ImageContent } from "@earendil-works/pi-ai";
import { maxBytes, readMedia } from "./local-media.ts";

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
	const bytes = await readMedia(path, "reference image", signal);
	return {
		type: "image",
		mimeType: referenceMime(bytes),
		data: bytes.toString("base64"),
	};
}
