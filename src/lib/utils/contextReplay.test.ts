import { describe, expect, it } from 'vitest';
import { replayTurn } from './contextReplay';

const historyOf = (messages: Record<string, any>, currentId: string | null = null) => ({
	currentId,
	messages
});

const simpleChat = () =>
	historyOf(
		{
			u1: { id: 'u1', role: 'user', content: 'first question', parentId: null },
			a1: { id: 'a1', role: 'assistant', content: 'first answer', parentId: 'u1', done: true },
			u2: { id: 'u2', role: 'user', content: 'second question', parentId: 'a1' },
			a2: { id: 'a2', role: 'assistant', content: 'second answer', parentId: 'u2', done: true }
		},
		'a2'
	);

describe('replayTurn', () => {
	it('reports nothing for a turn the history does not hold', () => {
		expect(replayTurn(null, 'a1')).toBeNull();
		expect(replayTurn(undefined, 'a1')).toBeNull();
		expect(replayTurn(historyOf({}), 'a1')).toBeNull();
		expect(replayTurn(simpleChat(), 'nope')).toBeNull();
	});

	it('replays the request that preceded the reply', () => {
		const view = replayTurn(simpleChat(), 'a2')!;

		// The reply itself was not part of its own request.
		expect(view.sent.map((message) => message.id)).toEqual(['u1', 'a1', 'u2']);
		expect(view.folded).toEqual([]);
		expect(view.summary).toBeNull();
		expect(view.tokens).toBeGreaterThan(0);
	});

	it('keeps the answer out of both lists', () => {
		const view = replayTurn(simpleChat(), 'a1')!;
		const ids = [...view.sent, ...view.folded].map((message) => message.id);
		expect(ids).not.toContain('a1');
	});

	it('applies a summary checkpoint the way the request builder does', () => {
		// u2 carries the note: it and everything after it survive; the history
		// above it was folded into the note.
		const history = historyOf(
			{
				u1: { id: 'u1', role: 'user', content: 'early question', parentId: null },
				a1: {
					id: 'a1',
					role: 'assistant',
					content: 'early answer',
					parentId: 'u1',
					done: true,
					usage: { prompt_tokens: 100, completion_tokens: 10 }
				},
				u2: {
					id: 'u2',
					role: 'user',
					content: 'later question',
					parentId: 'a1',
					contextSummary: 'The user asked about X.',
					contextSummaryReplyId: 'a1'
				},
				a2: { id: 'a2', role: 'assistant', content: 'later answer', parentId: 'u2', done: true }
			},
			'a2'
		);

		const view = replayTurn(history, 'a2')!;

		expect(view.summary).toBe('The user asked about X.');
		// The checkpoint message starts the kept segment; the reply being
		// replayed is not part of its own request.
		expect(view.sent.map((message) => message.id)).toEqual(['u2']);
		expect(view.folded.map((message) => message.id)).toEqual(['u1', 'a1']);
	});

	it('counts usage the provider reported and says so', () => {
		const history = simpleChat();
		history.messages.a1.usage = { prompt_tokens: 400, completion_tokens: 20 };

		const view = replayTurn(history, 'a2')!;
		expect(view.tokensMeasured).toBe(true);
		// The reported prompt plus the estimate of what came after it.
		expect(view.tokens).toBeGreaterThanOrEqual(400);
	});

	it('walks the assistant turns of the branch for stepping', () => {
		const view = replayTurn(simpleChat(), 'a2')!;
		expect(view.turns.map((turn) => turn.id)).toEqual(['a1', 'a2']);
		expect(view.turnIndex).toBe(1);

		const earlier = replayTurn(simpleChat(), 'a1')!;
		expect(earlier.turnIndex).toBe(0);
	});

	it('leaves internal messages out of the turns', () => {
		const history = simpleChat();
		history.messages.a1.meta = { internal: true, type: 'subagent' };

		const view = replayTurn(history, 'a2')!;
		expect(view.turns.map((turn) => turn.id)).toEqual(['a2']);
		expect(view.turnIndex).toBe(0);
	});

	it('previews a long message down to a line', () => {
		const history = simpleChat();
		history.messages.u2.content = 'x'.repeat(600);

		const view = replayTurn(history, 'a2')!;
		const preview = view.sent.at(-1)!.preview;
		expect(preview.length).toBeLessThanOrEqual(230);
		expect(preview.endsWith('…')).toBe(true);
	});

	it('names the tools a message called when it has no text', () => {
		const history = simpleChat();
		history.messages.a1.content = '';
		history.messages.a1.tool_calls = [
			{ function: { name: 'web_search', arguments: '{}' } },
			{ function: { name: 'code_interpreter', arguments: '{}' } }
		];

		const view = replayTurn(history, 'a2')!;
		expect(view.sent.find((message) => message.id === 'a1')!.preview).toBe(
			'web_search, code_interpreter'
		);
	});

	it('labels a tool result that carries no text of its own', () => {
		const history = simpleChat();
		history.messages.u2 = {
			id: 'u2',
			role: 'tool',
			content: '',
			parentId: 'a1'
		};

		const view = replayTurn(history, 'a2')!;
		expect(view.sent.at(-1)!.preview).toBe('tool result');
	});

	it('joins the parts of a message that carries rich content', () => {
		const history = simpleChat();
		history.messages.u2.content = [
			{ type: 'text', text: 'look at ' },
			{ type: 'image_url', image_url: { url: 'data:image/png;base64,xxx' } },
			{ type: 'text', text: 'this' }
		];

		const view = replayTurn(history, 'a2')!;
		expect(view.sent.at(-1)!.preview).toContain('look at');
		expect(view.sent.at(-1)!.preview).toContain('this');
	});
});