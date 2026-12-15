"""Abuse and cost limits: requests per minute per user (sliding window) and a gate for concurrent requests.
The gateway already limits every client (120 requests a minute); the assistant is stricter because each request can cost model calls.
The daily token budget per user is checked in the orchestrator against SessionStore.tokens_today().
"""
from __future__ import annotations

import time
from collections import deque
from typing import Callable, Deque, Dict


class UserLimiter:
    def __init__(self, per_minute: int, clock: Callable[[], float] = time.monotonic):
        self.per_minute, self.clock = per_minute, clock
        self.windows: Dict[str, Deque[float]] = {}

    def take(self, user: str) -> int:
        """0 when allowed; otherwise the seconds to wait."""
        now = self.clock()
        window = self.windows.setdefault(user, deque())
        while window and now - window[0] >= 60:
            window.popleft()
        if len(window) < self.per_minute:
            window.append(now)
            return 0
        return max(1, int(60 - (now - window[0])) + 1)

    def sweep(self) -> None:
        now = self.clock()
        for user in [u for u, w in self.windows.items() if not w or now - w[-1] >= 60]:
            del self.windows[user]


class ConcurrencyGate:
    """Limits requests in progress. An asyncio service is single-threaded, so a plain counter is enough."""

    def __init__(self, limit: int):
        self.limit, self.active = limit, 0

    def try_enter(self) -> bool:
        if self.active >= self.limit:
            return False
        self.active += 1
        return True

    def leave(self) -> None:
        self.active = max(0, self.active - 1)
