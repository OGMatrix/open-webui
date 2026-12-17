<script lang="ts">
	import { getContext } from 'svelte';
	import type { Writable } from 'svelte/store';
	import type { i18n as i18nType } from 'i18next';

	import Modal from '$lib/components/common/Modal.svelte';
	import ChevronLeft from '$lib/components/icons/ChevronLeft.svelte';
	import ChevronRight from '$lib/components/icons/ChevronRight.svelte';
	import ChevronDown from '$lib/components/icons/ChevronDown.svelte';
	import { replayTurn } from '$lib/utils/contextReplay';
	import { replayMessageId, closeContextReplay } from '$lib/stores/contextReplay';
	import { formatTokenCount } from '$lib/utils/tokenUsage';

	const i18n = getContext<Writable<i18nType>>('i18n');

	/** The branch the replayed turns live on. */
	export let history;
	/** The chat's system prompt, so the token total counts what the request counted. */
	export let systemPrompt = '';

	$: messageId = $replayMessageId;
	$: view = messageId ? replayTurn(history, messageId, systemPrompt) : null;

	// A turn the history no longer holds — a branch switch, a chat switch —
	// leaves the viewer with nothing to replay, so it closes itself.
	$: if (messageId && !view) {
		closeContextReplay();
	}

	/**
	 * Steps through the assistant turns of the branch, oldest first, with the
	 * arrows. The replay is recomputed from the history for each step, so what
	 * is shown is always the request the backend would have built for that
	 * turn — not a cached picture of it.
	 */
	const step = (direction: number) => {
		if (!view || view.turnIndex < 0) {
			return;
		}
		const next = view.turns[view.turnIndex + direction];
		if (next) {
			replayMessageId.set(next.id);
		}
	};

	const onKeyDown = (event: KeyboardEvent) => {
		if (event.key === 'ArrowLeft') {
			event.preventDefault();
			step(-1);
		} else if (event.key === 'ArrowRight') {
			event.preventDefault();
			step(1);
		}
	};

	/**
	 * Jumps the chat to one of the folded messages. The viewer closes first:
	 * a message hidden behind an overlay is not something the user can read,
	 * and the fold's whole point is that the message is still there.
	 */
	const jumpTo = (id: string) => {
		const element = document.getElementById(`message-${id}`);
		closeContextReplay();
		if (element) {
			// After the overlay is gone and the body's scroll is released.
			setTimeout(() => element.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80);
		}
	};

	let foldedOpen = false;
	// What was folded changes with the turn; a list left open from the last
	// one would show the wrong fold for a moment.
	$: if (messageId) {
		foldedOpen = false;
	}

	const roleColor = (role: string): string =>
		role === 'user'
			? 'bg-blue-400/70'
			: role === 'assistant'
				? 'bg-emerald-400/70'
				: role === 'tool'
					? 'bg-amber-400/70'
					: 'bg-gray-400/70';

	const roleLabel = (role: string): string => {
		switch (role) {
			case 'user':
				return $i18n.t('You');
			case 'assistant':
				return $i18n.t('Assistant');
			case 'tool':
				return $i18n.t('Tool');
			case 'system':
				return $i18n.t('System');
			default:
				return role;
		}
	};
</script>

<Modal
	show={Boolean(view)}
	onRequestClose={closeContextReplay}
	size="lg"
	ariaLabel={$i18n.t('Context at this turn')}
