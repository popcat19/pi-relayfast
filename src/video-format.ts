// Purpose: Identify supported video containers and check for a video track.

import type { Buffer } from "node:buffer";

// Audio-only MP4 files also carry ftyp. Check the handler type inside moov/trak/mdia.
function videoHandler(
	bytes: Buffer,
	start: number,
	end: number,
	depth = 0,
): boolean {
	const path = ["moov", "trak", "mdia", "hdlr"];
	while (start + 8 <= end) {
		let size = bytes.readUInt32BE(start);
		const type = bytes.toString("latin1", start + 4, start + 8);
		let payload = start + 8;
		if (size === 1) {
			if (payload + 8 > end) return false;
			size = Number(bytes.readBigUInt64BE(payload));
			payload += 8;
		} else if (size === 0) size = end - start;
		const next = start + size;
		if (next < payload || next > end) return false;
		if (type === path[depth]) {
			if (type === "hdlr") {
				if (
					payload + 12 <= next &&
					bytes.toString("latin1", payload + 8, payload + 12) === "vide"
				)
					return true;
			} else if (videoHandler(bytes, payload, next, depth + 1)) return true;
		}
		start = next;
	}
	return false;
}

export function videoMime(bytes: Buffer): string {
	if (
		bytes.length >= 16 &&
		bytes.toString("latin1", 4, 8) === "ftyp" &&
		videoHandler(bytes, 0, bytes.length)
	) {
		const brand = bytes.toString("latin1", 8, 12);
		if (brand === "qt  ") return "video/quicktime";
		if (/^(?:iso[m2-9]|mp4[12]|avc1|M4V |dash|MSNV)$/.test(brand))
			return "video/mp4";
	}
	if (
		bytes.length >= 16 &&
		bytes.readUInt32BE(0) === 0x1a45dfa3 &&
		bytes.subarray(0, 256).includes("webm") &&
		/V_(?:VP8|VP9|AV1)/.test(bytes.subarray(0, 65536).toString("latin1"))
	)
		return "video/webm";
	throw new Error(
		"RelayFast video requires an MP4, WebM, or MOV file with a video track",
	);
}
