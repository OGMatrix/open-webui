<script lang="ts">
	import OutputDetailStep from './OutputDetailStep.svelte';
	import { readStepLayout, runParts } from '$lib/utils/stepLayout';
	import { commentSurface, contentHash } from '$lib/components/comments/anchors';
	import { getContext, onDestroy } from 'svelte';
	import Collapsible from '$lib/components/common/Collapsible.svelte';
	import FileItem from '$lib/components/common/FileItem.svelte';
	import Image from '$lib/components/common/Image.svelte';
	import ToolOutputFile from './ToolOutputFile.svelte';
	import VisualizationToolCall from './VisualizationToolCall.svelte';
	import { resolveChatMessageToolCall } from '$lib/apis/chats';
	import { settings } from '$lib/stores';
	import { toast } from 'svelte-sonner';

	import Markdown from './Markdown.svelte';
	import ConsecutiveDetailsGroup from './Markdown/ConsecutiveDetailsGroup.svelte';
	import ContextCompactionLabel from './ContextCompactionLabel.svelte';
	import {
		buildOutputDisplayItems,
		foldOutputSteps,
		isToolStepToken,
		type OutputDisplayItem,
		type OutputItem
	} from './structuredOutput';

	export let id = '';
	export let chatId = '';
	export let messageId = '';
	export let output: OutputItem[] = [];
	export let items: OutputDisplayItem[] | null = null;
	export let responseStartedAt: number | null = null;
	export let responseEndedAt: number | null = null;
	export let done = true;
	export let model = null;
	export let save = false;
	export let preview = false;
	export let commentToolbarId: string | undefined = undefined;
	export let compactPreview = false;
	export let renderMarkdown = true;
	export let editCodeBlock = true;
	export let topPadding = false;
	export let allowEmbeds = false;
	export let allowToolApproval: boolean = false;
	export let sourceIds: string[] = [];
	export let formatMessageContent: (content: string) => string = (content) => content;
	export let onSave: any = () => {};
	export let onSourceClick: any = () => {};
	export let onOpenPath: ((path: string) => void) | null = null;
	export let onTaskClick: any = () => {};
	export let onUpdate: any = () => {};
	export let onPreview: any = () => {};
	export let onToolCallResolved: any = () => {};

	const i18n = getContext<typeof import('$lib/i18n').default>('i18n');
	const stepsTitle: any = '';
	let resolvingCallId = '';

	const resolveToolCall = async (callId: string, approved: boolean) => {
		if (!chatId || !messageId || !callId || resolvingCallId) {
			return;
		}

		resolvingCallId = callId;
		try {
			const res = await resolveChatMessageToolCall(
				localStorage.token,
				chatId,
				messageId,
				callId,
				approved ? 'approve' : 'reject'
			);
			onToolCallResolved(res);
		} catch (err) {
			toast.error(String(err));
		} finally {
			resolvingCallId = '';
		}
	};

	$: detailButtonClassName = `py-0.5 ${
		compactPreview ? 'text-xs' : 'text-[0.90625rem]'
	} text-base-400 dark:text-base-500 hover:text-base-500 dark:hover:text-base-400 transition`;

	/**
	 * How the steps are laid out; see utils/stepLayout. Read straight from the
	 * settings in both places rather than one from the other: a reactive value
	 * derived from another reactive value has been seen stale on first render
	 * in this codebase.
	 */
	$: stepLayout = readStepLayout($settings);
	$: baseDisplayItems = buildOutputDisplayItems(
		output,
		done,
		readStepLayout($settings)
	) as OutputDisplayItem[];
	// Upstream folds the built steps into one row above the answer when
	// collapseIntermediateSteps is on; the fork layout decides what the steps
	// look like before that.
	$: displayItems =
		items ??
		($settings?.collapseIntermediateSteps ? foldOutputSteps(baseDisplayItems) : baseDisplayItems);

	// Ticks the "Working for" row while a folded reply streams.
	let now = Date.now() / 1000;
	let clock: ReturnType<typeof setInterval> | undefined;
	$: if (!done && displayItems[0]?.type === 'steps') {
		clock ??= setInterval(() => (now = Date.now() / 1000), 1000);
	} else if (clock) {
		clearInterval(clock);
		clock = undefined;
	}
	onDestroy(() => clearInterval(clock));

	$: stepsAttributes = {
		type: 'steps',
		done: done ? 'true' : 'false',
		duration:
			responseStartedAt === null
				? null
				: done
					? responseEndedAt === null
						? null
						: responseEndedAt - responseStartedAt
					: Math.max(0, now - responseStartedAt)
	} as any;