>
	{#if view}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="flex max-h-[80vh] flex-col rounded-3xl"
			on:keydown={onKeyDown}
			role="group"
			aria-label={$i18n.t('Context at this turn')}
		>
			<div
				class="flex items-center justify-between gap-3 border-b border-base-200 px-4 py-3 dark:border-base-800"
			>
				<div class="min-w-0">
					<div class="truncate text-sm font-medium text-base-700 dark:text-base-200">
						{$i18n.t('Context at this turn')}
					</div>
					{#if view.turns.length > 1 && view.turnIndex >= 0}
						<div class="text-xs text-gray-400 dark:text-gray-500">
							{$i18n.t('Turn {{current}} of {{total}}', {
								current: view.turnIndex + 1,
								total: view.turns.length
							})}
						</div>
					{/if}
				</div>
				<div class="flex shrink-0 items-center gap-1">
					{#if view.turns.length > 1 && view.turnIndex >= 0}
						<button
							type="button"
							class="rounded-full p-1.5 text-gray-400 transition-colors hover:bg-base-100 hover:text-base-700 disabled:opacity-30 dark:text-gray-500 dark:hover:bg-base-800 dark:hover:text-base-200"
							disabled={view.turnIndex === 0}
							on:click={() => step(-1)}
							aria-label={$i18n.t('Earlier turn')}
						>
							<ChevronLeft className="size-4" strokeWidth="2.5" />
						</button>
						<button
							type="button"
							class="rounded-full p-1.5 text-gray-400 transition-colors hover:bg-base-100 hover:text-base-700 disabled:opacity-30 dark:text-gray-500 dark:hover:bg-base-800 dark:hover:text-base-200"
							disabled={view.turnIndex >= view.turns.length - 1}
							on:click={() => step(1)}
							aria-label={$i18n.t('Later turn')}
						>
							<ChevronRight className="size-4" strokeWidth="2.5" />
						</button>
					{/if}
					<button
						type="button"
						class="rounded-full p-1.5 text-gray-400 transition-colors hover:bg-base-100 hover:text-base-700 dark:text-gray-500 dark:hover:bg-base-800 dark:hover:text-base-200"
						on:click={closeContextReplay}
						aria-label={$i18n.t('Close')}
					>
						<svg
							xmlns="http://www.w3.org/2000/svg"
							fill="none"
							viewBox="0 0 24 24"
							stroke-width="2.5"
							stroke="currentColor"
							aria-hidden="true"
							class="size-4"
						>
							<path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
						</svg>
					</button>
				</div>
			</div>

			<div class="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm">
				<!--
					The total the panel would count for this request, and whether
					a provider measured any of it or the chat estimated all of it.
				-->
				<div class="flex items-baseline justify-between gap-3">
					<span class="text-gray-500 dark:text-gray-400">
						{$i18n.t('The request carried')}
					</span>
					<span class="shrink-0 tabular-nums font-medium text-base-700 dark:text-base-200">
						{#if !view.tokensMeasured}<span class="mr-0.5">~</span>{/if}
						{formatTokenCount(view.tokens)} {$i18n.t('tokens')}
					</span>
				</div>

				{#if view.summary}
					<!--
						The note that replaced the folded history. Amber, the way
						every other compaction surface in the chat is amber.
					-->
					<div class="rounded-2xl border border-amber-200/60 bg-amber-50/60 p-3 dark:border-amber-500/20 dark:bg-amber-500/5">
						<div
							class="mb-1.5 text-[0.625rem] font-normal tracking-wider text-amber-600/80 uppercase dark:text-amber-400/70"
						>
							{$i18n.t('A note replaced everything above')}
						</div>
						<div
							class="max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-xs leading-5 text-amber-900/80 dark:text-amber-100/70"
						>
							{view.summary}
						</div>
					</div>
				{/if}

				<div>
					<div
						class="mb-1.5 text-[0.625rem] font-normal tracking-wider text-gray-400 uppercase dark:text-gray-500"
					>
						{$i18n.t('What was sent, oldest first')}
					</div>
					{#if view.sent.length}
						<ul class="space-y-1.5">
							{#each view.sent as message (message.id)}
								<li class="flex min-w-0 items-baseline gap-2">
									<span
										class="mt-1 size-1.5 shrink-0 self-start rounded-full {roleColor(
											message.role
										)}"
										aria-hidden="true"></span>
									<span
										class="w-16 shrink-0 text-right text-[0.6875rem] text-gray-400 dark:text-gray-500"
										>{roleLabel(message.role)}</span
									>
									<span class="min-w-0 flex-1 break-words text-base-600 dark:text-base-300">
										{message.preview}
									</span>
									<span
										class="shrink-0 tabular-nums text-[0.6875rem] text-gray-400 dark:text-gray-500"
										aria-label={$i18n.t('Estimated tokens in this message')}
									>
										~{formatTokenCount(message.tokens)}
									</span>
								</li>
							{/each}
						</ul>
					{:else}
						<div class="text-xs text-gray-400 dark:text-gray-500">
							{$i18n.t('Nothing but the note itself — everything else was folded away.')}
						</div>
					{/if}
				</div>

				{#if view.folded.length}
					<div class="rounded-2xl border border-base-200 dark:border-base-800">
						<button
							type="button"
							class="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs"
							aria-expanded={foldedOpen}
							on:click={() => (foldedOpen = !foldedOpen)}
						>
							<span class="text-gray-500 dark:text-gray-400">
								{$i18n.t('{{count}} messages were folded out of context', {
									count: view.folded.length
								})}
							</span>
							<ChevronDown
								className="size-3 shrink-0 text-gray-400 transition-transform duration-200 {foldedOpen
									? 'rotate-180'
									: ''}"
								strokeWidth="3.5"
							/>
						</button>
						{#if foldedOpen}
							<div class="border-t border-base-200 px-3 py-2 dark:border-base-800">
								<ul class="space-y-1.5">
									{#each view.folded as message (message.id)}
										<li class="flex min-w-0 items-baseline gap-2">
											<span
												class="w-16 shrink-0 text-right text-[0.6875rem] text-gray-400 dark:text-gray-500"
												>{roleLabel(message.role)}</span
											>
											<span
												class="min-w-0 flex-1 break-words text-xs text-base-500 dark:text-base-400"
											>
												{message.preview}
											</span>
											{#if message.id}
												<button
													type="button"
													class="shrink-0 text-[0.6875rem] text-gray-400 underline-offset-2 hover:text-base-600 hover:underline dark:text-gray-500 dark:hover:text-base-300"
													on:click={() => jumpTo(message.id)}
												>
													{$i18n.t('Show in chat')}
												</button>
											{/if}
										</li>
									{/each}
								</ul>
								<div class="mt-2 text-[0.6875rem] text-gray-400 dark:text-gray-500">
									{$i18n.t(
										'These messages are still in the chat — only what the model is shown changed.'
									)}
								</div>
							</div>
						{/if}
					</div>
				{/if}
			</div>

			{#if view.turns.length > 1}
				<div
					class="border-t border-base-200 px-4 py-2 text-center text-[0.6875rem] text-gray-400 dark:border-base-800 dark:text-gray-500"
				>
					{$i18n.t('Use ← → to step through the turns of this branch.')}
				</div>
			{/if}
		</div>
	{/if}
</Modal>