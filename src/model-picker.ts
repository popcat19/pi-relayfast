// Purpose: Provide a searchable default image picker with Pi's TUI components.

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	Container,
	Input,
	SelectList,
	Text,
	fuzzyFilter,
} from "@earendil-works/pi-tui";

export function pickImage(
	ctx: ExtensionContext,
	current: string,
	ids: string[],
): Promise<string | undefined> {
	const title = `RelayFast default image model · ${current}${ids.includes(current) ? "" : " (unavailable)"}`;
	const ordered = ids.includes(current)
		? [current, ...ids.filter((id) => id !== current)]
		: ids;
	if (ctx.mode !== "tui")
		return ctx.ui.select(title, ordered, { timeout: 60_000 });
	return ctx.ui.custom<string | undefined>(
		(tui, theme, keys, done) => {
			const input = new Input({
				placeholder: "Filter image models",
				placeholderStyle: (text) => theme.fg("muted", text),
			});
			const container = new Container();
			container.addChild(new Text(theme.fg("accent", theme.bold(title)), 1, 1));
			container.addChild(input);
			const rows = new Container();
			container.addChild(rows);
			container.addChild(
				new Text(
					theme.fg(
						"muted",
						"Type to filter · ↑↓ navigate · Enter select · Esc cancel",
					),
					1,
					1,
				),
			);
			let list: SelectList;
			const buildList = () => {
				const ids = fuzzyFilter(ordered, input.getValue(), (id) => id);
				list = new SelectList(
					ids.map((id) => ({
						value: id,
						label: id,
						description: id === current ? "current" : undefined,
					})),
					9,
					{
						selectedPrefix: (text) => theme.fg("accent", text),
						selectedText: (text) => theme.fg("accent", text),
						description: (text) => theme.fg("muted", text),
						scrollInfo: (text) => theme.fg("muted", text),
						noMatch: () => theme.fg("muted", "  No matching image models"),
					},
				);
				list.onSelect = (item) => done(item.value);
				list.onCancel = () => done(undefined);
				rows.clear();
				rows.addChild(list);
			};
			buildList();
			const timer = setTimeout(() => done(undefined), 60_000);
			return {
				get focused() {
					return input.focused;
				},
				set focused(value: boolean) {
					input.focused = value;
				},
				render: (width: number) => container.render(width),
				invalidate: () => container.invalidate(),
				dispose: () => clearTimeout(timer),
				handleInput(data: string) {
					if (keys.matches(data, "tui.select.cancel")) {
						done(undefined);
						return;
					}
					if (
						keys.matches(data, "tui.select.up") ||
						keys.matches(data, "tui.select.down") ||
						keys.matches(data, "tui.select.pageUp") ||
						keys.matches(data, "tui.select.pageDown") ||
						keys.matches(data, "tui.select.confirm")
					) {
						list.handleInput(data);
					} else {
						const before = input.getValue();
						input.handleInput(data);
						if (input.getValue() !== before) buildList();
					}
					tui.requestRender();
				},
			};
		},
		{
			blocked: {
				kind: "question",
				message: "Choose the RelayFast default image model",
			},
		},
	);
}
