import { writable } from 'svelte/store';

/**
 * The turn the context replay viewer is showing, or null when it is closed.
 *
 * A store rather than a prop chain: the trigger sits on every assistant
 * message's stats row, deep inside the message tree, while the viewer is one
 * modal the chat mounts once. Wiring a callback from the chat down to a leaf
 * component would thread it through five layers that have no other business
 * with it.
 */
export const replayMessageId = writable<string | null>(null);

export const openContextReplay = (messageId: string): void => {
	replayMessageId.set(messageId);
};

export const closeContextReplay = (): void => {
	replayMessageId.set(null);
};