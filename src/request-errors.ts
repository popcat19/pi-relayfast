// Purpose: Explain RelayFast failures without retrying billable requests.

export function relayError(
	response: Response,
	body?: Record<string, unknown>,
): Error {
	const candidate = body?.error;
	const error =
		candidate && typeof candidate === "object"
			? (candidate as Record<string, unknown>)
			: undefined;
	const code =
		typeof error?.code === "string" && /^[\w-]+$/.test(error.code)
			? error.code
			: undefined;
	const requestId = response.headers.get("x-request-id");
	const retryAfter = response.headers.get("retry-after");
	const context = [
		`HTTP ${response.status}`,
		code,
		requestId && `request ${requestId}`,
		retryAfter && `Retry-After: ${retryAfter}`,
	]
		.filter(Boolean)
		.join(", ");
	const message =
		typeof error?.message === "string"
			? error.message.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 300)
			: undefined;
	let hint: string | undefined;
	if (response.status === 401)
		hint = "Check the RelayFast key or sign in again with /login.";
	else if (
		code === "model_not_found" ||
		code === "model_not_on_source" ||
		code === "source_disabled"
	)
		hint =
			"Refresh with /relayfast refresh, then check the model and RelayFast routing.";
	else if (
		code === "insufficient_user_quota" ||
		code === "pre_consume_token_quota_failed"
	)
		hint = "Check the RelayFast balance and key spending limit.";
	else if (response.status === 429 || response.status === 503 || retryAfter)
		hint = "Wait before trying again.";
	return new Error(
		[`RelayFast (${context})${message ? `: ${message}` : "."}`, hint]
			.filter(Boolean)
			.join(" "),
	);
}
