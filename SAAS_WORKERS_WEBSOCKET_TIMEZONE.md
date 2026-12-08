# SaaS Workers, WebSocket and Timezone Migration

## Implemented
- Timer alert, PS5 no-show and PS5 reservation-cutoff workers now have SaaS-aware execution paths.
- Worker passes enumerate only active clubs with trial/active/grace subscriptions whose expiry is still in the future.
- Each worker pass binds the target tenant database and that club's IANA timezone, then resets both contexts in `finally`.
- SaaS lifespan starts and cancels the worker tasks; the legacy app startup behavior remains separate.
- WebSocket connections are grouped by `club_id`; timer and session-ended events are broadcast only to connections in that club.
- WebSocket authentication uses the SaaS JWT secret and requires `scope=club`, a valid club ID, an active subscription and an active user.
- WebSocket replay reads timer alerts and recently ended sessions only from the authenticated club database.
- REST request and WebSocket timezone context now uses the timezone saved in the platform club registry. Legacy mode continues to use `CLUB_TIMEZONE`.

## Important limitations
- This is in-process worker scheduling. Multiple deployed API replicas can still run duplicate worker loops; database claims/idempotency reduce some duplicate effects but a dedicated distributed scheduler/lease is still needed before scaling horizontally.
- The current platform registry enumeration has a bounded 5,000-club query. Larger deployments need cursor pagination.
- No live MongoDB, WebSocket or browser test was possible in this environment.
- SaaS password reset, frontend WebSocket integration validation, and complete timezone-path audit remain outstanding.
