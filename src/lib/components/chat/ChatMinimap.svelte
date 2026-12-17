<script lang="ts">
	import { getContext, onDestroy, onMount, tick } from 'svelte';
	import type { Writable } from 'svelte/store';
	import type { i18n as i18nType } from 'i18next';

	import { createMessagesList } from '$lib/utils';
	import Tooltip from '$lib/components/common/Tooltip.svelte';

	const i18n = getContext<Writable<i18nType>>('i18n');

	export let history: { messages?: Record<string, any>; currentId?: string | null } = {};
	export let messagesContainerId = 'messages-container';
	/** Renders the whole branch, so an older tick can be reached. */
	export let renderAll: () => Promise<void> = async () => {};
	/** Called before jumping, so the view stops following a streaming answer. */
	export let onNavigate: () => void = () => {};

	/**
	 * The map, not the rail.
	 *
	 * ChatOutline says what the conversation holds; this says where the reader
	 * stands in it — a viewport box over the marks, the marks coloured by what
	 * happened to them: an error, a compaction, an answer still streaming.
	 * Pinned to the left edge so the two never fight for the same side.
	 */

	type Mark = {
		id: string;
		role: string;
		/** Offset of the message within the scrollable content, in pixels. */
		top: number;
		error: boolean;
		compacted: boolean;
		streaming: boolean;
	};

	let metrics = { scrollTop: 0, scrollHeight: 0, clientHeight: 0 };
	let marks: Mark[] = [];
	let trackElement: HTMLElement | null = null;

	$: branch = createMessagesList(history, history?.currentId ?? null) ?? [];

	// The map earns its width only when there is somewhere to go: a
	// conversation that fits on screen has no position to report, and a
	// handful of messages needs no map at all.
	$: scrollable = metrics.scrollHeight - metrics.clientHeight > 80;
	$: visible = scrollable && branch.length >= 4;

	$: viewportTopPct = metrics.scrollHeight
		? (metrics.scrollTop / metrics.scrollHeight) * 100
		: 0;
	$: viewportHeightPct = metrics.scrollHeight
		? Math.max(2, (metrics.clientHeight / metrics.scrollHeight) * 100)
		: 100;

	const messageElement = (id: string) => document.getElementById(`message-${id}`);

	/**
	 * Measure the marks against the live geometry.
	 *
	 * Only rendered messages get a mark: the pane pages eight at a time, and
	 * a tick placed by guesswork for a message that is not in the document
	 * would be a lie about where that message sits. Scrolling up pages the
	 * older ones in, and the map grows with them.
	 */
	const measure = () => {
		const container = document.getElementById(messagesContainerId);
		if (!container) return;

		const { scrollTop, scrollHeight, clientHeight } = container;
		if (!scrollHeight) return;

		const containerTop = container.getBoundingClientRect().top;
		const currentId = history?.currentId ?? null;

		const next: Mark[] = [];
		for (const message of branch) {
			const element = messageElement(String(message?.id ?? ''));
			if (!element) continue;
			next.push({
				id: message.id,
				role: message.role ?? '',
				top: element.getBoundingClientRect().top - containerTop + scrollTop,
				error: Boolean(message.error),
				compacted: Boolean(message.contextSummary ?? message.context_summary),
				// The answer being written right now is the one that has not
				// finished, and it is the branch's leaf while it streams.
				streaming: !message.done && message.id === currentId
			});
		}

		marks = next;
		metrics = { scrollTop, scrollHeight, clientHeight };
	};

	let scheduled = 0;
	const scheduleMeasure = () => {
		cancelAnimationFrame(scheduled);
		scheduled = requestAnimationFrame(measure);
	};

	const onScroll = () => scheduleMeasure();

	let resizeObserver: ResizeObserver | null = null;
	let interval: ReturnType<typeof setInterval> | null = null;

	onMount(() => {
		const container = document.getElementById(messagesContainerId);
		container?.addEventListener('scroll', onScroll, { passive: true });
		window.addEventListener('resize', scheduleMeasure);

		// The pane changes size with the window and with the composer growing
		// under it; both move the viewport box.
		if (container && typeof ResizeObserver !== 'undefined') {
			resizeObserver = new ResizeObserver(scheduleMeasure);
			resizeObserver.observe(container);
		}

		// A streaming answer grows the content every frame without firing
		// scroll or resize, and the marks have to track it. Once a second is
		// enough for a map; the scroll listener covers the reader's own moves.
		interval = setInterval(measure, 1000);

		// Measure once the first content has been laid out, and again after
		// content-visibility has resolved the estimated message heights.
		scheduleMeasure();
		requestAnimationFrame(() => requestAnimationFrame(measure));

		return () => {
			cancelAnimationFrame(scheduled);
			container?.removeEventListener('scroll', onScroll);
			window.removeEventListener('resize', scheduleMeasure);
			resizeObserver?.disconnect();
			if (interval) clearInterval(interval);
		};
	});

	onDestroy(() => cancelAnimationFrame(scheduled));

	// Structural changes — a new message, a branch switch, a page loaded —
	// rebuild the marks. Deliberately keyed on the shape of the branch, not
	// its content: streaming mutates every message per frame and only the
	// interval needs to hear about that.
	$: branchLength = branch.length;
	$: currentId = history?.currentId ?? null;
	$: {
		void branchLength;
		void currentId;
		void tick().then(() => scheduleMeasure());
	}

	const describe = (mark: Mark): string => {
		const role =
			mark.role === 'user'
				? $i18n.t('You')
				: mark.role === 'assistant'
					? $i18n.t('Assistant')
					: mark.role === 'tool'
						? $i18n.t('Tool')
						: $i18n.t('Message');

		if (mark.error) return `${role} — ${$i18n.t('errored')}`;
		if (mark.compacted) return `${role} — ${$i18n.t('context was compacted here')}`;
		if (mark.streaming) return `${role} — ${$i18n.t('answering now')}`;
		return role;
	};

	const tickClass = (mark: Mark): string => {
		if (mark.error) return 'h-[9px] w-[3px] bg-red-500 dark:bg-red-400';
		if (mark.compacted) return 'h-[9px] w-[3px] bg-amber-400 dark:bg-amber-500/90';
		if (mark.streaming) return 'h-[9px] w-[3px] animate-pulse bg-emerald-500 dark:bg-emerald-400';
		return 'h-[6px] w-[3px] bg-gray-400/70 dark:bg-gray-500/80 group-hover:h-[9px] group-hover:bg-gray-500 dark:group-hover:bg-gray-400';
	};

	/**
	 * Seek the viewport under the pointer.
	 *
	 * The strip maps the whole scrollable content, so a point at fraction f
	 * of it is the point f of the way down the conversation; the viewport is
	 * centred on the pointer, which is where a reader expects the click to
	 * land.
	 */
	let dragging = false;

	const seekTo = (clientY: number) => {
		const container = document.getElementById(messagesContainerId);
		const track = trackElement;
		if (!container || !track) return;

		const rect = track.getBoundingClientRect();
		if (rect.height <= 0) return;

		const ratio = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
		const max = Math.max(0, container.scrollHeight - container.clientHeight);
		container.scrollTop = Math.min(max, Math.max(0, ratio * container.scrollHeight - container.clientHeight / 2));
	};

	const onPointerDown = (event: PointerEvent) => {
		if (event.button !== 0) return;
		dragging = true;
		onNavigate();
		trackElement?.setPointerCapture(event.pointerId);
		seekTo(event.clientY);
		event.preventDefault();
	};

	const onPointerMove = (event: PointerEvent) => {
		if (!dragging) return;
		seekTo(event.clientY);
	};

	const onPointerUp = (event: PointerEvent) => {
		dragging = false;
		trackElement?.releasePointerCapture(event.pointerId);
	};

	/**
	 * Jump to one of the marks.
	 *
	 * Older messages are paged in on scroll, so the target may not exist
	 * yet; the whole branch is rendered before the jump, the way the outline
	 * and the in-chat search do it.
	 */
	const goTo = async (mark: Mark) => {
		onNavigate();

		if (!messageElement(mark.id)) {
			await renderAll();
			await tick();
		}

		const element = messageElement(mark.id);
		if (!element) return;

		element.scrollIntoView({ behavior: 'smooth', block: 'center' });
		element.animate([{ backgroundColor: '#a5a5c544' }, { backgroundColor: 'transparent' }], {
			duration: 2200
		});
		scheduleMeasure();
	};

	const onTrackKeydown = (event: KeyboardEvent) => {
		const container = document.getElementById(messagesContainerId);
		if (!container) return;

		const step = container.clientHeight * 0.9;
		let top: number | null = null;

		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			top = container.scrollTop + (event.key === 'ArrowDown' ? 1 : -1) * (container.clientHeight * 0.15);
		} else if (event.key === 'PageDown' || event.key === 'PageUp') {
			top = container.scrollTop + (event.key === 'PageDown' ? 1 : -1) * step;
		} else if (event.key === 'Home') {
			top = 0;
		} else if (event.key === 'End') {
			top = container.scrollHeight;
		}

		if (top === null) return;
		event.preventDefault();
		onNavigate();
		container.scrollTo({
			top: Math.min(Math.max(0, top), container.scrollHeight - container.clientHeight),
			behavior: 'smooth'
		});
	};

	$: positionNow =
		metrics.scrollHeight - metrics.clientHeight > 0
			? Math.round((metrics.scrollTop / (metrics.scrollHeight - metrics.clientHeight)) * 100)
			: 0;
