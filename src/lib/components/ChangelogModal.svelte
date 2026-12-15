<script lang="ts">
	import DOMPurify from 'dompurify';
	import type { Writable } from 'svelte/store';
	import type { i18n as i18nType } from 'i18next';

	import { getContext } from 'svelte';

	import { WEBUI_NAME, config, settings } from '$lib/stores';

	import { WEBUI_VERSION } from '$lib/constants';
	import { getChangelog, getForkChangelog } from '$lib/apis';

	import Modal from './common/Modal.svelte';
	import { updateUserSettings } from '$lib/apis/users';
	import XMark from '$lib/components/icons/XMark.svelte';

	const i18n: Writable<i18nType> = getContext('i18n');

	export let show = false;

	type ChangelogEntry = {
		raw?: string;
	};
	type ChangelogVersion = {
		date: string;
		[section: string]: string | ChangelogEntry[];
	};

	let changelog: Record<string, ChangelogVersion> | null = null;
	let forkChangelog: Record<string, ChangelogVersion> | null = null;
	let error = false;

	/*
	 * What this fork changed, kept apart from what Open WebUI changed.
	 *
	 * Upstream's heading and release identifier above are left exactly as they
	 * are — the source marks them as covered by the licence, and they are. This
	 * is an addition beside them, labelled so that nothing here reads as
	 * Open WebUI's own work.
	 */
	$: fork = $config?.fork ?? null;
	$: forkVersion = fork?.version ?? '';
	$: forkEntry = forkVersion ? (forkChangelog?.[forkVersion] ?? null) : null;
	$: forkSections = forkEntry ? Object.keys(forkEntry).filter((section) => section !== 'date') : [];

	const init = async () => {
		if (changelog || error) {
			return;
		}

		changelog = await getChangelog().catch(() => {
			error = true;
			return null;
		});

		// Its absence is not an error: a build from before the first fork release
		// simply has nothing of its own to report.
		forkChangelog = await getForkChangelog().catch(() => null);
	};

	const closeModal = async () => {
		localStorage.version = $config.version;
		await settings.set({ ...$settings, ...{ version: $config.version } });
		await updateUserSettings(localStorage.token, { ui: { version: $config.version } });
		show = false;
	};

	$: if (show) {
		init();
	}

	const formatDate = (date: string) => {
		if (!date) {
			return '';
		}

		const [year, month, day] = date.split('-');
		const months = [
			'Jan',
			'Feb',
			'Mar',
			'Apr',
			'May',
			'Jun',
			'Jul',
			'Aug',
			'Sep',
			'Oct',
			'Nov',
			'Dec'
		];
		const monthIndex = Number(month) - 1;

		return year && monthIndex >= 0 && monthIndex < months.length && day
			? `${months[monthIndex]} ${Number(day)}, ${year}`
			: date;
	};

	const getSectionEntries = (version: string, section: string) => {
		const entries = changelog?.[version]?.[section];
		return Array.isArray(entries) ? entries : [];
	};

	const getForkSectionEntries = (section: string) => {
		const entries = forkEntry?.[section];
		return Array.isArray(entries) ? entries : [];
	};
</script>

<Modal
	ariaLabel={`${$i18n.t("What's New in")} ${$WEBUI_NAME}`}
	bind:show
	size="xl"
	className="bg-base-0 dark:bg-base-900 rounded-3xl overflow-hidden"
	containerClassName="p-3"
