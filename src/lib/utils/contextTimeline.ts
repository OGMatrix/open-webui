/**
 * The shape of a chat's context over its whole life, not just its present.
 *
 * The ring on the composer answers "how full is it now". It cannot answer
 * "how did it get here": which turns were expensive, where the last
 * compaction dropped the line, whether the conversation is climbing towards
 * the window faster than it should. Every assistant turn that reported usage
 * carries the prompt size it was sent -- the context as the provider saw it
 * at that moment -- so the whole history of the fill is already on the
 * client. This module turns it into a series, and the series into a
 * projection.
 */

import { extractTurnUsage, type TurnUsage } from './tokenUsage';

export type TimelinePoint = {
	/** The assistant message this turn belongs to. */
	messageId: string;
	/**
	 * Context tokens the provider was sent for this turn. For a turn that
	 * ran several provider calls (a tool loop), this is the largest prompt
	 * of the run, which is the moment the window was fullest.
	 */
	tokens: number;
	/** True when the count came from the provider rather than an estimate. */
	exact: boolean;
	/** The turn's own usage, when it reported any. */
	usage: TurnUsage | null;
	/**
	 * A compaction happened between the previous point and this one, so the
	 * line drops here instead of continuing to climb.
	 */
	compactedAfter?: boolean;
};

export type ContextTimeline = {
	/** One point per measured turn, oldest first. */
	points: TimelinePoint[];
	/**
	 * Average tokens added per turn over the most recent turns of the current
	 * segment -- the stretch since the last compaction. Null when there is
	 * not enough to go on.
	 */
	growthPerTurn: number | null;
	/** How many turns the growth average was taken over. */
	growthWindow: number;
};

type MessageLike = {
	id?: string;
	role?: string;
	usage?: unknown;
	info?: { usage?: unknown };
	generationStats?: {
		promptTokens?: number;
		exact?: boolean;
		tokens?: number;
	} | null;
	contextSummary?: string | null;
	context_summary?: string | null;
	[key: string]: unknown;
};

/**
 * The few most recent deltas whose average predicts the next turns best.
 *
 * One delta is noise -- a long answer and a short one differ by an order of
 * magnitude -- and the whole series is stale weight: what the chat cost at
 * turn two says little about turn twenty. Four is enough to smooth the
 * noise while still turning over quickly enough to follow a conversation
 * that is accelerating.
 */
const GROWTH_WINDOW = 4;

/**
 * A delta smaller than this per turn is flat, and a flat line projects to
 * "never", which is better said by showing no projection at all.
 */
const MIN_GROWTH_PER_TURN = 16;

const hasCompaction = (message: MessageLike | null | undefined): boolean =>
	Boolean(message?.contextSummary ?? message?.context_summary);

/**
 * The prompt size for one assistant turn, or null when nothing states it.
 *
 * The provider's own figure is preferred. A turn whose usage never landed
 * (cancelled mid-stream, a provider that reports nothing) can still fall
 * back to the stats the stream collected, which carry the prompt tokens
 * when the final usage payload was seen and nothing otherwise.
 */
const turnTokens = (message: MessageLike): { tokens: number; exact: boolean } | null => {
	const usage = extractTurnUsage(message.usage ?? message.info?.usage);
	if (usage && usage.promptTokens > 0) {
		return { tokens: usage.promptTokens, exact: true };
	}

	const stats = message.generationStats;
	if (stats?.promptTokens && stats.promptTokens > 0) {
		return { tokens: stats.promptTokens, exact: Boolean(stats.exact) };
	}

	return null;
};

/**
 * Builds the timeline from the messages of one branch, oldest first.
 *
 * Turns without a measured prompt are skipped rather than interpolated:
 * the series is a record of what was measured, and a invented point in the
 * middle of it would be read as a measurement.
 */
export const buildContextTimeline = (
	messages: MessageLike[] | null | undefined
): ContextTimeline => {
	const points: TimelinePoint[] = [];

	for (const message of messages ?? []) {
		if (message?.role === 'assistant') {
			const measured = turnTokens(message);
			if (measured) {
				points.push({
					messageId: message.id ?? '',
					tokens: measured.tokens,
					exact: measured.exact,
					usage: extractTurnUsage(message.usage ?? message.info?.usage),
					compactedAfter: undefined
				});
			}
		}

		// The marker can sit on any message -- the summary is attached to the
		// message the note replaced history above -- so it is checked for
		// every message walked, not only the ones that measure.
		if (hasCompaction(message)) {
			// The most recent point is the last of its segment: everything
			// measured after this marker is post-compaction.
			const last = points[points.length - 1];
			if (last) {
				last.compactedAfter = true;
			}
			// A compaction before any point was measured leaves no mark to
			// set; the series simply starts inside the new segment.
		}
	}

	return { points, growthPerTurn: growthOf(points), growthWindow: GROWTH_WINDOW };
};

/**
 * The average climb per turn over the most recent turns of the last segment.
 *
 * The last segment is the one since the most recent compaction: a compaction
 * resets the window, and averaging across the drop would report the sum of
 * two unrelated climbs as one rate.
 */
const growthOf = (points: TimelinePoint[]): number | null => {
	// Index of the first point of the current segment.
	let start = 0;
	for (let i = points.length - 1; i >= 0; i -= 1) {
		if (points[i].compactedAfter) {
			start = i + 1;
			break;
		}
	}

	const segment = points.slice(start);
	if (segment.length < 2) {
		return null;
	}

	const deltas: number[] = [];
	for (let i = 1; i < segment.length; i += 1) {
		const delta = segment[i].tokens - segment[i - 1].tokens;
		// A drop inside a segment is not growth; it means a measurement or a
		// pruning the series cannot explain, and averaging it in would drag
		// the projection towards zero.
		if (delta > 0) {
			deltas.push(delta);
		}
	}

	if (deltas.length === 0) {
		return null;
	}

	const recent = deltas.slice(-GROWTH_WINDOW);
	const average = recent.reduce((sum, value) => sum + value, 0) / recent.length;
	return average >= MIN_GROWTH_PER_TURN ? average : null;
};

/**
 * How many more turns fit before the window is full, or null when there is
 * nothing to project from.
 *
 * The growth is the recent average, so this is "at the pace the last few
 * turns kept" -- a projection, not a promise, and labelled as one wherever
 * it is shown.
 */
export const projectTurnsRemaining = (
	currentTokens: number,
	growthPerTurn: number | null,
	limit: number | null | undefined
): number | null => {
	if (
		!growthPerTurn ||
		growthPerTurn <= 0 ||
		typeof limit !== 'number' ||
		!Number.isFinite(limit) ||
		limit <= 0
	) {
		return null;
	}

	const room = limit - currentTokens;
	if (room <= 0) {
		// Already at or past the line: zero turns left, not a negative one.
		return 0;
	}

	return Math.max(1, Math.floor(room / growthPerTurn));
};