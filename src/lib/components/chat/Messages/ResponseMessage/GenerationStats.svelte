<script lang="ts">
	import { getContext, onDestroy } from 'svelte';
	import type { Writable } from 'svelte/store';
	import type { i18n as i18nType } from 'i18next';

	import Tooltip from '$lib/components/common/Tooltip.svelte';
	import {
		formatGenerationDuration,
		formatTokensPerSecond,
		getGenerationStatsView,
		type GenerationStats
	} from '$lib/utils/generationStats';
	import { estimateTurnCacheSavings, formatCost, type ModelPricing } from '$lib/utils/cost';
	import { openContextReplay } from '$lib/stores/contextReplay';

	const i18n = getContext<Writable<i18nType>>('i18n');

	export let stats: GenerationStats | null = null;
	export let streaming = false;
	/** Published rates, where the provider has any, to price the cache's saving. */
	export let pricing: ModelPricing | null = null;
	/** The assistant message whose turn the replay chip opens, when there is one. */
	export let messageId: string | null = null;

	// good balance
	const TICK_MS = 100;

	let now = Date.now();
	let timer: ReturnType<typeof setInterval> | null = null;

	const stopTicking = () => {
		if (timer) {
			clearInterval(timer);
			timer = null;
		}
	};

	const syncTicker = (isStreaming: boolean) => {
		if (isStreaming && !timer) {
			now = Date.now();
			timer = setInterval(() => {
				now = Date.now();
			}, TICK_MS);
		} else if (!isStreaming && timer) {
			stopTicking();
			// Settle on the final numbers once the stream ends
			now = Date.now();
		}
	};

	$: syncTicker(streaming);
	$: view = getGenerationStatsView(stats, now, streaming);

	// Each figure explains itself, so hovering a number never describes a
	// different one
	$: tokensTooltip = view?.exact
		? $i18n.t('Token counts reported by the model provider.')
		: $i18n.t('Token counts are estimated until the response completes.');

	$: timeTooltip = [
		$i18n.t('Total generation time.'),
		view?.timeToFirstTokenMs != null
			? $i18n.t('Time to first token: {{duration}}', {
					duration: formatGenerationDuration(view.timeToFirstTokenMs)
				})
			: null
	]
		.filter(Boolean)
		.join('\n');

	$: rateTooltip = $i18n.t('Tokens per second, measured from the first token onward.');

	// The cache chip: how much of the prompt the provider did not recompute.
	// The saving is only claimed where the provider publishes a cache rate
	// below the prompt rate; otherwise the chip says tokens, not money.
	$: cachePromptTokens =
		view && view.cachedShare !== null && view.cachedShare > 0
			? Math.round(view.cachedTokens / (view.cachedShare / 100))
			: 0;
	$: cacheSavings =
		view && view.cachedTokens > 0
			? estimateTurnCacheSavings(
					{ promptTokens: cachePromptTokens, completionTokens: 0, cachedTokens: view.cachedTokens },
					pricing
				)
			: null;
	$: cacheTooltip =
		view && view.cachedTokens > 0
			? [
					$i18n.t(
						'{{tokens}} prompt tokens were served from the provider cache instead of being recomputed.',
						{ tokens: view.cachedTokens.toLocaleString() }
					),
					cachePromptTokens > 0
						? $i18n.t('That is {{percent}}% of the prompt.', {
								percent: Math.round((view.cachedTokens / cachePromptTokens) * 100)
							})
						: null,
					cacheSavings !== null && cacheSavings > 0
						? $i18n.t('Saved about {{cost}} against recomputing them.', {
								cost: formatCost(cacheSavings)
							})
						: null
				]
					.filter(Boolean)
					.join('\n')
			: '';

	$: prefillTooltip = view?.prefill
		? [
				$i18n.t('The model is processing the prompt. Generation has not started yet.'),
				$i18n.t('{{processed}} of {{total}} prompt tokens read', {
					processed: view.prefill.processed.toLocaleString(),
					total: view.prefill.total.toLocaleString()
				}),
				view.prefill.cached > 0
					? $i18n.t('{{tokens}} from cache', { tokens: view.prefill.cached.toLocaleString() })
					: null
			]
				.filter(Boolean)
				.join('\n')
		: $i18n.t('The model is processing the prompt. Generation has not started yet.');

	onDestroy(stopTicking);
</script>

