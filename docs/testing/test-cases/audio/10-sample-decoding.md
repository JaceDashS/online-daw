# Sample Decoding Test Cases

- Input — Concurrent decode failures in separate engines, HTTP and body errors, and a disposed context with a late rejection.
- Steps — Run the transport and preview loaders, replace a context during decode, dismiss the warning, and retry with a readable sample.
- Result — One sticky warning across the engines. Fetch and stale failures add no warnings, the newer pending request survives, and the successful retry is cached.
- Test — `scripts/unit-tests/audio-engine-lifecycle-tests.ts` → “sample decode warnings are sticky and shared across engines, with retries and context ownership”.

[Design](../../../design/audio/10-sample-decoding.md)
