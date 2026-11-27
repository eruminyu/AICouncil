import type { Response } from 'express';
import type { SSEEvent } from '../../shared/types.js';

class SessionEventBus {
  private clients = new Map<string, Set<Response>>();
  private activeRuns = new Map<string, AbortController>();

  subscribe(sessionId: string, res: Response): void {
    let set = this.clients.get(sessionId);
    if (!set) {
      set = new Set();
      this.clients.set(sessionId, set);
    }
    set.add(res);
    this.writeTo(res, { type: 'connected', sessionId });
  }

  unsubscribe(sessionId: string, res: Response): void {
    const set = this.clients.get(sessionId);
    if (!set) return;
    set.delete(res);
    if (set.size === 0) {
      this.clients.delete(sessionId);
    }
  }

  emit(sessionId: string, event: SSEEvent): void {
    const set = this.clients.get(sessionId);
    if (!set) return;
    for (const res of set) {
      this.writeTo(res, event);
    }
  }

  private writeTo(res: Response, event: SSEEvent): void {
    try {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    } catch {
      // client disconnected
    }
  }

  startRun(sessionId: string): AbortController {
    const existing = this.activeRuns.get(sessionId);
    if (existing) {
      throw new Error('이미 이 세션에서 작업이 실행 중입니다.');
    }
    const ctrl = new AbortController();
    this.activeRuns.set(sessionId, ctrl);
    return ctrl;
  }

  endRun(sessionId: string): void {
    this.activeRuns.delete(sessionId);
  }

  isRunning(sessionId: string): boolean {
    return this.activeRuns.has(sessionId);
  }

  abortRun(sessionId: string): boolean {
    const ctrl = this.activeRuns.get(sessionId);
    if (!ctrl) return false;
    ctrl.abort();
    return true;
  }
}

export const eventBus = new SessionEventBus();
