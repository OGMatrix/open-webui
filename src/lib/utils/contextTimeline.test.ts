import { describe, it, expect } from 'vitest';
import { buildContextTimeline, projectTurnsRemaining } from './contextTimeline';

const turn = (
	id: string,
	promptTokens: number,
	options: { cachedTokens?: number; completionTokens?: number } = {}
) => ({
	id,
	role: 'assistant',
	usage: {
		prompt_tokens: promptTokens,
		completion_tokens: options.completionTokens ?? 100,
		input_tokens_details: options.cachedTokens
			? { cached_tokens: options.cachedTokens }
			: undefined
	}
});

const user = (id: string) => ({ id, role: 'user', content: 'hi' });

describe('buildContextTimeline', () => {
	it('plots one point per measured assistant turn', () => {
		const timeline = buildContextTimeline([
			user('u1'),
			turn('a1', 1000),
			user('u2'),
			turn('a2', 1500),
			user('u3'),
			turn('a3', 2100)
		]);

		expect(timeline.points.map((p) => p.messageId)).toEqual(['a1', 'a2', 'a3']);
		expect(timeline.points.map((p) => p.tokens)).toEqual([1000, 1500, 2100]);
		expect(timeline.points.every((p) => p.exact)).toBe(true);
	});

	it('skips turns that measured nothing rather than interpolating', () => {
		const timeline = buildContextTimeline([
			turn('a1', 1000),
			{ id: 'a2', role: 'assistant', usage: null },
			turn('a3', 2200)
		]);

		expect(timeline.points.map((p) => p.messageId)).toEqual(['a1', 'a3']);
	});

	it('falls back to stream-collected prompt tokens', () => {
		const timeline = buildContextTimeline([
			{
				id: 'a1',
				role: 'assistant',
				generationStats: { promptTokens: 800, exact: false }
			}
		]);

		expect(timeline.points).toHaveLength(1);
		expect(timeline.points[0].tokens).toBe(800);
		expect(timeline.points[0].exact).toBe(false);
	});

	it('marks the point before a compaction as the end of its segment', () => {
		const timeline = buildContextTimeline([
			turn('a1', 1000),
			turn('a2', 2000),
			// The marker rides on a user message, as the summary is attached
			// to whatever message the fold landed above.
			{ id: 'u3', role: 'user', contextSummary: 'the note' },
			turn('a4', 1200),
			turn('a5', 1800)
		]);

		expect(timeline.points[1].compactedAfter).toBe(true);
		expect(timeline.points[0].compactedAfter).toBeUndefined();
	});

	it('marks a compaction recorded on the measured message itself', () => {
		const timeline = buildContextTimeline([
			turn('a1', 1000),
			{ id: 'a2', role: 'assistant', usage: { prompt_tokens: 500 }, contextSummary: 'note' }
		]);

		expect(timeline.points[1].compactedAfter).toBe(true);
	});

	it('averages growth only within the segment since the last compaction', () => {
		// Segment one climbs 1000/turn, segment two climbs 200/turn. The
		// projection must describe the current climb, not the average of both.
		const timeline = buildContextTimeline([
			turn('a1', 1000),
			turn('a2', 2000),
			turn('a3', 3000),
			{ id: 'u4', role: 'user', contextSummary: 'note' },
			turn('a5', 3100),
			turn('a6', 3300),
			turn('a7', 3500)
		]);

		expect(timeline.growthPerTurn).toBeCloseTo(200, 6);
	});

	it('reports no growth for a single point or a flat series', () => {
		expect(buildContextTimeline([turn('a1', 1000)]).growthPerTurn).toBeNull();

		const flat = buildContextTimeline([turn('a1', 1000), turn('a2', 1000)]);
		expect(flat.growthPerTurn).toBeNull();
	});

	it('ignores drops when averaging growth inside a segment', () => {
		// A drop within a segment is not growth; the average of the climbs
		// alone is what the projection should use.
		const timeline = buildContextTimeline([
			turn('a1', 1000),
			turn('a2', 1600),
			turn('a3', 1200),
			turn('a4', 1800)
		]);

		// Deltas: +600, -400 (ignored), +600 -> average 600.
		expect(timeline.growthPerTurn).toBeCloseTo(600, 6);
	});

	it('returns an empty timeline for an empty chat', () => {
		const timeline = buildContextTimeline([]);
		expect(timeline.points).toHaveLength(0);
		expect(timeline.growthPerTurn).toBeNull();
	});

	it('keeps each turn\'s own usage on the point', () => {
		const timeline = buildContextTimeline([turn('a1', 1000, { cachedTokens: 800 })]);
		expect(timeline.points[0].usage?.cachedTokens).toBe(800);
	});
});

describe('projectTurnsRemaining', () => {
	it('projects whole turns from the remaining room', () => {
		expect(projectTurnsRemaining(1000, 250, 2000)).toBe(4);
		// 999 leaves 1001 room: still four whole turns at 250.
		expect(projectTurnsRemaining(999, 250, 2000)).toBe(4);
	});

	it('never reports fewer than one turn while there is room', () => {
		expect(projectTurnsRemaining(1990, 250, 2000)).toBe(1);
	});

	it('reports zero when already at or past the line', () => {
		expect(projectTurnsRemaining(2000, 250, 2000)).toBe(0);
		expect(projectTurnsRemaining(2500, 250, 2000)).toBe(0);
	});

	it('reports null without growth, a limit, or either', () => {
		expect(projectTurnsRemaining(1000, null, 2000)).toBeNull();
		expect(projectTurnsRemaining(1000, 250, null)).toBeNull();
		expect(projectTurnsRemaining(1000, 250, 0)).toBeNull();
	});
});
