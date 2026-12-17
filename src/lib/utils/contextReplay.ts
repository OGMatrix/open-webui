/**
 * What the model actually saw on a given turn.
 *
 * Compaction makes the request drift away from the chat the user reads: early
 * messages get folded into a note, usage gets stripped from everything before
 * the fold, and neither change is visible anywhere unless you know to look.
 * This reconstructs the request for any turn the way the backend builds it —
 * the same checkpoint slicing `applyLatestSummaryCheckpoint` mirrors from
 * `context_compaction.py`, the same estimator the panel counts with — so the
 * viewer shows what a turn was answered from, not what the chat happens to
 * hold.
 *
 * The folded messages are never deleted; compaction only changes how requests
 * are built. The viewer says so, because the difference between a compaction
 * and an amnesia is the whole point of showing it.
 */
import { createMessagesList, isInternalMessage } from '$lib/utils';
import {
	applyLatestSummaryCheckpoint,
	estimateMessagesTokens,
	estimateRequestTokens,
	type ContextMessage
} from './contextUsage';

/** How much of a message the viewer carries as a preview. */
const PREVIEW_CHARS = 220;

export type ReplayMessage = {
	id: string;
	role: string;
	preview: string;
	/** Estimated size of this message, the same way the panel estimates one. */
	tokens: number;
};

export type ReplayView = {
	/** The turn being replayed. */
	messageId: string;
	/** The request as the backend would have built it, oldest first. */
	sent: ReplayMessage[];
	/** The note that replaced everything before the checkpoint, if any. */
	summary: string | null;
	/** Folded away — still in the chat, no longer shown to the model. */
	folded: ReplayMessage[];
	/** Context size at this turn, counted the way the panel counts it. */
	tokens: number;
	/** Whether some turn of this branch reported its usage at all. */
	tokensMeasured: boolean;
	/** The assistant turns of this branch, oldest first. */
	turns: { id: string; index: number }[];
	/** Where the replayed turn sits in that list, -1 when it is not one. */
	turnIndex: number;
};

const contentText = (message: any): string => {
	const content = message?.content;
	if (typeof content === 'string') {
		return content;
	}
	if (Array.isArray(content)) {
		return content
			.map((item) => (typeof item === 'string' ? item : (item?.text ?? item?.content ?? '')))
			.filter(Boolean)
			.join(' ');
	}
	return '';
};

const toReplayMessage = (message: any): ReplayMessage => {
	let preview = contentText(message).trim();
	if (!preview) {
		// A message with no text still said something: the names of the tools it
		// called, or the fact that a tool answered it.
		const toolCalls = message?.tool_calls ?? [];
		if (toolCalls.length) {
			preview = toolCalls
				.map((call: any) => call?.function?.name ?? 'tool')
				.filter(Boolean)
				.join(', ');
		} else if (message?.role === 'tool') {
			preview = 'tool result';
		}
	}
	preview = preview.replace(/\s+/g, ' ');
	if (preview.length > PREVIEW_CHARS) {
		preview = `${preview.slice(0, PREVIEW_CHARS).trimEnd()}…`;
	}
	return {
		id: message?.id ?? '',
		role: message?.role ?? 'unknown',
		preview,
		tokens: estimateMessagesTokens([message])
	};
};

/**
 * Reconstructs the request behind one turn. Null when the turn is not in the
 * history — a branch the chat has not loaded cannot be replayed from it.
 */
export const replayTurn = (
	history: { currentId?: string | null; messages?: Record<string, any> } | null | undefined,
	messageId: string,
	systemPrompt = ''
): ReplayView | null => {
	if (!history?.messages || !history.messages[messageId]) {
		return null;
	}

	const branch = createMessagesList(history, messageId) as any[];
	const [sent, summary] = applyLatestSummaryCheckpoint(branch as ContextMessage[]);

	/*
	 * The reply being replayed is not part of its own request: it had not been
	 * written when the request went out. It is kept out of the sent list and
	 * out of the folded list — it is neither, it is the answer — while the
	 * checkpoint slicing above still runs over the whole branch, so a fold
	 * recorded inside the reply's own output is found the way the backend
	 * finds it.
	 */
	const sentForDisplay = sent.filter((message) => message.id !== messageId);
	const sentIds = new Set(sent.map((message) => message.id));
	const folded = branch.filter((message) => message.id !== messageId && !sentIds.has(message.id));

	// The turns worth stepping through: the assistant replies of this branch.
	// Internal messages — subagent, timer, background starts — are context the
	// model saw but not turns a person took.
	const turns: { id: string; index: number }[] = [];
	branch.forEach((message, index) => {
		if (message?.role === 'assistant' && !isInternalMessage(message)) {
			turns.push({ id: message.id, index });
		}
	});

	return {
		messageId,
		sent: sentForDisplay.map(toReplayMessage),
		summary: summary || null,
		folded: folded.map(toReplayMessage),
		/*
		 * The request that produced this reply, counted the way the panel
		 * counts a request: the branch without the reply itself, with the
		 * checkpoint applied. The reply's own usage would count the answer as
		 * though the model had to read it before writing it.
		 */
		tokens: estimateRequestTokens(branch.slice(0, -1) as ContextMessage[], systemPrompt),
		tokensMeasured: branch.some((message) => Boolean(message?.usage ?? message?.info?.usage)),
		turns,
		turnIndex: turns.findIndex((turn) => turn.id === messageId)
	};
};