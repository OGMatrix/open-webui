<script lang="ts">
	import { v4 as uuidv4 } from 'uuid';

	export let label = '';
	export let description = '';
	export let className = '';
	export let labelClassName = '';

	const labelId = `admin-setting-${uuidv4()}`;
</script>

<!-- The label and its control sit at opposite ends of a wide row, which is
     where "which switch belongs to which line" comes from. A band on hover
     ties the two ends together without moving anything. -->
<div
	class="group/setting-row -mx-2 has-[button[id$=-control]:enabled]:[&_label]:cursor-pointer has-[button[id$=-control]:disabled]:[&_label]:cursor-not-allowed flex min-h-7 flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-lg px-2 py-1 transition-colors hover:bg-gray-50 dark:hover:bg-white/[0.03] {className}"
>
	<label
		for={`${labelId}-control`}
		id={labelId}
		class="min-w-0 text-xs text-base-800 transition-colors duration-150 group-hover/setting-row:text-base-900 group-focus-within/setting-row:text-base-900 dark:text-base-200 dark:group-hover/setting-row:text-white dark:group-focus-within/setting-row:text-white {labelClassName}"
	>
		<slot name="label">{label}</slot>
	</label>

	<div class="min-w-0 max-w-full shrink-0">
		<slot {labelId} />
	</div>
</div>

{#if description}
	<p class="-mt-0.5 mb-1 text-[0.6875rem] text-base-500 dark:text-base-400">
		{description}
	</p>
{/if}
