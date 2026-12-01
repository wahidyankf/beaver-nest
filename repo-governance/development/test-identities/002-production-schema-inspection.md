# 002 Production Schema Inspection

Read with the [Test identities](../test-identities.md) entrypoint, which owns the rules. An agent never connects to
production, so the human runs the audit; see [production data access](../../conventions/production-data-access.md).
This module says what that audit may compare and report.

The audit compares schema versions, record types, field names, and value types with synthetic test records. It is
inspection, not a behaviour test: never authenticate as a real user, invoke a real session, copy a production record
into test data, or read a payload to derive a fixture.

The audit must not write, lock for mutation, normalize, migrate, or repair production. Its output contains only
pass/fail by public record type and schema version—never usernames, user IDs, paths containing identifiers, counts,
hashes, password verifiers, sessions, chat, learning, preferences, or field values. Follow
[public-repository data safety](../../conventions/public-repository-data-safety.md) for all evidence.
