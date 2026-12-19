// Purpose: Bound RelayFast media response bodies during download.

import { Buffer } from "node:buffer";

export async function readBytes(
	response: Response,
	limit: number,
): Promise<Buffer> {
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
			throw new Error("RelayFast response exceeded the output limit");
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks, length);
}
