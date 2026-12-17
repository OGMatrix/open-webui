<script lang="ts">
	import { getContext } from 'svelte';
	import type { Writable } from 'svelte/store';
	import type { i18n as i18nType } from 'i18next';

	import { formatTokenCount } from '$lib/utils/tokenUsage';
	import { projectTurnsRemaining, type ContextTimeline } from '$lib/utils/contextTimeline';

	const i18n = getContext<Writable<i18nType>>('i18n');

	/**
	 * How the context window filled across the whole chat.
	 *
	 * The ring shows now; this shows the story: the climb of each measured
	 * turn, the drop where a compaction folded the history, and the two lines
	 * that matter -- where compaction fires, and where the window ends.
	 */
	export let timeline: ContextTimeline | null = null;
	/** Size of the window, when known. */
	export let threshold: number | null = null;
	/** Tokens in the window right now. */
	export let currentTokens = 0;
	/** Where compaction fires, when it is switched on. */
	export let compactAt: number | null = null;

	$: points = timeline?.points ?? [];
	$: visible = points.length >= 2;

	// Geometry. The viewBox is wide and short; strokes carry
	// vector-effect so they do not scale with it.
	const W = 300;
	const H = 44;
	const PAD_X = 4;
	const PAD_TOP = 4;
	const PAD_BOTTOM = 6;

	// The scale covers the taller of the window and the tallest turn, with a
	// breath above so the top line is never the edge of the drawing.
	$: tallest = Math.max(
		threshold ?? 0,
		compactAt ?? 0,
		...points.map((p) => p.tokens),
		1
	);
	$: maxY = tallest * 1.08;

	const xAt = (index: number) =>
		points.length > 1
			? PAD_X + (index / (points.length - 1)) * (W - PAD_X * 2)
			: W / 2;
	const yAt = (tokens: number) => H - PAD_BOTTOM - (tokens / maxY) * (H - PAD_TOP - PAD_BOTTOM);

	$: linePath = points
		.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(2)},${yAt(p.tokens).toFixed(2)}`)
		.join('');
	$: areaPath =
		points.length > 1
			? `${linePath}L${xAt(points.length - 1).toFixed(2)},${H - PAD_BOTTOM}L${PAD_X},${
					H - PAD_BOTTOM
			}Z`
			: '';

	// Vertical marks where a compaction ended a segment: the line drops after
	// these, and the drop is the most informative thing in the picture.
	$: compactionXs = points
		.map((p, i) => (p.compactedAfter ? xAt(i) : null))
		.filter((x): x is number => x !== null);

	$: windowY = threshold && threshold > 0 ? yAt(threshold) : null;
	$: compactionY = compactAt && compactAt > 0 ? yAt(compactAt) : null;

	$: last = points[points.length - 1] ?? null;
	$: lastX = last ? xAt(points.length - 1) : 0;
	$: lastY = last ? yAt(last.tokens) : 0;

	// The projection, in the one line the strip can afford. Compaction first
	// when it is on: that is the line this chat will actually meet, and the
	// window beyond it is a number this fork's own machinery intends to never
	// reach.
	$: projected = projectTurnsRemaining(currentTokens, timeline?.growthPerTurn ?? null, compactAt);
	$: projectedWall =
		projected === null
			? projectTurnsRemaining(currentTokens, timeline?.growthPerTurn ?? null, threshold)
			: null;

	$: caption =
		projected !== null
			? $i18n.t('≈ {{count}} more turns until compaction', { count: projected })
			: projectedWall !== null
				? $i18n.t('≈ {{count}} more turns to the window', { count: projectedWall })
				: timeline?.growthPerTurn
					? $i18n.t('growing about {{tokens}} tokens a turn', {
							tokens: formatTokenCount(timeline.growthPerTurn)
						})
					: '';

	$: ariaLabel = $i18n.t('Context across {{count}} turns', { count: points.length });
</script>

{#if visible}
	<div class="mt-2">
		<div
			class="mb-0.5 text-[0.625rem] font-medium tracking-wide text-gray-400 uppercase dark:text-gray-600"
		>
			{$i18n.t('This chat')}
		</div>

		<svg
			viewBox="0 0 {W} {H}"
			class="block w-full text-gray-400 dark:text-gray-500"
			preserveAspectRatio="none"
			role="img"
			aria-label={ariaLabel}
		>
			<!-- Where the window ends, and where compaction fires. -->
			{#if windowY !== null}
				<line
					x1="0"
					x2={W}
					y1={windowY}
					y2={windowY}
					class="stroke-red-400/60 dark:stroke-red-400/50"
					stroke-width="1"
					stroke-dasharray="3 3"
					vector-effect="non-scaling-stroke"
				/>
			{/if}
			{#if compactionY !== null && (windowY === null || compactionY < windowY)}
				<line
					x1="0"
					x2={W}
					y1={compactionY}
					y2={compactionY}
					class="stroke-amber-400/60 dark:stroke-amber-400/50"
					stroke-width="1"
					stroke-dasharray="1.5 2.5"
					vector-effect="non-scaling-stroke"
				/>
			{/if}

			<!-- The fill under the line: the area the window has taken. -->
			<path d={areaPath} class="fill-current opacity-10" />

			<!-- The climb itself, turn to turn. -->
			<path
				d={linePath}
				fill="none"
				class="stroke-current"
				stroke-width="1.5"
				stroke-linejoin="round"
				stroke-linecap="round"
				vector-effect="non-scaling-stroke"
			/>

			<!-- Compactions: where the line was folded back down. -->
			{#each compactionXs as x (x)}
				<line
					x1={x}
					x2={x}
					y1="0"
					y2={H}
					class="stroke-amber-500/70 dark:stroke-amber-400/60"
					stroke-width="1"
					vector-effect="non-scaling-stroke"
				/>
			{/each}

			<!-- Where it is now. -->
			<circle cx={lastX} cy={lastY} r="2.4" class="fill-current" />
		</svg>

		{#if caption}
			<div class="mt-0.5 text-[0.625rem] text-gray-400 dark:text-gray-600">
				{caption}
			</div>
		{/if}
	</div>
{/if}