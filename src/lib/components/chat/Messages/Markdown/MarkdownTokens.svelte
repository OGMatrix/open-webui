<script lang="ts">
	import { decode } from 'html-entities';
	import { onMount, getContext } from 'svelte';
	import type { Readable } from 'svelte/store';
	import type { Action } from 'svelte/action';
	const i18n = getContext('i18n');
	const exporting = getContext('exporting');
	const markdown = getContext<
		| {
				document?: boolean;
				taskEnabled?: Readable<boolean>;
				onTaskClick?: (event: {
					item: Tokens.ListItem;
					checked: boolean;
					input: HTMLInputElement;
				}) => void;
				lexer?: (source: string) => Token[];
				renderHtml?: Action<HTMLElement, { id: string; tokens: Token[]; top: boolean }>;
		  }
		| undefined
	>('markdown');

	const taskEnabled = markdown?.taskEnabled;

	import { type Token, type Tokens } from 'marked';
	import { v4 as uuidv4 } from 'uuid';
	import { unescapeHtml } from '$lib/utils';
	import { resolveChatMessageToolCall } from '$lib/apis/chats';

	import { WEBUI_BASE_URL } from '$lib/constants';
	import { settings } from '$lib/stores';
	import { toast } from 'svelte-sonner';

	import CodeBlock from '$lib/components/chat/Messages/CodeBlock.svelte';
	import MarkdownInlineTokens from '$lib/components/chat/Messages/Markdown/MarkdownInlineTokens.svelte';
	import KatexRenderer from './KatexRenderer.svelte';
	import AlertRenderer, { alertComponent } from './AlertRenderer.svelte';
	import Collapsible from '$lib/components/common/Collapsible.svelte';
	import ToolCallDisplay from '$lib/components/common/ToolCallDisplay.svelte';
	import Tooltip from '$lib/components/common/Tooltip.svelte';
	import ConsecutiveDetailsGroup from './ConsecutiveDetailsGroup.svelte';
	import {
		getDisplayTokens,
		isGroupableDetailToken,
		isSpacingToken,
		isToolStepToken
	} from '$lib/utils/markdownGrouping';
	import { readStepLayout, runParts } from '$lib/utils/stepLayout';

	import HtmlToken from './HTMLToken.svelte';
	import ColonFenceBlock from './ColonFenceBlock.svelte';
	import MarkdownTable from './MarkdownTable.svelte';

	export let id: string;
	export let chatId = '';
	export let messageId = '';
	export let tokens: Token[];
	export let top = true;
	export let attributes = {};
	export let sourceIds = [];

	export let done = true;

	export let save = false;
	export let preview = false;
	export let compactPreview = false;

	export let paragraphTag = 'p';

	export let editCodeBlock = true;
	export let topPadding = false;
	export let allowEmbeds = false;

	export let onSave: Function = () => {};
	export let onUpdate: Function = () => {};
	export let onPreview: Function = () => {};

	export let onTaskClick: Function = () => {};
	export let onSourceClick: Function = () => {};
	export let onOpenPath: ((path: string) => void) | null = null;
	export let onToolCallResolved: Function = () => {};

	const taskId = `task-${uuidv4()}`;

	const headerComponent = (depth: number) => {
		return 'h' + depth;
	};

	const getDetailTextContent = (token) => {
		return decode(token?.text || '')
			.replace(/<summary>.*?<\/summary>/gi, '')
			.trim();
	};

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
	$: displayTokens = getDisplayTokens(tokens, readStepLayout($settings));
	$: renderHtml = tokens.some((token) => token.type === 'html') ? markdown?.renderHtml : undefined;
	$: singlePlainBlock =
		displayTokens.length === 1 &&
		(displayTokens[0]?.type === 'paragraph' || displayTokens[0]?.type === 'text');
</script>

