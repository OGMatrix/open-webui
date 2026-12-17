<script lang="ts">
	import { getContext } from 'svelte';
	import { slide } from 'svelte/transition';
	import type { Writable } from 'svelte/store';
	import type { i18n as i18nType } from 'i18next';

	import ChevronDown from '$lib/components/icons/ChevronDown.svelte';
	import { formatTokenCount, formatTokenRate, type ChatUsage } from '$lib/utils/tokenUsage';
	import { formatGenerationDuration } from '$lib/utils/generationStats';
	import SpeedSparkline from './SpeedSparkline.svelte';
	import ContextTimeline from './ContextTimeline.svelte';
	import ServerStatusPanel from './ServerStatusPanel.svelte';
	import type { ContextTimeline as ContextTimelineData } from '$lib/utils/contextTimeline';
	import {
		estimateChatCost,
		estimateTurnCacheSavings,
		estimateTurnCost,
		formatCost,
		type ModelPricing
	} from '$lib/utils/cost';

	const i18n = getContext<Writable<i18nType>>('i18n');

	/** Tokens currently in the context window. */
	export let tokens = 0;
	/** Size of the context window, when it is known. */
	export let threshold: number | null = null;
	/** True while the count is an estimate rather than a provider figure. */
	export let estimated = false;
	export let usage: ChatUsage | null = null;
	/** Published rates, where the provider has any. Local models have none. */
	export let pricing: ModelPricing | null = null;
	/**
	 * Where the window figure came from: what the serving process reported, the
	 * model's own card, or a setting someone pinned. Worth saying, because the
	 * three disagree often enough that a bare number invites doubt.
	 */
	export let windowSource: 'server' | 'model' | 'setting' | null = null;
	/**
	 * Where the context's tokens went, when that is known: system prompt,
	 * tools, summary, conversation. Rendered as a segmented bar in place of
	 * the single-colour one.
	 */
	export let breakdown: {
		system: number;
		tools: number;
		summary: number;
		conversation: number;
	} | null = null;
	/** How the window filled across the chat, when there are turns to show. */
	export let timeline: ContextTimelineData | null = null;
	/** Where compaction fires, when it is switched on. */
	export let compactAt: number | null = null;
	/** The model whose server this panel can describe, when there is one. */
	export let modelId: string | null = null;

	let showDetails = false;

	$: hasThreshold = Number(threshold) > 0;
	$: percent = hasThreshold
		? Math.min(100, Math.max(0, (tokens / (threshold as number)) * 100))
		: 0;
	// Over, not merely full. Clamping to "100% used, 0 remaining" is true and
	// useless: it hides how far past the window the conversation already is,
	// which is the one number that says how much has to go.
	$: over = hasThreshold ? Math.max(0, tokens - (threshold as number)) : 0;
	$: remaining = hasThreshold ? Math.max(0, (threshold as number) - tokens) : 0;

	// The same four parts and colours the status panel used to show: the bar
	// says where the window went, the legend says how much each part took.
	$: segments = breakdown
		? [
			{
				tokens: breakdown.system,
				label: $i18n.t('System prompt'),
				color: 'bg-amber-400/80'
			},
			{
				tokens: breakdown.tools,
				label: $i18n.t('Tools'),
				color: 'bg-orange-400/80'
			},
			{
				tokens: breakdown.summary,
				label: $i18n.t('Summary'),
				color: 'bg-teal-400/80'
			},
			{
				tokens: breakdown.conversation,
				label: $i18n.t('Conversation'),
				color: 'bg-blue-400/80'
			}
		].filter((segment) => segment.tokens > 0)
		: [];
	$: segmentTotal = segments.reduce((sum, segment) => sum + segment.tokens, 0);

	// The bar earns attention only as the window actually fills.
	$: barTone = over
		? 'bg-red-500 dark:bg-red-400'
		: percent >= 90
			? 'bg-red-500 dark:bg-red-400'
			: percent >= 70
				? 'bg-amber-500 dark:bg-amber-400'
				: 'bg-gray-400 dark:bg-gray-500';

	$: sourceLabel =
		windowSource === 'server'
			? $i18n.t('reported by the server')
			: windowSource === 'setting'
				? $i18n.t('from your settings')
				: windowSource === 'model'
					? $i18n.t("from the model's card")
					: '';

	$: hasDetails = Boolean(
		usage && (usage.turns > 0 || usage.tokensPerSecond !== null || usage.lastTurn)
	);

	$: totalTokens = usage ? usage.promptTokens + usage.completionTokens : 0;
	$: chatCost = estimateChatCost(usage, pricing);
	$: lastTurnCost = estimateTurnCost(usage?.lastTurn ?? null, pricing);
	// Share of the last prompt that the provider served from cache.
	$: cacheShare =
		usage?.lastTurn && usage.lastTurn.promptTokens > 0
			? Math.round((usage.lastTurn.cachedTokens / usage.lastTurn.promptTokens) * 100)
			: null;
	// The same, across the whole chat, and what the cache saved against
	// recomputing every one of those tokens.
	$: chatCacheShare =
		usage && usage.promptTokens > 0
			? Math.round((usage.cachedTokens / usage.promptTokens) * 100)
			: null;
	$: chatCacheSavings = usage ? estimateTurnCacheSavings(usage, pricing) : null;