</script>

{#each displayItems as displayItem (displayItem.id)}
	{#if displayItem.type === 'message'}
		{#if renderMarkdown}
			<div
				class="markdown-prose"
				use:commentSurface={{
					resource_type: 'chat',
					resource_id: chatId,
					target_type: 'chat_message',
					target_id: messageId,
					surface_id: displayItem.id,
					content_hash: () => contentHash(displayItem.text),
					enabled: done && !compactPreview && !!chatId,
					toolbar_id: commentToolbarId
				}}
			>
				<Markdown
					id={`${id}-${displayItem.id}`}
					{chatId}
					{messageId}
					content={formatMessageContent(displayItem.text)}
					{onOpenPath}
					{model}
					{save}
					{preview}
					{compactPreview}
					{done}
					{allowEmbeds}
					{editCodeBlock}
					{topPadding}
					{sourceIds}
					{onSourceClick}
					{onTaskClick}
					{onToolCallResolved}
					{onSave}
					{onUpdate}
					{onPreview}
				/>
			</div>
		{:else}
			<div
				class="whitespace-pre-wrap text-[0.90625rem]"
				use:commentSurface={{
					resource_type: 'chat',
					resource_id: chatId,
					target_type: 'chat_message',
					target_id: messageId,
					surface_id: displayItem.id,
					content_hash: () => contentHash(displayItem.text),
					enabled: done && !compactPreview && !!chatId,
					toolbar_id: commentToolbarId
				}}
			>
				{displayItem.text}
			</div>
		{/if}
	{:else if displayItem.type === 'visualization'}
		<VisualizationToolCall
			call={displayItem.call}
			result={displayItem.result}
			{chatId}
			{messageId}
			messageDone={done}
			{allowEmbeds}
			{compactPreview}
			resolvable={!!chatId && !!messageId && (save || allowToolApproval)}
			resolving={resolvingCallId === (displayItem.call.call_id ?? displayItem.call.id)}
			onResolve={(approved) =>
				resolveToolCall(displayItem.call.call_id ?? displayItem.call.id ?? '', approved)}
		/>
	{:else if displayItem.type === 'image'}
		<Image src={displayItem.src} alt={$i18n.t('Generated Image')} />
	{:else if displayItem.type === 'detail_group'}
		<ConsecutiveDetailsGroup
			id={`${id}-${displayItem.id}`}
			tokens={displayItem.tokens}
			messageDone={done}
			{compactPreview}
			{allowEmbeds}
			resolvable={!!chatId && !!messageId && (save || allowToolApproval)}
			{resolvingCallId}
			onResolve={resolveToolCall}
		>
			<div slot="content">
				<!--
					Each step on its own, unless tool grouping folds the bursts of
					back-to-back calls inside this run. A burst is a group of its own,
					which leaves its embeds to this one: this group already shows every
					embed of the run, and a burst showing them too would show them twice.
				-->
				{#each runParts(displayItem.tokens, stepLayout, isToolStepToken) as part, partIndex}
					{#if part.kind === 'tools'}
						<ConsecutiveDetailsGroup
							id={`${id}-${displayItem.id}-burst-${partIndex}`}
							tokens={part.items}
							messageDone={done}
							{compactPreview}
							allowEmbeds={false}
							resolvable={!!chatId && !!messageId && (save || allowToolApproval)}
							{resolvingCallId}
							onResolve={resolveToolCall}
						>
							<div slot="content">
								{#each part.items as detailToken, burstIndex}
									<OutputDetailStep
										id={`${id}-${displayItem.id}-${partIndex}-${burstIndex}`}
										token={detailToken}
										grouped={true}
										buttonClassName={detailButtonClassName}
										{chatId}
										{messageId}
										{done}
										{allowEmbeds}
										{save}
										{preview}
										{compactPreview}
										{editCodeBlock}
										resolvable={!!chatId && !!messageId && (save || allowToolApproval)}
										resolving={resolvingCallId === detailToken.attributes?.id}
										onResolve={(approved) =>
											resolveToolCall(detailToken.attributes?.id ?? '', approved)}
										{onToolCallResolved}
									/>
								{/each}
							</div>
						</ConsecutiveDetailsGroup>
					{:else}
						<OutputDetailStep
							id={`${id}-${displayItem.id}-${partIndex}`}
							token={part.item}
							grouped={true}
							buttonClassName={detailButtonClassName}
							{chatId}
							{messageId}
							{done}
							{save}
							{preview}
							{compactPreview}
							{editCodeBlock}
							resolvable={!!chatId && !!messageId && (save || allowToolApproval)}
							resolving={resolvingCallId === part.item.attributes?.id}
							onResolve={(approved) => resolveToolCall(part.item.attributes?.id ?? '', approved)}
							{onToolCallResolved}
						/>
					{/if}
				{/each}
			</div>
		</ConsecutiveDetailsGroup>
	{:else if displayItem.type === 'file'}
		{#if displayItem.item?.displayed || ($settings?.machineFileDisplay ?? $settings?.terminalFileDisplay) === 'inline'}
			<ToolOutputFile item={displayItem.item} {chatId} modelId={model?.id ?? null} />
		{/if}
	{:else if displayItem.type === 'resource'}
		<div class="my-1.5 max-w-full">
			<FileItem
				item={displayItem.item}
				name={displayItem.item.name}
				type={displayItem.item.type}
				size={0}
				small={true}
			/>
		</div>
	{:else if displayItem.type === 'steps'}
		<Collapsible
			title={stepsTitle}
			attributes={stepsAttributes}
			open={!done}
			messageDone={done}
			className="w-full"
			buttonClassName={detailButtonClassName}
		>
			<div slot="content">
				<svelte:self
					id={`${id}-${displayItem.id}`}
					{chatId}
					{messageId}
					items={displayItem.items}
					{done}
					{model}
					{save}
					{preview}
					{commentToolbarId}
					{compactPreview}
					{renderMarkdown}
					{editCodeBlock}
					{topPadding}
					{allowEmbeds}
					{allowToolApproval}
					{sourceIds}
					{formatMessageContent}
					{onOpenPath}
					{onSave}
					{onSourceClick}
					{onTaskClick}
					{onUpdate}
					{onPreview}
					{onToolCallResolved}
				/>
			</div>
		</Collapsible>
	{:else if displayItem.type === 'context_compaction'}
		<!-- A finished reply can't still be compacting; its run was stopped first. -->
		{#if displayItem.status !== 'in_progress' || !done}
			<ContextCompactionLabel
				summary={displayItem.summary}
				status={displayItem.status}
				{compactPreview}
			/>
		{/if}
	{:else}
		{@const detailToken = displayItem.token}
		<OutputDetailStep
			id={`${id}-${displayItem.id}`}
			token={detailToken}
			className="w-full space-y-2"
			buttonClassName={detailButtonClassName}
			{chatId}
			{messageId}
			{done}
			{allowEmbeds}
			{save}
			{preview}
			{compactPreview}
			{editCodeBlock}
			resolvable={!!chatId && !!messageId && (save || allowToolApproval)}
			resolving={resolvingCallId === detailToken.attributes?.id}
			onResolve={(approved) => resolveToolCall(detailToken.attributes?.id ?? '', approved)}
			{onToolCallResolved}
		/>
	{/if}
{/each}