>
	<div class="flex max-h-[80vh] flex-col">
		<div
			class="flex shrink-0 items-start justify-between gap-4 px-4 pb-2.5 pt-3 dark:text-base-0 text-base-1000"
		>
			<div class="min-w-0">
				<!-- LICENSE covers this Open WebUI release identifier.
				Do not alter, remove, obscure, or replace it except as LICENSE permits:
				https://docs.openwebui.com/license. -->
				<h2 class="text-sm font-medium m-0 truncate">
					{$i18n.t("What's New in")}
					{$WEBUI_NAME}
				</h2>
				<div class="mt-1 flex items-center gap-2 text-xs text-base-500 dark:text-base-400">
					<span>{$i18n.t('Release Notes')}</span>
					<span class="h-1 w-1 rounded-full bg-base-300 dark:bg-base-700"></span>
					<span>v{WEBUI_VERSION}</span>
				</div>
			</div>

			<button
				class="flex h-8 shrink-0 items-center justify-center rounded-xl text-base-400 transition hover:text-base-700 dark:text-base-500 dark:hover:text-base-200 px-0"
				on:click={closeModal}
				aria-label={$i18n.t('Close')}
			>
				<XMark className={'size-4'} />
			</button>
		</div>

		<div
			class="min-h-0 flex-1 overflow-y-auto px-4 py-2 text-base-700 scrollbar-hidden dark:text-base-100"
		>
			{#if forkSections.length > 0}
				<!--
					This fork's own changes, named as such.

					Set apart in its own frame and labelled, because the dialog around
					it is Open WebUI's. Nothing below is altered or hidden; upstream's
					notes follow in full, under their own versions.
				-->
				<section
					class="mb-4 rounded-xl border border-gray-100 bg-gray-50/50 p-3 dark:border-gray-800 dark:bg-white/[0.02]"
				>
					<div class="mb-2 flex items-start justify-between gap-2">
						<div class="min-w-0">
							<h3 class="m-0 truncate text-sm font-normal text-gray-950 dark:text-white">
								{$i18n.t('In this fork')} · v{forkVersion}
							</h3>
							<div class="mt-0.5 text-[0.6875rem] text-gray-400 dark:text-gray-500">
								{$i18n.t('Changed here, and not part of Open WebUI')}
							</div>
						</div>

						{#if fork?.release_url}
							<a
								href={fork.release_url}
								target="_blank"
								rel="noreferrer"
								class="shrink-0 rounded-lg px-2 py-1 text-[0.6875rem] text-gray-500 transition hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-white/10 dark:hover:text-white"
							>
								{$i18n.t('Release page')}
							</a>
						{/if}
					</div>

					{#each forkSections as section}
						<div class="mb-3 w-full last:mb-0">
							<div
								class="mb-2 text-[0.6875rem] font-normal tracking-wide uppercase {section ===
								'added'
									? 'text-blue-600 dark:text-blue-300'
									: section === 'fixed'
										? 'text-green-600 dark:text-green-300'
										: section === 'changed'
											? 'text-yellow-700 dark:text-yellow-300'
											: 'text-gray-500 dark:text-gray-400'}"
							>
								{section}
							</div>

							<div class="space-y-2 text-[0.8125rem] leading-relaxed">
								{#each getForkSectionEntries(section) as entry}
									<div class="flex gap-2.5">
										<span
											class="mt-[0.6em] h-1 w-1 shrink-0 rounded-full bg-gray-300 dark:bg-gray-700"
										></span>
										<div
											class="markdown-prose-sm !max-w-none min-w-0 list-none !text-[0.8125rem] text-gray-600 dark:text-gray-300 [&_*]:!my-0 [&_b]:!font-normal [&_strong]:!font-normal"
										>
											<!-- eslint-disable-next-line svelte/no-at-html-tags -->
											{@html DOMPurify.sanitize(entry?.raw ?? '')}
										</div>
									</div>
								{/each}
							</div>
						</div>
					{/each}
				</section>
			{/if}

			{#if changelog}
				<div class="space-y-4">
					{#each Object.keys(changelog) as version}
						<section class="pe-1">
							<div class="mb-2">
								<h3 class="m-0 text-sm font-normal text-base-950 dark:text-base-0">v{version}</h3>
								<div class="mt-0.5 text-[0.6875rem] text-base-400 dark:text-base-500">
									{formatDate(changelog[version].date)}
								</div>
							</div>

							{#each Object.keys(changelog[version]).filter((section) => section !== 'date') as section}
								<div class="mb-3 w-full">
									<div
										class="mb-2 text-[0.6875rem] font-normal uppercase tracking-wide {section ===
										'added'
											? 'text-blue-600 dark:text-blue-300'
											: section === 'fixed'
												? 'text-green-600 dark:text-green-300'
												: section === 'changed'
													? 'text-yellow-700 dark:text-yellow-300'
													: section === 'removed'
														? 'text-red-600 dark:text-red-300'
														: 'text-base-500 dark:text-base-400'}"
									>
										{section}
									</div>

									<div class="space-y-2 text-[0.8125rem] leading-relaxed" role="list">
										{#each getSectionEntries(version, section) as entry}
											<div class="flex gap-2.5" role="none">
												<span
													class="mt-[0.6em] h-1 w-1 shrink-0 rounded-full bg-base-300 dark:bg-base-700"
													aria-hidden="true"
												></span>
												<div
													role="none"
													class="min-w-0 markdown-prose-sm list-none !max-w-none !text-[0.8125rem] text-base-600 dark:text-base-300 [&_*]:!my-0 [&_b]:!font-normal [&_strong]:!font-normal"
												>
													<!-- eslint-disable-next-line svelte/no-at-html-tags -->
													{@html DOMPurify.sanitize(entry?.raw)}
												</div>
											</div>
										{/each}
									</div>
								</div>
							{/each}
						</section>
					{/each}
				</div>
			{:else if error}
				<div class="flex flex-col items-center justify-center gap-3 py-16 text-center">
					<p class="text-sm text-base-500 dark:text-base-400">
						{$i18n.t('Could not load release notes.')}
					</p>
					<button
						on:click={() => {
							error = false;
							init();
						}}
						class="text-sm font-normal text-base-700 transition hover:text-base-1000 dark:text-base-300 dark:hover:text-base-0"
					>
						{$i18n.t('Retry')}
					</button>
				</div>
			{:else}
				<div
					class="flex items-center justify-center py-16 text-sm text-base-400 dark:text-base-500"
				>
					{$i18n.t('Loading release notes...')}
				</div>
			{/if}
		</div>

		<div class="flex shrink-0 justify-end px-4 pb-3.5 pt-1.5 text-xs">
			<button
				on:click={closeModal}
				class="font-normal text-base-600 transition hover:text-base-950 dark:text-base-400 dark:hover:text-base-0"
			>
				<span class="relative">{$i18n.t("Okay, Let's Go!")}</span>
			</button>
		</div>
	</div>
</Modal>