</script>

{#if visible}
	<!--
		A strip pinned to the edge rather than laid out beside the column: it
		reports on the conversation without taking width away from it. The
		track takes the pointer; everything around it ignores it.
	-->
	<div
		bind:this={trackElement}
		class="pointer-events-auto relative h-full w-1.5 cursor-pointer touch-none rounded-full bg-black/[0.04] select-none dark:bg-white/[0.06]"
		role="slider"
		aria-label={$i18n.t('Conversation position')}
		aria-orientation="vertical"
		aria-valuemin={0}
		aria-valuemax={100}
		aria-valuenow={positionNow}
		aria-valuetext={$i18n.t('{{percent}}% of the conversation', { percent: positionNow })}
		tabindex={0}
		on:pointerdown={onPointerDown}
		on:pointermove={onPointerMove}
		on:pointerup={onPointerUp}
		on:pointercancel={onPointerUp}
		on:keydown={onTrackKeydown}
	>
		<!--
			The viewport: where the reader stands. It tracks the scroll every
			frame, so it is the one part of the map that is never a moment
			stale.
		-->
		<div
			class="absolute inset-x-0 rounded-full border border-gray-400/30 bg-gray-400/20 dark:border-gray-400/20 dark:bg-white/10"
			style={`top: ${viewportTopPct}%; height: ${viewportHeightPct}%;`}
			aria-hidden="true"
		></div>

		{#each marks as mark (mark.id)}
			<Tooltip content={describe(mark)} placement="right">
				<button
					type="button"
					class="group absolute left-1/2 flex -translate-x-1/2 items-center justify-center rounded-sm p-1 focus:outline-hidden"
					style={`top: calc(${(mark.top / metrics.scrollHeight) * 100}% - 8px);`}
					aria-label={describe(mark)}
					on:click|stopPropagation={() => goTo(mark)}
				>
					<span class="block rounded-full {tickClass(mark)}"></span>
				</button>
			</Tooltip>
		{/each}
	</div>
{/if}