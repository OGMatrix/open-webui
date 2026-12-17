import { encode } from 'html-entities';
import { isMachine } from '$lib/utils/machines';
import { getDispatchedVisualizationPreviews } from '$lib/utils/visualizations/dispatch';
import { agentView, terminalView, type AgentView } from './agentViews';
import { DEFAULT_STEP_LAYOUT, groupToolBursts, type StepLayout } from '$lib/utils/stepLayout';

export type OutputContentPart = {
	type?: string;
	text?: unknown;
	[key: string]: unknown;
};

export type OutputItem = {
	type?: string;
	id?: string;
	call_id?: string;
	name?: string;
	display_label?: string;
	display_labels?: { running?: string; completed?: string };
	status?: string;
	hidden?: boolean;
	tool_id?: string;
	tool_type?: string;
	tool_targets?: Record<string, { tool_id: string; tool_type: string }>;
	arguments?: unknown;
	content?: OutputContentPart[];
	summary?: OutputContentPart[] | string;
	output?: OutputContentPart[];
	files?: unknown;
	embeds?: unknown;
	code?: string;
	lang?: string;
	duration?: number | string | null;
	/** When the call started and ended, ms or s epoch depending on the writer. */
	started_at?: number | null;
	ended_at?: number | null;
	action?: Record<string, unknown>;
	actions?: Array<Record<string, unknown>>;
	queries?: unknown[];
	[key: string]: unknown;
};

export type OutputDetailToken = {
	summary: string;
	text: string;
	view?: AgentView | null;
	attributes: {
		type: string;
		id?: string;
		name?: string;
		tool_id?: string;
		method?: string;
		display_label?: string;
		running_label?: string;
		done?: string;
		duration?: string;
		arguments?: string;
		files?: string;
		embeds?: string;
		output?: string;
		status?: string;
		/**
		 * The receipt: how long the call took, and roughly what it cost the
		 * context. Both optional -- a call still running has neither yet, and
		 * a provider that reports no timing has the first never.
		 */
		durationSeconds?: string;
		/** Tokens the result added to the context, estimated from its size. */
		contextTokens?: string;
		/** Tokens the arguments cost as generated output, estimated. */
		argumentTokens?: string;
	};
};

export type OutputDisplayItem =
	| { type: 'visualization'; id: string; call: OutputItem; result?: OutputItem }
	| {
			type: 'message';
			id: string;
			text: string;
	  }
	| {
			type: 'image';
			id: string;
			src: string;
	  }
	| {
			type: 'detail_single';
			id: string;
			token: OutputDetailToken;
	  }
	| {
			type: 'detail_group';
			id: string;
			tokens: OutputDetailToken[];
	  }
	| {
			type: 'file';
			id: string;
			item: Record<string, unknown>;
	  }
	| {
			type: 'resource';
			id: string;
			item: { type: string; id: string; name: string };
	  }
	| {
			type: 'context_compaction';
			id: string;
			summary: string;
			status?: 'in_progress' | 'failed';
	  }
	| {
			type: 'steps';
			id: string;
			items: OutputDisplayItem[];
	  };

type ResponseStreamEvent = {
	type?: string;
	item_id?: string;
	output_index?: number;
	content_index?: number;
	summary_index?: number;
	item?: OutputItem;
	part?: OutputContentPart;
	delta?: unknown;
	text?: unknown;
	arguments?: unknown;
	response?: {
		output?: OutputItem[];
		[key: string]: unknown;
	};
	[key: string]: unknown;
};

/**
 * A message folded into a run of tool calls.
 *
 * Carried as a detail token so the group can hold it in order, with a type the
 * group's own counting does not recognise -- it is not a tool call and must not
 * be counted as one.
 */
export const NOTE_DETAIL_TYPE = 'note';

/**
 * Whether a step is a tool at work -- a call, or a code run -- rather than a
 * thought or a note. Bursts of these fold together when tool grouping is on;
 * a thought or a note ends the burst.
 */
export const isToolStepToken = (token: OutputDetailToken): boolean =>
	token.attributes?.type === 'tool_calls' || token.attributes?.type === 'code_interpreter';

const GROUPABLE_OUTPUT_TYPES = new Set([
	'reasoning',
	'function_call',
	'open_webui:code_interpreter',
	'web_search_call',
	'file_search_call',
	'computer_call'
]);

/**
 * A rough token count from text size, the same chars-per-token the stream
 * stats use. The receipt is an estimate and says so; a real tokenizer per
 * tool result would cost more than the number is worth.
 */
const estimateTextTokens = (text: string): number =>
	text ? Math.max(1, Math.round(text.length / 4)) : 0;

/** The call's own duration in seconds, when the backend stamped one. */
const stampedDuration = (item: OutputItem): number | null => {
	const duration = item.duration;
	if (typeof duration === 'string') {
		const parsed = Number(duration);
		return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
	}
	return typeof duration === 'number' && Number.isFinite(duration) && duration >= 0
		? duration
		: null;
};