<!--
	One step inside a group -- a tool call, a thought, a code run, or a note
	written between them. A snippet rather than a component of its own, so that
	a burst of tool calls folded inside a run renders its steps the same way
	and shares this component's resolving state with the run around it: a call
	being allowed from one is disabled in the other.
-->
{#snippet groupedStep(detailToken: any, stepId: string)}
	{@const textContent = getDetailTextContent(detailToken)}

	{#if isSpacingToken(detailToken)}
		<!--
			Blank space between two blocks, carried along so nothing is lost or
			reordered. It shows nothing at the top level, and shows nothing here:
			wrapped as a note it left a gap only between the steps a blank line
			happened to separate.
		-->
	{:else if !isGroupableDetailToken(detailToken)}
		<!--
			A note the assistant wrote between two tool calls. It is folded in
			with them because more calls followed it, so it was written while
			working rather than as the answer -- but it is still prose, and it
			renders as prose.
		-->
		<div class="my-1 text-sm">
			<svelte:self
				id={`${stepId}-note`}
				{chatId}
				{messageId}
				tokens={[detailToken]}
				{done}
				{allowEmbeds}
				{save}
				{preview}
				{onPreview}
				{compactPreview}
				{editCodeBlock}
				{onTaskClick}
				{sourceIds}
				{onSourceClick}
				{onOpenPath}
			/>
		</div>
	{:else if detailToken?.attributes?.type === 'tool_calls'}
		<ToolCallDisplay
			id={`${stepId}-tc`}
			attributes={detailToken.attributes}
			resultContent={getDetailTextContent(detailToken)}
			grouped={true}
			resolvable={!!chatId && !!messageId && save}
			resolving={resolvingCallId === detailToken.attributes?.id}
			onResolve={(approved) => resolveToolCall(detailToken.attributes?.id ?? '', approved)}
			open={$settings?.expandDetails ?? false}
			className="w-full"
			buttonClassName={detailButtonClassName}
		/>
	{:else if textContent.length > 0}
		<Collapsible
			title={detailToken.summary}
			open={$settings?.expandDetails ?? false}
			attributes={detailToken?.attributes}
			messageDone={done}
			className="w-full"
			buttonClassName={detailButtonClassName}
			dir="auto"
		>
			<div class="mb-1.5" slot="content">
				<svelte:self
					id={`${stepId}-d`}
					{chatId}
					{messageId}
					tokens={detailToken.tokens ?? []}
					attributes={detailToken?.attributes}
					{done}
					{allowEmbeds}
					{save}
					{preview}
					{onPreview}
					{compactPreview}
					{editCodeBlock}
					{onTaskClick}
					{sourceIds}
					{onSourceClick}
					{onOpenPath}
				/>
			</div>
		</Collapsible>
	{:else}
		<Collapsible
			title={detailToken.summary}
			open={false}
			disabled={true}
			attributes={detailToken?.attributes}
			messageDone={done}
			className="w-full"
			buttonClassName={detailButtonClassName}
			dir="auto"
		/>
	{/if}
{/snippet}

<!-- {JSON.stringify(tokens)} -->
{#if renderHtml}
	<div class="contents" use:renderHtml={{ id, tokens, top }}></div>
{/if}
{#each renderHtml ? [] : displayTokens as token, tokenIdx (tokenIdx)}
	{#if token.type === 'hr'}
		<hr class="border-base-100/30 dark:border-base-850/30" />
	{:else if token.type === 'heading'}
		<svelte:element this={headerComponent(token.depth)} dir="auto">
			<MarkdownInlineTokens
				id={`${id}-${tokenIdx}-h`}
				tokens={token.tokens}
				{done}
				{sourceIds}
				{onSourceClick}
				{onOpenPath}
			/>
		</svelte:element>
	{:else if token.type === 'code'}
		{#if markdown?.document || token.codeBlockStyle !== 'indented'}
			<CodeBlock
				id={`${id}-${tokenIdx}`}
				className={markdown?.document ? 'document-code-block' : ''}
				collapsed={markdown?.document || exporting
					? false
					: ($settings?.collapseCodeBlocks ?? false)}
				{token}
				lang={token?.lang ?? ''}
				code={token?.text ?? ''}
				{attributes}
				save={save && !markdown?.document}
				preview={preview && !markdown?.document}
				run={!markdown?.document}
				edit={editCodeBlock && !markdown?.document}
				stickyButtonsClassName={topPadding ? 'top-10' : 'top-0'}
				onSave={(value) => {
					onSave({
						raw: token.raw,
						oldContent: token.text,
						newContent: value
					});
				}}
				{onUpdate}
				{onPreview}
			/>
		{:else}
			{token.text}
		{/if}
	{:else if token.type === 'table'}
		<MarkdownTable {id} {token} {tokenIdx} {done} {sourceIds} {onSourceClick} {onOpenPath} />
	{:else if token.type === 'blockquote'}
		{@const alert = alertComponent(token, markdown?.lexer)}
		{#if alert}
			<AlertRenderer {token} {alert} {allowEmbeds} />
		{:else}
			<blockquote dir="auto">
				<svelte:self
					id={`${id}-${tokenIdx}`}
					{chatId}
					{messageId}
					tokens={token.tokens}
					{done}
					{allowEmbeds}
					{save}
					{preview}
					{onPreview}
					{compactPreview}
					{editCodeBlock}
					{onTaskClick}
					{sourceIds}
					{onSourceClick}
					{onOpenPath}
					{onToolCallResolved}
				/>
			</blockquote>
		{/if}
	{:else if token.type === 'list'}
		{#if token.ordered}
			<ol start={token.start || 1} dir="auto">
				{#each token.items as item, itemIdx}
					<li
						dir="auto"
						class="text-start"
						id={item?.task ? `${taskId}-${tokenIdx}-${itemIdx}` : undefined}
					>
						{#if item?.task}
							<input
								class="task-checkbox translate-y-[1px] -translate-x-1 [&:dir(rtl)]:translate-x-1 flex-shrink-0"
								type="checkbox"
								disabled={markdown?.document && !$taskEnabled}
								checked={item.checked}
								aria-labelledby={`${taskId}-${tokenIdx}-${itemIdx}`}
								on:change={(e) => {
									(markdown?.onTaskClick ?? onTaskClick)({
										id: id,
										token: token,
										tokenIdx: tokenIdx,
										item: item,
										itemIdx: itemIdx,
										input: e.currentTarget,
										checked: e.currentTarget.checked
									});
								}}
							/>
						{/if}

						<svelte:self
							id={`${id}-${tokenIdx}-${itemIdx}`}
							{chatId}
							{messageId}
							tokens={item.tokens}
							top={item.task || token.loose}
							{done}
							{allowEmbeds}
							{save}
							{preview}
							{onPreview}
							{compactPreview}
							{editCodeBlock}
							{onTaskClick}
							{sourceIds}
							{onSourceClick}
							{onOpenPath}
						/>
					</li>
				{/each}
			</ol>
		{:else}
			<ul dir="auto" class="">
				{#each token.items as item, itemIdx}
					<li
						dir="auto"
						class="text-start {item?.task ? 'relative list-none' : ''}"
						id={item?.task ? `${taskId}-${tokenIdx}-${itemIdx}` : undefined}
					>
						{#if item?.task}
							<input
								class="task-checkbox"
								type="checkbox"
								disabled={markdown?.document && !$taskEnabled}
								checked={item.checked}
								aria-labelledby={`${taskId}-${tokenIdx}-${itemIdx}`}
								on:change={(e) => {
									(markdown?.onTaskClick ?? onTaskClick)({
										id: id,
										token: token,
										tokenIdx: tokenIdx,
										item: item,
										itemIdx: itemIdx,
										input: e.currentTarget,
										checked: e.currentTarget.checked
									});
								}}
							/>

							<div class="task-content">
								<svelte:self
									id={`${id}-${tokenIdx}-${itemIdx}`}
									{chatId}
									{messageId}
									tokens={item.tokens}
									top={item.task || token.loose}
									{done}
									{allowEmbeds}
									{save}
									{preview}
									{onPreview}
									{compactPreview}
									{editCodeBlock}
									{onTaskClick}
									{sourceIds}
									{onSourceClick}
									{onOpenPath}
								/>
							</div>
						{:else}
							<svelte:self
								id={`${id}-${tokenIdx}-${itemIdx}`}
								{chatId}
								{messageId}
								tokens={item.tokens}
								top={item.task || token.loose}
								{done}
								{allowEmbeds}
								{save}
								{preview}
								{onPreview}
								{compactPreview}
								{editCodeBlock}
								{onTaskClick}
								{sourceIds}
								{onSourceClick}
								{onOpenPath}
							/>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	{:else if token.type === 'detail_group'}
		<ConsecutiveDetailsGroup
			id={`${id}-${tokenIdx}-detail-group`}
			tokens={token.items}
			messageDone={done}
			{compactPreview}
			{allowEmbeds}
			resolvable={!!chatId && !!messageId && save}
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
				{#each runParts(token.items, stepLayout, isToolStepToken, isSpacingToken) as part, partIdx}
					{#if part.kind === 'tools'}
						<ConsecutiveDetailsGroup
							id={`${id}-${tokenIdx}-${partIdx}-burst`}
							tokens={part.items}
							messageDone={done}
							{compactPreview}
							allowEmbeds={false}
							resolvable={!!chatId && !!messageId && save}
							{resolvingCallId}
							onResolve={resolveToolCall}
						>
							<div slot="content">
								{#each part.items as detailToken, burstIdx}
									{@render groupedStep(detailToken, `${id}-${tokenIdx}-${partIdx}-${burstIdx}`)}
								{/each}
							</div>
						</ConsecutiveDetailsGroup>
					{:else}
						{@render groupedStep(part.item, `${id}-${tokenIdx}-${partIdx}`)}
					{/if}
				{/each}
			</div>
		</ConsecutiveDetailsGroup>
	{:else if token.type === 'details'}
		{@const textContent = getDetailTextContent(token)}

		{#if token?.attributes?.type === 'tool_calls'}
			<!-- Tool calls have dedicated handling with ToolCallDisplay component -->
			<ToolCallDisplay
				id={`${id}-${tokenIdx}-tc`}
				attributes={token.attributes}
				resultContent={getDetailTextContent(token)}
				{allowEmbeds}
				resolvable={!!chatId && !!messageId && save}
				resolving={resolvingCallId === token.attributes?.id}
				onResolve={(approved) => resolveToolCall(token.attributes?.id ?? '', approved)}
				open={$settings?.expandDetails ?? false}
				className="w-full space-y-2"
				buttonClassName={detailButtonClassName}
			/>
		{:else if textContent.length > 0}
			<Collapsible
				title={token.summary}
				open={$settings?.expandDetails ?? false}
				attributes={token?.attributes}
				messageDone={done}
				className="w-full space-y-2"
				buttonClassName={detailButtonClassName}
				dir="auto"
			>
				<div class=" mb-1.5" slot="content">
					<svelte:self
						id={`${id}-${tokenIdx}-d`}
						{chatId}
						{messageId}
						tokens={token.tokens ?? []}
						attributes={token?.attributes}
						{done}
						{allowEmbeds}
						{save}
						{preview}
						{onPreview}
						{compactPreview}
						{editCodeBlock}
						{onTaskClick}
						{sourceIds}
						{onSourceClick}
						{onOpenPath}
					/>
				</div>
			</Collapsible>
		{:else}
			<Collapsible
				title={token.summary}
				open={false}
				disabled={true}
				attributes={token?.attributes}
				messageDone={done}
				className="w-full space-y-2"
				buttonClassName={detailButtonClassName}
				dir="auto"
			/>
		{/if}
	{:else if token.type === 'html'}
		<HtmlToken {id} {token} {onSourceClick} />
	{:else if token.type === 'iframe'}
		<iframe
			src="{WEBUI_BASE_URL}/api/v1/files/{token.fileId}/content"
			title={token.fileId}
			width="100%"
			frameborder="0"
			on:load={(e) => {
				try {
					e.currentTarget.style.height =
						e.currentTarget.contentWindow.document.body.scrollHeight + 20 + 'px';
				} catch {}
			}}
		></iframe>
	{:else if token.type === 'paragraph'}
		{#if paragraphTag == 'span'}
			<span dir="auto">
				<MarkdownInlineTokens
					id={`${id}-${tokenIdx}-p`}
					tokens={token.tokens ?? []}
					{done}
					{sourceIds}
					{onSourceClick}
					{onOpenPath}
				/>
			</span>
		{:else}
			<p dir="auto" class={singlePlainBlock ? '!my-0' : ''}>
				<MarkdownInlineTokens
					id={`${id}-${tokenIdx}-p`}
					tokens={token.tokens ?? []}
					{done}
					{sourceIds}
					{onSourceClick}
					{onOpenPath}
				/>
			</p>
		{/if}
	{:else if token.type === 'text'}
		{#if top}
			<p class={singlePlainBlock ? '!my-0' : ''}>
				{#if token.tokens}
					<MarkdownInlineTokens
						id={`${id}-${tokenIdx}-t`}
						tokens={token.tokens}
						{done}
						{sourceIds}
						{onSourceClick}
						{onOpenPath}
					/>
				{:else}
					{unescapeHtml(token.text)}
				{/if}
			</p>
		{:else if token.tokens}
			<MarkdownInlineTokens
				id={`${id}-${tokenIdx}-p`}
				tokens={token.tokens ?? []}
				{done}
				{sourceIds}
				{onSourceClick}
				{onOpenPath}
			/>
		{:else}
			{unescapeHtml(token.text)}
		{/if}
	{:else if token.type === 'inlineKatex'}
		{#if token.text}
			<KatexRenderer content={token.text} displayMode={token?.displayMode ?? false} />
		{/if}
	{:else if token.type === 'blockKatex'}
		{#if token.text}
			<KatexRenderer content={token.text} displayMode={token?.displayMode ?? false} />
		{/if}
	{:else if token.type === 'colonFence'}
		<ColonFenceBlock
			id={`${id}-${tokenIdx}`}
			{token}
			{tokenIdx}
			{done}
			{allowEmbeds}
			{editCodeBlock}
			{sourceIds}
			{onTaskClick}
			{onSourceClick}
		/>
	{:else if token.type === 'space'}
		<!-- skip -->
	{:else}
		{console.log('Unknown token', token)}
	{/if}
{/each}

<style>
	/* Reserve marker space on each item's start side, independently of the list's direction. */
	ul,
	ol {
		padding-inline: 0;
	}

	li {
		margin-inline-start: 1.5em;
	}

	ul > li > input.task-checkbox {
		position: absolute;
		inset-inline-start: -1.5em;
		top: calc((1lh - 0.875rem) / 2);
		margin: 0;
	}

	input.task-checkbox::after {
		inset: 0;
		width: auto;
		height: auto;
		background-size: 100% 100%;
	}

	input.task-checkbox:checked ~ :global(p),
	input.task-checkbox:checked ~ .task-content > :global(p) {
		opacity: 0.55;
		text-decoration-line: line-through;
	}
	:global(:where(html.high-contrast)) input.task-checkbox:checked ~ :global(p),
	:global(:where(html.high-contrast)) input.task-checkbox:checked ~ .task-content > :global(p) {
		opacity: 1;
	}

	.task-content > :global(p:first-child) {
		margin-top: 0;
	}
</style>
