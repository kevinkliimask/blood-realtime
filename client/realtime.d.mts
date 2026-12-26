export type Json = string | number | boolean | null | readonly Json[] | {
    [key: string]: Json;
};
export interface Cursor {
    readonly id: string;
    readonly stream: string;
    readonly revision: bigint;
}
export interface Subscription {
    readonly cursor: Cursor | null;
    /** Discard the resume position and request a new snapshot. */
    reset(): void;
    /** Stop delivery and cancel pending retries. */
    close(): void;
}
export interface SocketSubscription<Command> extends Subscription {
    reconnect(): void;
    /** False when disconnected or a previous write is still buffered. */
    send(value: Command): boolean;
}
declare const dataEvents: readonly ['snapshot', 'update', 'latest'];
type DataEvent = typeof dataEvents[number];
type SignalHandlers<Signals> = {
    [K in keyof Signals]?: (data: Signals[K], cursor: Cursor | null) => void;
} & Partial<Record<DataEvent | 'open' | 'error', never>>;
interface StreamOptions<Snapshot, Update, Signals> {
    /** Apply synchronously. Throw to keep the last cursor and request a snapshot. */
    onSnapshot: (data: Snapshot, next: Cursor) => void;
    onUpdate: (data: Update, next: Cursor) => void;
    /** Runs before duplicate suppression, including inherited SSE IDs. */
    validateUpdate?: (data: Update, id: string, current: Cursor) => void;
    signals?: SignalHandlers<Signals>;
    onRetry?: (error?: unknown) => void;
    /** Initial retry ceiling in milliseconds (1–30000, default 1000). */
    retryMs?: number;
}
export interface EventStreamOptions<Snapshot, Update, Signals = Record<string, unknown>> extends StreamOptions<Snapshot, Update, Signals> {
    onOpen?: () => void;
    onClose?: () => void;
}
export interface SocketStreamOptions<Snapshot, Update, Signals = Record<string, unknown>> extends StreamOptions<Snapshot, Update, Signals> {
    /** Synchronous fields for the opening message. The client supplies last. */
    hello?: () => Record<string, unknown>;
    beforeReconnect?: (signal: AbortSignal) => void | Promise<void>;
}
/**
 * Check one stream event against the last applied cursor, initially null.
 * Skip a null result (duplicate update). Commit the returned cursor only
 * after applying the payload. On failure request a fresh snapshot.
 */
export declare function nextCursor(current: Cursor | null, event: DataEvent, id: string): Cursor | null;
/** Subscribe to named JSON events. Native EventSource owns normal retries. */
export declare function eventStream<Snapshot = unknown, Update = unknown, Signals = Record<string, unknown>>(url: string | URL, options: EventStreamOptions<Snapshot, Update, Signals>): Subscription;
/** Follow JSON {event, id, data} frames and resume with the last applied ID. */
export declare function socketStream<Snapshot = unknown, Update = unknown, Signals = Record<string, unknown>, Command = Json>(url: string | URL, options: SocketStreamOptions<Snapshot, Update, Signals>): SocketSubscription<Command>;
export {};