{#if (view && (view.tokens > 0 || streaming)) || (messageId && !streaming)}
	<div
		class="flex items-center gap-2.5 mt-1.5 text-xs tabular-nums text-gray-400 dark:text-gray-600 select-none"
		aria-live="off"
	>
		{#if view}
		{#if view.prefilling}
			<Tooltip content={prefillTooltip} placement="top-start" className="flex items-center gap-1">
				<svg
					xmlns="http://www.w3.org/2000/svg"
					fill="none"
					viewBox="0 0 24 24"
					stroke-width="2"
					stroke="currentColor"
					aria-hidden="true"
					class="size-3 animate-pulse"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						d="M6.75 3h10.5M6.75 21h10.5M7.5 3v4.5L12 12l-4.5 4.5V21M16.5 3v4.5L12 12l4.5 4.5V21"
					/>
				</svg>
				<span>
					{$i18n.t('Processing prompt')}{#if view.prefill}<span class="ml-1 tabular-nums"
							>{Math.round(view.prefill.percent)}%</span
						>{/if}
				</span>
			</Tooltip>

			{#if view.prefill && view.prefill.remainingMs !== null}
				<Tooltip
					content={$i18n.t('Estimated time left')}
					placement="top-start"
					className="flex items-center gap-1"
				>
					<span class="tabular-nums">~{formatGenerationDuration(view.prefill.remainingMs)}</span>
				</Tooltip>
			{/if}
		{:else}
			<Tooltip content={tokensTooltip} placement="top-start" className="flex items-center gap-1">
				<svg
					xmlns="http://www.w3.org/2000/svg"
					fill="none"
					viewBox="0 0 24 24"
					stroke-width="2"
					stroke="currentColor"
					aria-hidden="true"
					class="size-3"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						d="M6.75 7.5h10.5M6.75 12h10.5M6.75 16.5h6"
					/>
				</svg>
				<span aria-label={$i18n.t('Generated tokens')}>
					{#if !view.exact && view.tokens > 0}<span class="mr-0.5">~</span
						>{/if}{view.tokens.toLocaleString()}
				</span>
			</Tooltip>
		{/if}

		<Tooltip content={timeTooltip} placement="top-start" className="flex items-center gap-1">
			<svg
				xmlns="http://www.w3.org/2000/svg"
				fill="none"
				viewBox="0 0 24 24"
				stroke-width="2"
				stroke="currentColor"
				aria-hidden="true"
				class="size-3"
			>
				<path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6l3.75 2.25" />
				<circle cx="12" cy="12" r="8.25" />
			</svg>
			<span aria-label={$i18n.t('Generation time')}>
				{formatGenerationDuration(view.elapsedMs)}
			</span>
		</Tooltip>

		{#if view.tokensPerSecond !== null}
			<Tooltip content={rateTooltip} placement="top-start" className="flex items-center gap-1">
				<svg
					xmlns="http://www.w3.org/2000/svg"
					fill="none"
					viewBox="0 0 24 24"
					stroke-width="2"
					stroke="currentColor"
					aria-hidden="true"
					class="size-3"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						d="M13 3 5.25 13.5H12l-1 7.5 7.75-10.5H12l1-7.5Z"
					/>
				</svg>
				<span aria-label={$i18n.t('Tokens per second')}>
					{formatTokensPerSecond(view.tokensPerSecond)} t/s
				</span>
			</Tooltip>
		{/if}

		{#if view.cachedTokens > 0}
			<!--
				The share of the prompt the provider served from cache. A
				prefix cache that hit is the difference between a turn that
				re-reads the conversation and one that remembers it, and it is
				worth seeing next to the speed it bought.
			-->
			<Tooltip content={cacheTooltip} placement="top-start" className="flex items-center gap-1">
				<svg
					xmlns="http://www.w3.org/2000/svg"
					fill="none"
					viewBox="0 0 24 24"
					stroke-width="2"
					stroke="currentColor"
					aria-hidden="true"
					class="size-3"
				>
					<path
						stroke-linecap="round"
						stroke-linejoin="round"
						d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"
					/>
				</svg>
				<span aria-label={$i18n.t('Prompt tokens served from cache')}>
					{#if view.cachedShare !== null}{Math.round(view.cachedShare)}% {/if}cached
				</span>
			</Tooltip>
		{/if}
		{/if}

		{#if messageId && !streaming}
			<!--
				Time travel: the request this turn was answered from, rebuilt
				from the history exactly as the backend builds it — including
				whatever a compaction folded away. The numbers above describe
				the turn; this shows the conversation it stood on.
			-->
			<Tooltip
				content={$i18n.t('See what the model was shown on this turn, even what a compaction folded away.')}
				placement="top-start"
				className="flex items-center gap-1"
			>
				<button
					type="button"
					class="flex items-center gap-1 transition-colors hover:text-base-600 dark:hover:text-base-300"
					aria-label={$i18n.t('Replay this turn\'s context')}
					on:click={() => openContextReplay(messageId as string)}
				>
					<svg
						xmlns="http://www.w3.org/2000/svg"
						fill="none"
						viewBox="0 0 24 24"
						stroke-width="2"
						stroke="currentColor"
						aria-hidden="true"
						class="size-3"
					>
						<path
							stroke-linecap="round"
							stroke-linejoin="round"
							d="M9 15 3 9l6-6M3 9h11.25A6.75 6.75 0 0 1 21 15.75v0a6.75 6.75 0 0 1-6.75 6.75H9"
						/>
					</svg>
					<span>{$i18n.t('Replay')}</span>
				</button>
			</Tooltip>
		{/if}
	</div>
{/if}
