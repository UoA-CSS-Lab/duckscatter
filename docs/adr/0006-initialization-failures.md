---
status: proposed
---

# Reject the initialization promise when setup cannot continue

Reject the `initialize()` promise when setup cannot continue. Emit a warning for recoverable problems, such as an ignored setting or an optional label that failed to load. Callers can then rely on `await` to tell whether initialization succeeded. Reject invalid required numeric data so row IDs remain tied to the input.

## Compatibility and current behavior

This change requires a breaking release. Today, the promise can resolve after a fatal error, so subscribe to `error` before initializing. A query failure while loading all points can emit `QUERY_FAILED` and continue with empty data. SQL errors already reject the `runQuery()` promise.

After the migration, callers that previously relied on events will need `try/catch`. Check that failures to load or validate required data, or to prepare the renderer, reject the initialization promise.
