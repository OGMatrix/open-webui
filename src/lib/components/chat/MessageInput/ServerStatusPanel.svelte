<script lang="ts">
	import { getContext, onMount, onDestroy } from 'svelte';
	import type { Writable } from 'svelte/store';
	import type { i18n as i18nType } from 'i18next';

	import { getServerStatus, type ServerStatus } from '$lib/apis';
	import { formatTokenCount } from '$lib/utils/tokenUsage';

	const i18n = getContext<Writable<i18nType>>('i18n');

	/** The model whose server this panel describes. */
	export let modelId: string | null = null;

	// How long to wait between probes. The backend caches for 5s; polling at
	// 8s keeps the panel current without hammering a server that may be busy.
	const POLL_INTERVAL_MS = 8000;

	let status: ServerStatus | null = null;
	let loading = false;
	let timer: ReturnType<typeof setInterval> | null = null;
	let mounted = false;

	const poll = async () => {
		if (!mounted || !modelId || loading) return;
		loading = true;
		try {
			const next = await getServerStatus(localStorage.token, modelId);
			if (mounted) status = next;
		} catch {
			// A failed probe is not an error worth surfacing: the panel shows
			// the last known state, or nothing, rather than a red toast.
		} finally {
			loading = false;
		}
	};

	onMount(() => {
		mounted = true;
		poll();
		timer = setInterval(poll, POLL_INTERVAL_MS);
	});

	onDestroy(() => {
		mounted = false;
		if (timer) clearInterval(timer);
	});

	$: if (modelId) {
		status = null;
		poll();
	}

	// The first server that answered; the panel shows one server's state, and
	// a model served by two backends shows the one that is up.
	$: serving = status?.servers?.find((s) => s.reachable) ?? status?.servers?.[0] ?? null;
	$: anyReachable = status?.servers?.some((s) => s.reachable) ?? false;

	const kindLabel = (kind: string, provider?: string | null): string => {
		if (kind === 'ollama') return $i18n.t('Ollama');
		if (provider) return provider;
		return $i18n.t('OpenAI-compatible');
	};
</script>

{#if modelId}
	<div class="space-y-1.5 text-xs">
		<div class="flex items-baseline justify-between gap-2">
			<span class="font-medium text-gray-700 dark:text-gray-200">{$i18n.t('Server')}</span>
			{#if status === null && !loading}
				<span class="text-gray-400 dark:text-gray-600">{$i18n.t('Not locally served')}</span>
			{:else if loading && status === null}
				<span class="text-gray-400 dark:text-gray-600">{$i18n.t('Checking…')}</span>
			{:else if status && !anyReachable}
				<span class="flex items-center gap-1 text-red-500 dark:text-red-400">
					<span class="size-1.5 rounded-full bg-red-500 dark:bg-red-400"></span>
					{$i18n.t('Unreachable')}
				</span>
			{:else if serving}
				<span class="flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
					<span class="size-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400"></span>
					{kindLabel(serving.kind, serving.provider)}
				</span>
			{/if}
		</div>

		{#if serving?.reachable}
			{#if serving.kvCacheUsage !== null && serving.kvCacheUsage !== undefined}
				<div>
					<div class="flex items-baseline justify-between gap-2 text-gray-500 dark:text-gray-400">
						<span>{$i18n.t('KV cache')}</span>
						<span class="tabular-nums"
							>{Math.round(serving.kvCacheUsage * 100)}%</span
						>
					</div>
					<div class="mt-0.5 h-1 overflow-hidden rounded-full bg-gray-100 dark:bg-white/10">
						<div
							class="h-full rounded-full transition-[width] duration-500 {serving.kvCacheUsage >= 0.9
								? 'bg-red-500 dark:bg-red-400'
								: serving.kvCacheUsage >= 0.7
									? 'bg-amber-500 dark:bg-amber-400'
									: 'bg-emerald-500 dark:bg-emerald-400'}"
							style={`width: ${Math.min(100, serving.kvCacheUsage * 100)}%`}
						></div>
					</div>
				</div>
			{/if}

			{#if serving.running !== null && serving.running !== undefined}
				<div class="flex items-baseline justify-between gap-2 text-gray-500 dark:text-gray-400">
					<span>{$i18n.t('Processing')}</span>
					<span class="tabular-nums text-gray-600 dark:text-gray-300">
						{serving.running}{#if serving.waiting !== null && serving.waiting !== undefined && serving.waiting > 0}<span
								class="ml-1 text-amber-600 dark:text-amber-400"
								>+{$i18n.t('{{count}} waiting', { count: serving.waiting })}</span
							>{/if}
					</span>
				</div>
			{/if}

			{#if serving.models?.length}
				<div class="flex items-baseline justify-between gap-2 text-gray-500 dark:text-gray-400">
					<span>{$i18n.t('Loaded')}</span>
					<span class="truncate text-right text-gray-600 dark:text-gray-300">
						{serving.models.join(', ')}
					</span>
				</div>
			{/if}

			{#if serving.model}
				<div class="flex items-baseline justify-between gap-2 text-gray-500 dark:text-gray-400">
					<span>{$i18n.t('Model')}</span>
					<span class="truncate text-right text-gray-600 dark:text-gray-300">{serving.model}</span>
				</div>
			{/if}

			{#if serving.defaultGenerationConfig}
				<div class="flex items-baseline justify-between gap-2 text-gray-500 dark:text-gray-400">
					<span>{$i18n.t('Context')}</span>
					<span class="tabular-nums text-gray-600 dark:text-gray-300">
						{formatTokenCount(serving.defaultGenerationConfig.n_ctx ?? 0)}
					</span>
				</div>
			{/if}

			{#if serving.promptTokens || serving.generationTokens}
				<div class="flex items-baseline justify-between gap-2 text-gray-500 dark:text-gray-400">
					<span>{$i18n.t('Served by server')}</span>
					<span class="tabular-nums text-gray-600 dark:text-gray-300">
						{formatTokenCount(serving.promptTokens ?? 0)} / {formatTokenCount(
							serving.generationTokens ?? 0
						)}
					</span>
				</div>
			{/if}
		{/if}

		{#if status && !anyReachable && status.servers.length}
			<div class="text-[0.625rem] text-gray-400 dark:text-gray-600">
				{$i18n.t(
					'The server did not answer — it may be down, or too busy to respond to a status probe.'
				)}
			</div>
		{/if}
	</div>
{/if}
