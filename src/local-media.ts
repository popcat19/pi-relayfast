// Purpose: Read bounded local files for RelayFast media uploads.

import { Buffer } from "node:buffer";
import { constants } from "node:fs";
import { open } from "node:fs/promises";

export const maxBytes = 10 * 1024 * 1024;

export async function readMedia(
	path: string,
	label: string,
	signal?: AbortSignal,
): Promise<Buffer> {
	signal?.throwIfAborted();
	const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
	try {
		const stat = await handle.stat();
		if (!stat.isFile())
			throw new Error(`RelayFast ${label} must be a local regular file`);
		if (stat.size > maxBytes)
			throw new Error(`RelayFast ${label} exceeds 10 MiB`);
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
			throw new Error(`RelayFast ${label} changed during the read`);
		return buffer.subarray(0, length);
	} finally {
		await handle.close();
	}
}
