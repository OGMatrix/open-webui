<script lang="ts">
	import UserSettingRow from '../UserSettingRow.svelte';
	import UserSettingSection from '../UserSettingSection.svelte';
	import { onMount, getContext } from 'svelte';
	import { mfaRequest } from '$lib/apis/auths/mfa';
	import type { MfaManagementFlow } from '$lib/components/auth/MfaManagement.svelte';
	const i18n: any = getContext('i18n');
	const showMfaManagement = getContext<(flow: MfaManagementFlow) => void>('showMfaManagement');
	let status: {
		enabled: boolean;
		required: boolean;
		recovery_codes_remaining: number;
		self_service: boolean;
	} | null = null;
	let code = '';
	let recovery = false;
	let busy = false;
	let error = '';
	let reauthenticate = false;
	let show = false;
	const actionButtonClass =
		'text-xs text-base-500 transition-colors hover:text-base-700 disabled:opacity-40 dark:text-base-500 dark:hover:text-base-200';
	const refresh = async () => {
		try {
			status = await mfaRequest('status', undefined, localStorage.token);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	};
	onMount(refresh);
	const signIn = () => {
		localStorage.removeItem('token');
		window.location.href = '/auth?state=logout&form=signin';
	};
	const reportError = (e: unknown) => {
		reauthenticate = e instanceof Error && e.message === 'reauthentication_required';
		error = reauthenticate
			? $i18n.t('Sign in again before changing your authenticator settings.')
			: e instanceof Error
				? e.message
				: String(e);
	};
	const manage = async (replace: boolean) => {
		if (busy) return;
		if (!replace) {
			showMfaManagement({ code, recovery, token: localStorage.token });
			code = '';
			return;
		}
		busy = true;
		error = '';
		try {
			const response = await mfaRequest('replace', { code, recovery }, localStorage.token);
			code = '';
			showMfaManagement({ challenge: response });
		} catch (e) {
			reportError(e);
		} finally {
			busy = false;
		}
	};
	// Voluntary enrollment: start it from this session, and let the shared
	// management flow confirm it without signing the user out.
	const enable = async () => {
		if (busy) return;
		busy = true;
		error = '';
		try {
			const response = await mfaRequest('setup/start', undefined, localStorage.token);
			showMfaManagement({
				challenge: response,
				keepSession: true,
				done: () => {
					void refresh();
				}
			});
		} catch (e) {
			reportError(e);
		} finally {
			busy = false;
		}
	};
	const disable = async () => {
		if (busy) return;
		busy = true;
		error = '';
		try {
			await mfaRequest('disable', { code, recovery: false }, localStorage.token);
			code = '';
			show = false;
			await refresh();
		} catch (e) {
			reportError(e);
		} finally {
			busy = false;
		}
	};
</script>

{#if status?.required || status?.self_service || error}
	<UserSettingSection title={$i18n.t('Multi-factor authentication')}>
		<div class="space-y-2.5 text-xs">
			{#if status}
				<UserSettingRow let:labelId>
					<span slot="label"
						>{status.enabled
							? $i18n.t('Authenticator configured')
							: $i18n.t('Authenticator not configured')}</span
					>
					{#if status.enabled && (status.required || status.self_service)}<button
							id={`${labelId}-control`}
							type="button"
							class={actionButtonClass}
							aria-expanded={show}
							on:click={() => {
								show = !show;
							}}>{show ? $i18n.t('Hide') : $i18n.t('Manage')}</button
						>{:else if !status.enabled && status.self_service && !status.required}<button
							id={`${labelId}-control`}
							type="button"
							class={actionButtonClass}
							disabled={busy}
							on:click={enable}>{$i18n.t('Enable two-factor')}</button
						>{/if}
				</UserSettingRow>
				<p class="text-[0.6875rem] text-base-500 dark:text-base-400">
					{status.enabled
						? $i18n.t('{{COUNT}} recovery codes remaining', {
								COUNT: status.recovery_codes_remaining
							})
						: status.required
							? $i18n.t('Managed by your administrator.')
							: $i18n.t('Add an authenticator app to protect your account with a second factor.')}
				</p>
				{#if show && status.enabled && (status.required || status.self_service)}
					<div class="w-full sm:max-w-md space-y-2.5 py-1">
						<p class="text-[0.6875rem] leading-4 text-base-500 dark:text-base-400">
							{$i18n.t('Verify with a fresh code. Changes sign out all devices.')}
						</p>
						<label class="block text-base-800 dark:text-base-200"
							>{recovery ? $i18n.t('Recovery code') : $i18n.t('Authenticator code')}<input
								class="mt-1 h-7 w-full rounded-lg border border-base-100/50 bg-base-50/40 px-2 text-xs text-base-700 outline-hidden transition-colors focus:border-blue-400 dark:border-base-0/[0.04] dark:bg-base-0/[0.03] dark:text-base-300 dark:focus:border-blue-500"
								autocomplete="one-time-code"
								bind:value={code}
								maxlength={recovery ? 128 : 6}
								inputmode={recovery ? 'text' : 'numeric'}
							/></label
						>
						<label class="flex items-center gap-2 text-[0.6875rem] text-base-500"
							><input
								class="size-3 rounded-sm"
								type="checkbox"
								bind:checked={recovery}
								on:change={() => {
									code = '';
								}}
							/>{$i18n.t('Use a recovery code')}</label
						>
						<div class="flex flex-wrap gap-4">
							<button
								type="button"
								class={actionButtonClass}
								disabled={busy || !code}
								on:click={() => manage(true)}>{$i18n.t('Replace authenticator')}</button
							><button
								type="button"
								class={actionButtonClass}
								disabled={busy || !code}
								on:click={() => manage(false)}>{$i18n.t('Generate recovery codes')}</button
							>
						</div>
						{#if status.self_service && !status.required}
							<div class="space-y-1.5 border-t border-base-100/50 pt-2.5 dark:border-base-0/[0.04]">
								<p class="text-[0.6875rem] leading-4 text-base-500 dark:text-base-400">
									{$i18n.t(
										'Turning two-factor off keeps this session signed in. You can turn it back on at any time.'
									)}
								</p>
								<button
									type="button"
									class="text-xs text-red-600 transition-colors hover:text-red-700 disabled:opacity-40 dark:text-red-400 dark:hover:text-red-300"
									disabled={busy || !code}
									on:click={disable}>{$i18n.t('Turn off two-factor')}</button
								>
							</div>
						{/if}
					</div>
				{/if}
			{/if}
			{#if error}<p role="alert" class="text-[0.6875rem] text-red-500">{error}</p>{/if}
			{#if reauthenticate}<button type="button" class={actionButtonClass} on:click={signIn}
					>{$i18n.t('Sign in again')}</button
				>{/if}
		</div>
	</UserSettingSection>
{/if}
