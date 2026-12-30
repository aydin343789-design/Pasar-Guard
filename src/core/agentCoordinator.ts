/**
 * Tiny event-driven coordinator for local Pasargad agents.
 * No timers, workers, network calls, or external dependencies.
 */

export type AgentEvent =
  | 'app:visible'
  | 'network:online'
  | 'maintenance:tick';

export interface AgentEventContext {
  event: AgentEvent;
  at: number;
  generation: number;
}

export type AgentHandler = (context: AgentEventContext) => void | Promise<void>;

interface RegisteredHandler {
  id: string;
  events: ReadonlySet<AgentEvent>;
  handler: AgentHandler;
  priority: number;
}

export class AgentCoordinator {
  private handlers = new Map<string, RegisteredHandler>();
  private generation = 0;
  private dispatching = false;
  private pending: AgentEvent | null = null;

  register(
    id: string,
    events: readonly AgentEvent[],
    handler: AgentHandler,
    priority = 0,
  ): () => void {
    if (!id || this.handlers.has(id)) throw new Error(`Duplicate agent handler: ${id}`);
    this.handlers.set(id, { id, events: new Set(events), handler, priority });
    return () => this.handlers.delete(id);
  }

  stop(): void {
    this.generation += 1;
    this.pending = null;
  }

  async dispatch(event: AgentEvent): Promise<void> {
    if (this.dispatching) {
      // Coalesce bursts: keep only the latest event instead of building a queue.
      this.pending = event;
      return;
    }
    this.dispatching = true;
    const generation = this.generation;
    try {
      let next: AgentEvent | null = event;
      while (next && generation === this.generation) {
        const current = next;
        next = null;
        const context: AgentEventContext = { event: current, at: Date.now(), generation };
        const handlers = [...this.handlers.values()]
          .filter((entry) => entry.events.has(current))
          .sort((a, b) => b.priority - a.priority);
        for (const entry of handlers) {
          if (generation !== this.generation) return;
          await entry.handler(context);
        }
        if (generation === this.generation) {
          next = this.pending;
          this.pending = null;
        }
      }
    } finally {
      this.dispatching = false;
      // A fresh lifecycle may have queued one event while an old handler
      // was still awaiting I/O. Resume that single coalesced event safely.
      const pending = this.pending;
      this.pending = null;
      if (pending) void this.dispatch(pending);
    }
  }

  get size(): number {
    return this.handlers.size;
  }
}