const OPENAI_TOOL_NAMES: Record<string, string> = {
	web_search_call: 'Web Search',
	file_search_call: 'File Search',
	computer_call: 'Computer Use'
};

function getTextFromParts(parts: OutputContentPart[] = []): string {
	return parts
		.map((part) => {
			if (part?.text === undefined || part?.text === null) {
				return '';
			}
			return typeof part.text === 'string' ? part.text : String(part.text);
		})
		.join('');
}

function stringifyAttribute(value: unknown): string {
	if (value === undefined || value === null) {
		return '';
	}
	if (typeof value === 'string') {
		return value;
	}
	try {
		return JSON.stringify(value);
	} catch {
		return String(value);
	}
}

function isDoneStatus(status?: string): boolean {
	return status === 'completed' || status === 'failed' || status === 'incomplete';
}

function getMessageText(item: OutputItem): string {
	return getTextFromParts(item.content ?? []);
}

function getReasoningText(item: OutputItem): string {
	const summary = Array.isArray(item.summary) && item.summary.length ? item.summary : null;
	return getTextFromParts(summary ?? item.content ?? []);
}

export function getToolResultText(item?: OutputItem): string {
	return (item?.output ?? [])
		.filter((part) => part?.type !== 'input_image')
		.map((part) => {
			if (part?.text === undefined || part?.text === null) {
				return '';
			}
			return typeof part.text === 'string' ? part.text : String(part.text);
		})
		.join('');
}

function parseJSONStringValue(value: unknown): unknown {
	if (typeof value !== 'string') {
		return value;
	}

	let parsed: unknown = value.trim();
	while (typeof parsed === 'string') {
		try {
			parsed = JSON.parse(parsed);
		} catch {
			break;
		}
	}
	return parsed;
}

function getInlineFileFromToolOutput(callItem?: OutputItem, resultItem?: OutputItem) {
	if (!callItem || !resultItem || callItem.name !== 'display_file') {
		return null;
	}

	const args = parseJSONStringValue(callItem.arguments) as Record<string, unknown>;
	if (!args || typeof args !== 'object') {
		return null;
	}

	const result = parseJSONStringValue(getToolResultText(resultItem)) as Record<string, unknown>;
	if (result && result.machine_selector === undefined && result.terminal_selector !== undefined) {
		result.machine_selector = result.terminal_selector; // saved before the rename
	}
	const isMachineFile = result?.source === 'open_terminal' && !!result.machine_selector;
	const isOpenWebUIFile = result?.source === 'open_webui';
	if (
		!result ||
		typeof result !== 'object' ||
		result.type !== 'file' ||
		!result.path ||
		result.exists === false ||
		!(isMachineFile || isOpenWebUIFile)
	) {
		return null;
	}

	return result.page === undefined && args.page !== undefined
		? { ...result, page: args.page }
		: result;
}

const RESOURCE_TOOLS: Record<string, string> = {
	manage_note: 'note',
	manage_canvas: 'canvas',
	manage_artifact: 'artifact'
};

/** The note, canvas or artifact a tool call created, changed or deleted. */
function getResourceFromToolOutput(callItem?: OutputItem, resultItem?: OutputItem) {
	const type = RESOURCE_TOOLS[callItem?.name ?? ''];
	if (!type) return null;

	const args = parseJSONStringValue(callItem?.arguments) as Record<string, unknown> | null;
	const result = parseJSONStringValue(getToolResultText(resultItem)) as Record<
		string,
		unknown
	> | null;
	const method = String(args?.method ?? '');
	if (
		!['create', 'update', 'delete'].includes(method) ||
		result?.status !== 'success' ||
		!result.id
	) {
		return null;
	}
	return {
		deleted: method === 'delete',
		item: { type, id: String(result.id), name: String(result.title ?? '') }
	};
}