</script>

<div class="text-xs">
	<div class="flex items-baseline justify-between gap-3">
		<span class="font-medium text-gray-700 dark:text-gray-200">{$i18n.t('Context')}</span>
		<span class="shrink-0 tabular-nums text-gray-500 dark:text-gray-400">
			{#if estimated}<span class="mr-0.5">~</span>{/if}{formatTokenCount(tokens)}{#if hasThreshold}
				<span class="text-gray-400 dark:text-gray-600">
					/ {formatTokenCount(threshold as number)}</span
				>
			{/if}
		</span>
	</div>

	{#if segments.length}
		<div class="mt-1.5 h-1 overflow-hidden rounded-full bg-gray-100 dark:bg-white/10">
			<div
				class="flex h-full gap-px"
				style={`width: ${hasThreshold ? Math.min(percent, 100) : 100}%`}
			>
				{#each segments as segment}
					<div
						class="h-full min-w-0.5 rounded-full {segment.color}"
						style={`flex: ${segment.tokens / segmentTotal}`}
					></div>
				{/each}
			</div>
		</div>

		<div class="mt-1.5 space-y-0.5">
			{#each segments as segment}
				<div class="flex items-center gap-1.5">
					<span class="size-2 shrink-0 rounded-[2px] {segment.color}"></span>
					<span class="min-w-0 flex-1 truncate text-gray-500 dark:text-gray-400">
						{segment.label}
					</span>
					<span class="font-mono text-[0.625rem] text-gray-400 dark:text-gray-600">
						{formatTokenCount(segment.tokens)}
					</span>
				</div>
			{/each}
		</div>
	{/if}

	{#if hasThreshold}
		{#if !segments.length}
			<div class="mt-1.5 h-1 overflow-hidden rounded-full bg-gray-100 dark:bg-white/10">
				<div
					class="h-full rounded-full transition-[width] duration-500 {barTone}"
					style={`width: ${percent}%`}
				></div>
			</div>
		{/if}

		<div class="mt-1 flex items-baseline justify-between gap-3 text-gray-400 dark:text-gray-500">
			<span class="tabular-nums"
				>{$i18n.t('{{percent}}% used', { percent: Math.round(percent) })}</span
			>
			{#if over}
				<span class="shrink-0 tabular-nums font-medium text-red-500 dark:text-red-400">
					{$i18n.t('{{tokens}} over', { tokens: formatTokenCount(over) })}
				</span>
			{:else}
				<span class="shrink-0 tabular-nums">
					{$i18n.t('{{tokens}} remaining', { tokens: formatTokenCount(remaining) })}
				</span>
			{/if}
		</div>

		{#if sourceLabel}
			<div class="mt-0.5 text-[0.625rem] text-gray-300 dark:text-gray-600">
				{$i18n.t('Window size')} · {sourceLabel}
			</div>
		{/if}
	{/if}

	<!--
		The story of the fill, not just its present: the climb turn by turn,
		the drops where compaction folded the history, and the projection of
		where the pace is headed.
	-->
	<ContextTimeline {timeline} {threshold} currentTokens={tokens} {compactAt} />

	<!--
		What the server behind the model says about itself right now: what is
		resident, how full the KV cache is, how deep the queue runs. The only
		part of this panel that is not counted here in the browser — it is read
		from the server itself, through the backend's probe.
	-->
	{#if modelId}
		<div class="mt-2 border-t border-gray-100 pt-2 dark:border-gray-800">
			<ServerStatusPanel {modelId} />
		</div>
	{/if}

	{#if hasDetails && usage}
		<button
			type="button"
			class="mt-2 flex w-full items-center justify-between gap-2 rounded-lg py-1 text-left text-gray-500 transition hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
			aria-expanded={showDetails}
			on:click={() => (showDetails = !showDetails)}
		>
			<span>{$i18n.t('Token usage details')}</span>
			<ChevronDown
				className="size-3 shrink-0 transition-transform duration-200 {showDetails
					? 'rotate-180'
					: ''}"
				strokeWidth="2.5"
			/>
		</button>

		{#if showDetails}
			<div transition:slide={{ duration: 160 }} class="space-y-2 pb-0.5">
				{#if usage.turns > 0}
					<div>
						<div
							class="mb-0.5 text-[0.625rem] font-medium tracking-wide text-gray-400 uppercase dark:text-gray-600"
						>
							{$i18n.t('Across all turns')}
						</div>
						<div class="flex items-baseline justify-between gap-3">
							<span class="text-gray-500 dark:text-gray-400">{$i18n.t('Prompt evaluated')}</span>
							<span class="shrink-0 tabular-nums text-gray-600 dark:text-gray-300"
								>{formatTokenCount(usage.promptTokens)}</span
							>
						</div>
						{#if usage.cachedTokens > 0}
							<div class="flex items-baseline justify-between gap-3">
								<span class="text-gray-500 dark:text-gray-400">
									{$i18n.t('Served from cache')}{#if chatCacheShare !== null}<span
											class="ml-1 text-gray-400 dark:text-gray-600">{chatCacheShare}%</span
										>{/if}
								</span>
								<span class="shrink-0 tabular-nums text-gray-600 dark:text-gray-300">
									{formatTokenCount(usage.cachedTokens)}
									{#if chatCacheSavings !== null}
										<!--
											The money is only claimed where a published cache rate actually
											bills below the prompt rate; otherwise the tokens speak for
											themselves and nothing is said about savings.
										-->
										<span
											class="ml-1.5 text-gray-400 dark:text-gray-600"
											title={$i18n.t(
												'What serving those tokens from the provider\u2019s prompt cache saved against recomputing them.'
											)}
											>{formatCost(chatCacheSavings)}</span
										>
									{/if}
								</span>
							</div>
						{/if}
						<div class="flex items-baseline justify-between gap-3">
							<span class="text-gray-500 dark:text-gray-400">{$i18n.t('Generated')}</span>
							<span class="shrink-0 tabular-nums text-gray-600 dark:text-gray-300"
								>{formatTokenCount(usage.completionTokens)}</span
							>
						</div>
						<div class="flex items-baseline justify-between gap-3">
							<span class="text-gray-500 dark:text-gray-400"
								>{$i18n.t('Total')} · {$i18n.t('{{count}} turns', { count: usage.turns })}</span
							>
							<span class="shrink-0 tabular-nums font-medium text-gray-700 dark:text-gray-200">
								{formatTokenCount(totalTokens)}{#if chatCost !== null}<span
										class="ml-1.5 font-normal text-gray-400 dark:text-gray-600"
										>{formatCost(chatCost)}</span
									>{/if}
							</span>
						</div>
					</div>
				{/if}

				{#if usage.lastTurn}
					<div>
						<div
							class="mb-0.5 text-[0.625rem] font-medium tracking-wide text-gray-400 uppercase dark:text-gray-600"
						>
							{$i18n.t('Last turn')}
						</div>
						<div class="flex items-baseline justify-between gap-3">
							<span class="text-gray-500 dark:text-gray-400">{$i18n.t('Prompt')}</span>
							<span class="shrink-0 tabular-nums text-gray-600 dark:text-gray-300"
								>{formatTokenCount(usage.lastTurn.promptTokens)}</span
							>
						</div>
						{#if usage.lastTurn.cachedTokens > 0}
							<div class="flex items-baseline justify-between gap-3">
								<span class="text-gray-500 dark:text-gray-400">
									{$i18n.t('Cached')}{#if cacheShare !== null}<span
											class="ml-1 text-gray-400 dark:text-gray-600">{cacheShare}%</span
										>{/if}
								</span>
								<span class="shrink-0 tabular-nums font-medium text-gray-700 dark:text-gray-200"
									>{formatTokenCount(usage.lastTurn.cachedTokens)}</span
								>
							</div>
						{/if}
						<div class="flex items-baseline justify-between gap-3">
							<span class="text-gray-500 dark:text-gray-400">{$i18n.t('Generated')}</span>
							<span class="shrink-0 tabular-nums text-gray-600 dark:text-gray-300"
								>{formatTokenCount(usage.lastTurn.completionTokens)}</span
							>
						</div>
						{#if lastTurnCost !== null}
							<div class="flex items-baseline justify-between gap-3">
								<span class="text-gray-500 dark:text-gray-400">{$i18n.t('Cost')}</span>
								<span class="shrink-0 tabular-nums text-gray-600 dark:text-gray-300"
									>{formatCost(lastTurnCost)}</span
								>
							</div>
						{/if}
						{#if usage.lastTimeToFirstTokenMs !== null}
							<div class="flex items-baseline justify-between gap-3">
								<span class="text-gray-500 dark:text-gray-400"
									>{$i18n.t('Time to first token')}</span
								>
								<span class="shrink-0 tabular-nums text-gray-600 dark:text-gray-300"
									>{formatGenerationDuration(usage.lastTimeToFirstTokenMs)}</span
								>
							</div>
						{/if}
					</div>
				{/if}

				{#if usage.tokensPerSecond !== null}
					<div class="border-t border-gray-100 pt-1.5 dark:border-gray-800">
						<div class="flex items-baseline justify-between gap-3">
							<span class="text-gray-500 dark:text-gray-400">{$i18n.t('Average speed')}</span>
							<span class="shrink-0 tabular-nums text-gray-600 dark:text-gray-300">
								{formatTokenRate(usage.tokensPerSecond)} t/s
							</span>
						</div>
						<SpeedSparkline rates={usage.turnRates} className="mt-1" />
					</div>
				{/if}
			</div>
		{/if}
	{/if}
</div>
