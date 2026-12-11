// Purpose: Pick and refresh RelayFast models through Pi's command UI.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { DEFAULT_IMAGE, saveImageModel } from "./config.ts";
import { pickImage } from "./model-picker.ts";

export function registerCommands(
	pi: ExtensionAPI,
	dir: string,
	provider: string,
	getDefault: () => string | undefined,
	setDefault: (id: string | undefined) => void,
	getImageIds: () => string[],
): void {
	pi.registerCommand("relayfast", {
		description:
			"Choose the default image model or refresh the RelayFast catalog",
		getArgumentCompletions: (prefix) => {
			const choices = ["refresh", "reset", ...getImageIds()];
			return choices
				.filter((id) => id.toLowerCase().includes(prefix.toLowerCase()))
				.map((id) => ({ value: id, label: id }));
		},
		async handler(args, ctx) {
			const action = args.trim();
			const refresh = async (force: boolean) => {
				if (process.env.PI_OFFLINE !== undefined) {
					ctx.ui.notify(
						"RelayFast refresh unavailable in offline mode",
						"warning",
					);
					return false;
				}
				try {
					const result = await ctx.modelRegistry.refresh({
						providers: [provider],
						force,
						signal: AbortSignal.timeout(6_000),
					});
					const error = result.errors.get(provider);
					if (error || result.aborted) {
						ctx.ui.notify(
							error?.message ?? "RelayFast catalog refresh timed out",
							"warning",
						);
						return false;
					}
					if (!ctx.modelRegistry.getProviderAuthStatus(provider).configured) {
						ctx.ui.notify(
							`RelayFast key missing. Run /login and choose ${provider}.`,
							"warning",
						);
						return false;
					}
					return true;
				} catch (error) {
					ctx.ui.notify(
						error instanceof Error ? error.message : "RelayFast refresh failed",
						"error",
					);
					return false;
				}
			};
			if (action === "refresh") {
				if (await refresh(true)) {
					const chat = ctx.modelRegistry.getModelsOfType(
						"chat",
						provider,
					).length;
					ctx.ui.notify(
						`RelayFast catalog: ${chat} chat, ${getImageIds().length} image models`,
						"info",
					);
				}
				return;
			}
			if (!getImageIds().length && action !== "reset") await refresh(false);
			const ids = [...new Set(getImageIds())].sort();
			const current = getDefault() ?? DEFAULT_IMAGE;
			let choice: string | undefined = action;
			if (!choice) {
				if (!ids.length) {
					ctx.ui.notify("No RelayFast image models available", "warning");
					return;
				}
				choice = await pickImage(ctx, current, ids);
			}
			if (!choice) return;
			if (choice !== "reset" && !ids.includes(choice)) {
				ctx.ui.notify(
					`Unknown or unavailable RelayFast image model: ${choice}`,
					"warning",
				);
				return;
			}
			const next = choice === "reset" ? undefined : choice;
			await saveImageModel(dir, next);
			setDefault(next);
			ctx.ui.notify(
				`RelayFast default image model: ${next ?? DEFAULT_IMAGE}`,
				"info",
			);
		},
	});
}