/** The method a manage_ tool was called with. */
function getToolMethod(item: OutputItem): string | undefined {
	if (!item.name?.startsWith('manage_')) return undefined;
	const args = parseJSONStringValue(item.arguments);
	// Arguments still streaming in are not valid JSON yet, but the method comes first.
	const method =
		typeof args === 'string'
			? /^\{\s*"method"\s*:\s*"(\w+)"/.exec(args)?.[1]
			: (args as Record<string, unknown> | null | undefined)?.method;
	return typeof method === 'string' ? method : undefined;
}

export function buildToolCallToken(
	item: OutputItem,
	toolOutputByCallId: Record<string, OutputItem>
) {
	const callId = item.call_id ?? item.id ?? '';
	const resultItem = toolOutputByCallId[callId];
	const status = String(item.status ?? '');
	const isPending = status === 'pending';
	const isDone = !!resultItem || status === 'failed' || status === 'incomplete';
	const isExecuting = !isDone && status === 'completed';
	let name = item.name ?? '';
	if (name === 'delegate_task') {
		try {
			const args =
				typeof item.arguments === 'string'
					? JSON.parse(item.arguments || '{}')
					: (item.arguments ?? {});
			name = String(args.title || args.task || 'Subagent').slice(0, 60);
		} catch {
			name = 'Subagent';
		}
	}

	const text = getToolResultText(resultItem);

	// The receipt. The duration is the backend's own measurement of the call;
	// the token figures are estimates of what the call put into and took out
	// of the conversation -- the result feeds the next prompt, the arguments
	// were generated -- and only once the call has finished.
	const durationSeconds = isDone ? stampedDuration(item) : null;
	const argumentText =
		typeof item.arguments === 'string'
			? item.arguments
			: item.arguments == null
				? ''
				: JSON.stringify(item.arguments);
	const contextTokens = isDone && text ? estimateTextTokens(text) : null;
	const argumentTokens = isDone && argumentText ? estimateTextTokens(argumentText) : null;

	return {
		summary: isPending
			? 'Tool Approval Needed'
			: isDone
				? 'Tool Executed'
				: isExecuting
					? 'Executing...'
					: 'Preparing...',
		text,
		view: agentView(item, text) ?? terminalView(item, text),
		attributes: {
			type: 'tool_calls',
			id: callId,
			name,
			// Only server-set builtin and machine ids get fixed labels; a user tool may share a name.
			tool_id: item.tool_type === 'builtin' || isMachine(item.tool_type) ? item.tool_id : undefined,
			method: getToolMethod(item),
			running_label:
				typeof item.display_labels?.running === 'string' ? item.display_labels.running : '',
			display_label:
				typeof item.display_labels?.completed === 'string'
					? item.display_labels.completed
					: typeof item.display_label === 'string'
						? item.display_label
						: '',
			done: isDone ? 'true' : 'false',
			status,
			durationSeconds: durationSeconds !== null ? String(durationSeconds) : undefined,
			contextTokens: contextTokens !== null ? String(contextTokens) : undefined,
			argumentTokens: argumentTokens !== null ? String(argumentTokens) : undefined,
			// ToolCallDisplay HTML-decodes these, like legacy <details> attributes.
			arguments: encode(stringifyAttribute(item.arguments ?? '')),
			files: encode(stringifyAttribute(resultItem?.files)),
			embeds: encode(stringifyAttribute(resultItem?.embeds))
		}
	};
}

function buildReasoningToken(item: OutputItem, isLastItem: boolean, messageDone: boolean) {
	const duration = item.duration ?? '';
	const isDone =
		messageDone || isDoneStatus(item.status) || item.duration !== undefined || !isLastItem;
	const reasoningText = getReasoningText(item);
	if (isDone && !reasoningText.trim()) {
		return null;
	}
	const text = reasoningText
		.split('\n')
		.map((line) => (line.startsWith('>') ? line : `> ${line}`))
		.join('\n');

	return {
		summary: isDone ? `Thought for ${duration || 0} seconds` : 'Thinking...',
		text,
		attributes: {
			type: 'reasoning',
			done: isDone ? 'true' : 'false',
			duration: String(duration)
		}
	};
}

function buildCodeInterpreterToken(item: OutputItem, isLastItem: boolean, messageDone: boolean) {
	const duration = item.duration ?? '';
	const isDone =
		messageDone || isDoneStatus(item.status) || item.duration !== undefined || !isLastItem;
	const code = item.code ?? '';
	const lang = item.lang ?? 'python';

	return {
		summary: isDone ? 'Analyzed' : 'Analyzing...',
		text: code ? `\`\`\`${lang}\n${code}\n\`\`\`` : '',
		attributes: {
			type: 'code_interpreter',
			done: isDone ? 'true' : 'false',
			duration: String(duration),
			output: stringifyAttribute(item.output)
		}
	};
}

function getOpenAIToolSummary(item: OutputItem): string {
	if (item.type === 'web_search_call') {
		const action = item.action ?? {};
		const actionType = action.type;
		if (actionType === 'search') {
			const queries = Array.isArray(action.queries) ? action.queries : [];
			const query = typeof action.query === 'string' ? action.query : '';
			return queries.length ? `Search: ${queries.join(', ')}` : query ? `Search: ${query}` : '';
		}
		if (actionType === 'open_page' && typeof action.url === 'string') {
			return `Open page: ${action.url}`;
		}
		if (actionType === 'find_in_page' && typeof action.pattern === 'string') {
			return `Find in page: ${action.pattern}`;
		}
	}

	if (item.type === 'file_search_call') {
		const queries = item.queries ?? [];
		return queries.length ? `Queries: ${queries.join(', ')}` : '';
	}

	if (item.type === 'computer_call') {
		if (item.action?.type) {
			return `Action: ${item.action.type}`;
		}
		if (Array.isArray(item.actions) && item.actions.length) {
			return `Actions: ${item.actions.map((action) => action.type ?? '?').join(', ')}`;
		}
	}

	return '';
}

function buildOpenAIToolToken(item: OutputItem, isLastItem: boolean, messageDone: boolean) {
	const isDone = messageDone || isDoneStatus(item.status) || !isLastItem;
	return {
		summary: isDone ? 'Tool Executed' : 'Executing...',
		text: getOpenAIToolSummary(item),
		attributes: {
			type: 'tool_calls',
			id: item.id ?? '',
			name: OPENAI_TOOL_NAMES[item.type ?? ''] ?? item.type ?? '',
			done: isDone ? 'true' : 'false',
			arguments: ''
		}
	};
}

function buildDetailToken(
	item: OutputItem,
	isLastItem: boolean,
	toolOutputByCallId: Record<string, OutputItem>,
	messageDone: boolean
): OutputDetailToken | null {
	if (item.type === 'function_call') {
		return buildToolCallToken(item, toolOutputByCallId);
	}
	if (item.type === 'reasoning') {
		return buildReasoningToken(item, isLastItem, messageDone);
	}
	if (item.type === 'open_webui:code_interpreter') {
		return buildCodeInterpreterToken(item, isLastItem, messageDone);
	}
	if (item.type && OPENAI_TOOL_NAMES[item.type]) {
		return buildOpenAIToolToken(item, isLastItem, messageDone);
	}
	return null;
}

export function isHiddenToolCall(item: OutputItem): boolean {
	return (
		item.type === 'function_call' &&
		item.hidden === true &&
		!['pending', 'queued', 'requires_approval'].includes(item.status ?? '')
	);
}

/**
 * Tool calls and their outputs by call id, so a detail token can find what
 * came back for it, and a hidden call can hide its output too.
 */
function indexToolCalls(output: OutputItem[]): {
	toolOutputByCallId: Record<string, OutputItem>;
	toolCallByCallId: Record<string, OutputItem>;
} {
	const toolOutputByCallId: Record<string, OutputItem> = {};
	const toolCallByCallId: Record<string, OutputItem> = {};
	// Shown after the group of calls that made them, and once per reply: where each was last changed.
	const currentResources: OutputDisplayItem[] = [];
	const latestResources = new Map<string, OutputDisplayItem>();

	for (const item of output) {
		if (item?.type === 'function_call_output' && item.call_id) {
			toolOutputByCallId[item.call_id] = item;
		} else if (item?.type === 'function_call' && (item.call_id || item.id)) {
			toolCallByCallId[item.call_id ?? item.id ?? ''] = item;
		}
	}

	return { toolOutputByCallId, toolCallByCallId };
}

/** A visualization a tool dispatched mid-run, shown where it was dispatched. */
const visualizationPreviewItem = (call: OutputItem): OutputDisplayItem => ({
	type: 'visualization',
	id: `visualization:${call.call_id}`,
	call
});

/** A render_visualization call, with its output when that has arrived. */
const visualizationCallItem = (
	item: OutputItem,
	callId: string,
	toolOutputByCallId: Record<string, OutputItem>
): OutputDisplayItem => ({
	type: 'visualization',
	id: `visualization:${callId}`,
	call: item,
	result: toolOutputByCallId[callId]
});

/** The summary a compaction left behind, with its status while it is unsettled. */
const contextCompactionItem = (item: OutputItem, index: number): OutputDisplayItem => ({
	type: 'context_compaction',
	id: item.id ?? `context-compaction-${index}`,
	summary: typeof item.summary === 'string' ? item.summary : '',
	status: item.status === 'in_progress' || item.status === 'failed' ? item.status : undefined
});

/** A generated image, as a data URL whether the provider sent one or not. */
const imageGenerationItem = (item: OutputItem, result: string, index: number): OutputDisplayItem => ({
	type: 'image',
	id: item.id ?? `image-${index}`,
	src: result.startsWith('data:') ? result : `data:image/${item.output_format || 'png'};base64,${result}`
});

export function buildOutputDisplayItems(
	output: OutputItem[] = [],
	// A finished message can have nothing still in progress, whatever the last
	// item's status says.
	messageDone = false,
	layout: StepLayout = DEFAULT_STEP_LAYOUT
): OutputDisplayItem[] {
	if (layout.inline) {
		return buildInlineDisplayItems(output, messageDone, layout.groupTools);
	}

	const displayItems: OutputDisplayItem[] = [];
	const currentDetailTokens: OutputDetailToken[] = [];
	const { toolOutputByCallId, toolCallByCallId } = indexToolCalls(output);

	/**
	 * Messages seen since the last tool call, not yet placed.
	 *
	 * A message with more tool activity after it was written while working, and
	 * folds into the run; a message after the last one is the answer, and stays
	 * out. Deciding that needs to wait until the next item arrives, which is
	 * what these are waiting for.
	 */
	const pendingMessages: { id: string; text: string }[] = [];

	const emitPendingMessages = () => {
		for (const message of pendingMessages) {
			displayItems.push({ type: 'message', ...message });
		}
		pendingMessages.length = 0;
	};

	const flushDetails = () => {
		// Counted rather than measured by array length: the array also holds
		// folded-in notes, and a group of one detail is a heading with nothing
		// under it.
		const detailCount = currentDetailTokens.filter(
			(token) => token.attributes?.type !== NOTE_DETAIL_TYPE
		).length;

		if (detailCount > 1) {
			displayItems.push({
				type: 'detail_group',
				id: `detail-group-${displayItems.length}`,
				tokens: [...currentDetailTokens]
			});
		} else if (currentDetailTokens.length === 1) {
			displayItems.push({
				type: 'detail_single',
				id: `detail-${displayItems.length}`,
				token: currentDetailTokens[0]
			});
		}
		currentDetailTokens.length = 0;
		displayItems.push(...currentResources.splice(0));
	};

	/** Details first, then anything that was waiting behind them. */
	const flushAll = () => {
		flushDetails();
		emitPendingMessages();
	};

	output.forEach((item, index) => {
		if (!item) {
			return;
		}

		for (const call of getDispatchedVisualizationPreviews(item)) {
			flushDetails();
			displayItems.push(visualizationPreviewItem(call));
		}

		if (isHiddenToolCall(item)) {
			return;
		}

		if (item.type === 'function_call_output') {
			const call = toolCallByCallId[item.call_id ?? ''];
			if (call && isHiddenToolCall(call)) return;
			const inlineFile = getInlineFileFromToolOutput(call, item);
			if (inlineFile) {
				flushAll();
				displayItems.push({
					type: 'file',
					id: item.id ?? `file-${index}`,
					item: inlineFile
				});
			}
			const resource = getResourceFromToolOutput(call, item);
			if (resource) {
				const key = `${resource.item.type}:${resource.item.id}`;
				if (resource.deleted) {
					latestResources.delete(key);
				} else {
					const displayItem: OutputDisplayItem = {
						type: 'resource',
						id: `resource:${item.call_id}`,
						item: resource.item
					};
					currentResources.push(displayItem);
					latestResources.set(key, displayItem);
				}
			}
			return;
		}

		if (
			item.type === 'function_call' &&
			item.name === 'ask_user' &&
			(item.status === 'pending' || item.status === 'in_progress')
		) {
			return;
		}

		if (
			item.type === 'function_call' &&
			item.tool_type === 'builtin' &&
			item.tool_id === 'builtin:render_visualization' &&
			(item.call_id || item.id)
		) {
			flushDetails();
			displayItems.push(visualizationCallItem(item, item.call_id ?? item.id!, toolOutputByCallId));
			return;
		}

		if (item.type && GROUPABLE_OUTPUT_TYPES.has(item.type)) {
			const token = buildDetailToken(
				item,
				index === output.length - 1,
				toolOutputByCallId,
				messageDone
			);
			if (token) {
				if (currentDetailTokens.length === 0) {
					// Nothing to fold into yet: anything waiting came before the
					// run rather than between its calls.
					emitPendingMessages();
				} else {
					for (const message of pendingMessages) {
						currentDetailTokens.push({
							summary: '',
							text: message.text,
							attributes: { type: NOTE_DETAIL_TYPE, id: message.id }
						});
					}
					pendingMessages.length = 0;
				}
				currentDetailTokens.push(token);
			}
			return;
		}

		if (item.type === 'open_webui:context_compaction') {
			flushDetails();
			displayItems.push(contextCompactionItem(item, index));
			return;
		}

		if (item.type === 'message') {
			const text = getMessageText(item);
			if (text.trim()) {
				pendingMessages.push({ id: item.id ?? `message-${index}`, text });
			}
			return;
		}

		if (item.type === 'image_generation_call') {
			if (typeof item.result === 'string' && item.result) {
				flushDetails();
				displayItems.push(imageGenerationItem(item, item.result, index));
			}
			return;
		}

		const fallbackText = getMessageText(item);
		if (fallbackText.trim()) {
			pendingMessages.push({ id: item.id ?? `output-${index}`, text: fallbackText });
		}
	});

	flushAll();

	const resources = new Set(latestResources.values());
	const shownItems = displayItems.filter((item) => item.type !== 'resource' || resources.has(item));

	// Providers can reuse item ids across tool-call rounds.
	const seenIds = new Set<string>();
	shownItems.forEach((displayItem, index) => {
		if (seenIds.has(displayItem.id)) {
			displayItem.id = `${displayItem.id}-${index}`;
		}
		seenIds.add(displayItem.id);
	});

	return shownItems;
}

/**
 * Every step on its own line, in the order it happened; see utils/stepLayout.
 *
 * The same items the folded layout produces, never gathered into a run: a step
 * is a `detail_single`, a message is a `message` where it was written, a file
 * is a `file`. With `groupTools`, bursts of back-to-back tool steps come back as
 * `detail_group`s holding only those steps, keyed by their first step so a
 * burst that grows while streaming keeps its row.
 */
function buildInlineDisplayItems(
	output: OutputItem[],
	messageDone: boolean,
	groupTools: boolean
): OutputDisplayItem[] {
	const displayItems: OutputDisplayItem[] = [];
	const { toolOutputByCallId, toolCallByCallId } = indexToolCalls(output);

	output.forEach((item, index) => {
		if (!item) {
			return;
		}

		for (const call of getDispatchedVisualizationPreviews(item)) {
			displayItems.push(visualizationPreviewItem(call));
		}

		if (isHiddenToolCall(item)) {
			return;
		}

		if (item.type === 'function_call_output') {
			const call = toolCallByCallId[item.call_id ?? ''];
			if (call && isHiddenToolCall(call)) return;
			const inlineFile = getInlineFileFromToolOutput(call, item);
			if (inlineFile) {
				displayItems.push({ type: 'file', id: item.id ?? `file-${index}`, item: inlineFile });
			}
			return;
		}

		if (
			item.type === 'function_call' &&
			item.name === 'ask_user' &&
			(item.status === 'pending' || item.status === 'in_progress')
		) {
			return;
		}

		if (
			item.type === 'function_call' &&
			item.tool_type === 'builtin' &&
			item.tool_id === 'builtin:render_visualization' &&
			(item.call_id || item.id)
		) {
			displayItems.push(visualizationCallItem(item, item.call_id ?? item.id!, toolOutputByCallId));
			return;
		}

		if (item.type && GROUPABLE_OUTPUT_TYPES.has(item.type)) {
			const token = buildDetailToken(
				item,
				index === output.length - 1,
				toolOutputByCallId,
				messageDone
			);
			if (token) {
				displayItems.push({ type: 'detail_single', id: `detail-${index}`, token });
			}
			return;
		}

		if (item.type === 'open_webui:context_compaction') {
			displayItems.push(contextCompactionItem(item, index));
			return;
		}

		if (item.type === 'image_generation_call') {
			if (typeof item.result === 'string' && item.result) {
				displayItems.push(imageGenerationItem(item, item.result, index));
			}
			return;
		}

		const text = getMessageText(item);
		if (text.trim()) {
			displayItems.push({
				type: 'message',
				id: item.id ?? `${item.type === 'message' ? 'message' : 'output'}-${index}`,
				text
			});
		}
	});

	// Providers can reuse item ids across tool-call rounds.
	const seenIds = new Set<string>();
	displayItems.forEach((displayItem, index) => {
		if (seenIds.has(displayItem.id)) {
			displayItem.id = `${displayItem.id}-${index}`;
		}
		seenIds.add(displayItem.id);
	});

	if (!groupTools) {
		return displayItems;
	}

	return groupToolBursts(
		displayItems,
		(displayItem) => displayItem.type === 'detail_single' && isToolStepToken(displayItem.token)
	).map((part): OutputDisplayItem => {
		if (part.kind === 'single') {
			return part.item;
		}
		const steps = part.items.filter(
			(displayItem): displayItem is Extract<OutputDisplayItem, { type: 'detail_single' }> =>
				displayItem.type === 'detail_single'
		);
		return {
			type: 'detail_group',
			id: `tool-group-${steps[0].id}`,
			tokens: steps.map((step) => step.token)
		};
	});
}

// Folds a reply's work into one row so only the text after its last tool call stays open,
// while streaming and after. Anything the user must still see or act on keeps the reply unfolded.
export function foldOutputSteps(displayItems: OutputDisplayItem[]): OutputDisplayItem[] {
	let answerStart = displayItems.length;
	while (answerStart > 0 && displayItems[answerStart - 1].type === 'message') {
		answerStart--;
	}

	// What the reply made stays in view below the folded work.
	const work = displayItems.slice(0, answerStart);
	const resources = work.filter((item) => item.type === 'resource');
	const steps = work.filter((item) => item.type !== 'resource');
	const tokens = steps.flatMap((item) =>
		item.type === 'detail_group' ? item.tokens : item.type === 'detail_single' ? [item.token] : []
	);
	if (
		!steps.every((item) =>
			['message', 'detail_single', 'detail_group', 'context_compaction'].includes(item.type)
		) ||
		!tokens.some((token) => token.attributes.type === 'tool_calls') ||
		tokens.some((token) =>
			['pending', 'queued', 'requires_approval'].includes(token.attributes.status ?? '')
		)
	) {
		return displayItems;
	}

	return [
		{ type: 'steps', id: 'steps', items: steps },
		...resources,
		...displayItems.slice(answerStart)
	];
}

export function getOutputText(output?: OutputItem[] | null): string {
	return (output ?? [])
		.filter((item) => item?.type === 'message')
		.map(getMessageText)
		.filter((text) => text.trim())
		.join('\n');
}

/**
 * Every piece of text the model generated, reasoning included.
 *
 * getOutputText() deliberately returns only the visible message text, which is
 * what belongs in message.content. This is for measuring how much the model
 * actually produced, where reasoning tokens count just as much as the answer.
 */
export function getGeneratedText(output?: OutputItem[] | null): string {
	return (output ?? [])
		.map((item) => {
			if (item?.type === 'message') {
				return getMessageText(item);
			}
			if (item?.type === 'reasoning') {
				return getReasoningText(item);
			}
			return '';
		})
		.filter((text) => text)
		.join('\n');
}

function appendDelta(current: unknown, delta: unknown): unknown {
	if (typeof current === 'string' || typeof delta === 'string') {
		return `${current ?? ''}${delta ?? ''}`;
	}
	if (
		current &&
		delta &&
		typeof current === 'object' &&
		typeof delta === 'object' &&
		!Array.isArray(current) &&
		!Array.isArray(delta)
	) {
		return { ...(current as Record<string, unknown>), ...(delta as Record<string, unknown>) };
	}
	return delta ?? current ?? '';
}

function ensureOutputItem(
	output: OutputItem[],
	outputIndex: number,
	fallback?: OutputItem
): OutputItem {
	while (output.length <= outputIndex) {
		// Only the addressed slot gets the event's item;
		// filler slots must not reuse its id
		const item =
			output.length === outputIndex && fallback
				? { ...fallback }
				: { type: 'message', status: 'in_progress', role: 'assistant', content: [] };
		output.push(item);
	}
	output[outputIndex] = { ...output[outputIndex] };
	return output[outputIndex];
}

function ensurePart(parts: OutputContentPart[], index: number, fallback?: OutputContentPart) {
	while (parts.length <= index) {
		parts.push(fallback ?? { type: 'output_text', text: '' });
	}
	parts[index] = { ...parts[index] };
	return parts[index];
}

function setPart(
	parts: OutputContentPart[],
	index: number,
	part: OutputContentPart,
	fallback?: OutputContentPart
): void {
	// Assigning past the end leaves a hole that later spreads turn into undefined parts.
	ensurePart(parts, index, fallback);
	parts[index] = part;
}

function findOutputItemIndex(output: OutputItem[], item: OutputItem): number {
	return output.findIndex(
		(existing) =>
			(!!item.id && existing?.id === item.id) ||
			(!!item.call_id && existing?.type === item.type && existing?.call_id === item.call_id)
	);
}

function responseEventUpdatesOutputItem(eventType: string): boolean {
	return (
		eventType === 'response.content_part.added' ||
		eventType === 'response.reasoning_summary_part.added' ||
		eventType.endsWith('.delta') ||
		eventType.endsWith('.done')
	);
}

export function applyResponseStreamEvent(
	output: OutputItem[] = [],
	event: ResponseStreamEvent
): OutputItem[] {
	const eventType = event?.type ?? '';
	if (!eventType.startsWith('response.')) {
		return output;
	}

	if (eventType === 'response.completed') {
		if (!event.response?.output?.length) return output;

		// Completion covers one provider response, not the earlier tool-call rounds.
		const nextOutput = [...output];
		for (const item of event.response.output) {
			const index = findOutputItemIndex(nextOutput, item);
			if (index >= 0) {
				nextOutput[index] = item;
			} else {
				nextOutput.push(item);
			}
		}
		return nextOutput;
	}

	const nextOutput = [...output];
	const eventItemIndex = event.item_id
		? nextOutput.findIndex((item) => item?.id === event.item_id || item?.call_id === event.item_id)
		: -1;
	const outputIndex =
		eventItemIndex >= 0 ? eventItemIndex : (event.output_index ?? Math.max(output.length - 1, 0));

	if (eventType === 'response.output_item.added') {
		if (!event.item) {
			return output;
		}
		const item = { ...event.item };
		const existingIndex = findOutputItemIndex(nextOutput, item);
		if (existingIndex >= 0) {
			nextOutput[existingIndex] = item;
		} else if (outputIndex < nextOutput.length) {
			nextOutput.splice(outputIndex, 0, item);
		} else {
			nextOutput.push(item);
		}
		return nextOutput;
	}

	if (eventType === 'response.output_item.done') {
		if (!event.item) {
			return output;
		}
		const item = { ...event.item };
		const existingIndex = findOutputItemIndex(nextOutput, item);
		if (existingIndex >= 0) {
			nextOutput[existingIndex] = item;
		} else if (outputIndex < nextOutput.length) {
			nextOutput[outputIndex] = item;
		} else {
			nextOutput.push(item);
		}
		return nextOutput;
	}

	if (!responseEventUpdatesOutputItem(eventType)) {
		return output;
	}

	const item = ensureOutputItem(nextOutput, outputIndex, {
		id: event.item_id,
		type: eventType.includes('reasoning')
			? 'reasoning'
			: eventType.includes('function_call')
				? 'function_call'
				: 'message',
		status: 'in_progress',
		role: 'assistant',
		content: []
	});

	if (eventType === 'response.content_part.added') {
		if (item.type === 'reasoning' || !event.part) {
			return nextOutput;
		}
		item.content = [...(item.content ?? [])];
		setPart(item.content, event.content_index ?? item.content.length, { ...event.part });
		return nextOutput;
	}

	if (eventType === 'response.reasoning_summary_part.added') {
		if (!event.part) {
			return nextOutput;
		}
		item.summary = Array.isArray(item.summary) ? [...item.summary] : [];
		const summaryIndex = event.summary_index ?? item.summary.length;
		setPart(item.summary, summaryIndex, { ...event.part }, { type: 'summary_text', text: '' });
		return nextOutput;
	}

	if (eventType.endsWith('.delta')) {
		const deltaType = eventType.split('.')[1];
		if (deltaType === 'function_call_arguments') {
			item.arguments = appendDelta(item.arguments ?? '', event.delta);
			return nextOutput;
		}

		if (deltaType === 'reasoning_summary_text') {
			const summaryIndex = event.summary_index ?? 0;
			item.summary = Array.isArray(item.summary) ? [...item.summary] : [];
			const part = ensurePart(item.summary, summaryIndex, { type: 'summary_text', text: '' });
			part.text = appendDelta(part.text ?? '', event.delta);
			return nextOutput;
		}

		if (item.type === 'open_webui:code_interpreter') {
			item.code = `${item.code ?? ''}${event.delta ?? ''}`;
			return nextOutput;
		}

		const key = deltaType === 'output_text' || deltaType === 'reasoning_text' ? 'text' : deltaType;
		item.content = [...(item.content ?? [])];
		const part = ensurePart(item.content, event.content_index ?? 0);
		part[key] = appendDelta(part[key], event.delta);
		return nextOutput;
	}

	if (eventType.endsWith('.done')) {
		const typeName = eventType.split('.')[1];
		if (typeName === 'content_part' && event.part) {
			item.content = [...(item.content ?? [])];
			const contentIndex = event.content_index ?? Math.max(item.content.length - 1, 0);
			setPart(item.content, contentIndex, { ...event.part });
		} else if (typeName === 'function_call_arguments' && event.arguments !== undefined) {
			item.arguments = event.arguments;
		} else if (
			(typeName === 'output_text' || typeName === 'text' || typeName === 'reasoning_text') &&
			event.text !== undefined
		) {
			item.content = [...(item.content ?? [])];
			const part = ensurePart(item.content, event.content_index ?? 0);
			part.text = event.text;
		}
	}

	return nextOutput;
}

export function replaceOutputMessageText(
	output: OutputItem[] = [],
	oldContent: string,
	newContent: string
): OutputItem[] {
	if (!oldContent) {
		return output;
	}

	let replaced = false;
	const nextOutput = output.map((item) => {
		if (replaced || item?.type !== 'message' || !Array.isArray(item.content)) {
			return item;
		}

		const partIndex = item.content.findIndex(
			(part) => typeof part?.text === 'string' && part.text.includes(oldContent)
		);
		if (partIndex === -1) {
			return item;
		}

		replaced = true;
		const nextContent = [...item.content];
		const part = nextContent[partIndex];
		nextContent[partIndex] = {
			...part,
			text: (part.text as string).replace(oldContent, () => newContent)
		};

		return {
			...item,
			content: nextContent
		};
	});

	return replaced ? nextOutput : output;
}

export function setOutputText(output: OutputItem[], text: string): OutputItem[] {
	if (text === getOutputText(output)) {
		return output;
	}

	const lastMessage = output.filter((item) => item?.type === 'message').at(-1);
	if (!lastMessage) {
		return [
			...output,
			{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }
		];
	}

	return output.map((item) =>
		item?.type === 'message'
			? { ...item, content: item === lastMessage ? [{ type: 'output_text', text }] : [] }
			: item
	);
}

function parseToolArguments(args: unknown): Record<string, unknown> {
	if (!args) {
		return {};
	}
	let value = args;
	while (typeof value === 'string') {
		try {
			value = JSON.parse(value);
		} catch {
			break;
		}
	}
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

export function getPendingAskUserFromMessage<T extends { role?: string; output?: unknown }>(
	message: T
) {
	if (message?.role !== 'assistant' || !Array.isArray(message.output)) {
		return null;
	}

	const call = message.output.find(
		(item: OutputItem) =>
			item?.type === 'function_call' &&
			item?.name === 'ask_user' &&
			item?.status === 'pending' &&
			(item?.call_id || item?.id)
	);

	if (call) {
		return { message, call, args: parseToolArguments(call.arguments) };
	}

	return null;
}
