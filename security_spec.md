# JanVaani Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Identity Ownership**: Every `Grievance` document must bind `userId == request.auth.uid` on creation, and `userId` is strictly immutable on update.
2. **Verified Authentication**: All reads and writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **Temporal Integrity**: `createdAt` must equal `request.time` on creation and remain immutable on update; `updatedAt` must equal `request.time` on creation and every update.
4. **Master Gate Relational Integrity**: Subcollection `/grievances/{grievanceId}/updates/{updateId}` must verify parent existence via `get()` and restrict access strictly to the parent grievance owner or an admin.
5. **Terminal State Locking**: Once a grievance reaches `status == 'Resolved'`, non-admin users cannot modify it further.
6. **Strict Key Allowlisting**: Create operations enforce exact required + allowed keys via `hasAll` + `hasOnly`; update operations enforce action-specific `affectedKeys().hasOnly(...)` allowlists.
7. **PII & Profile Isolation**: `/users/{userId}` documents contain no blanket `list` access and restrict `get`, `create`, `update` strictly to `request.auth.uid == userId` (or verified admin).

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Grievance Create**: `request.auth = null` creating `/grievances/g1` -> `PERMISSION_DENIED`.
2. **Unverified Email Admin Spoof**: `request.auth.token = { email: 'scc648778@gmail.com', email_verified: false }` reading another user's grievance -> `PERMISSION_DENIED`.
3. **Identity Spoofing on Create**: User `u1` creating `/grievances/g1` with `userId: 'u2'` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection on Create**: Valid grievance payload plus ghost field `isOfficialVerified: true` -> `PERMISSION_DENIED`.
5. **Initial Status Bypass on Create**: Creating a new grievance with `status: 'Resolved'` instead of `'Submitted'` -> `PERMISSION_DENIED`.
6. **Client Timestamp Forgery**: Creating a grievance with backdated `createdAt` not equal to `request.time` -> `PERMISSION_DENIED`.
7. **Resource Exhaustion / ID Poisoning**: Creating `/grievances/<150-char-invalid-id!@#>` -> `PERMISSION_DENIED`.
8. **Value Poisoning on Update**: Owner updating `locationText` to a 500-character string (exceeding `maxLength: 200`) -> `PERMISSION_DENIED`.
9. **Non-Admin Privilege Escalation on Update**: Non-admin owner attempting to change `status` from `'Submitted'` to `'In Progress'` or modify `userId` -> `PERMISSION_DENIED`.
10. **Terminal State Mutation**: Non-admin attempting to edit a grievance whose `existing().status == 'Resolved'` -> `PERMISSION_DENIED`.
11. **Blanket List Query Scraping**: Authenticated user querying `/grievances` without `where('userId', '==', auth.uid)` -> `PERMISSION_DENIED`.
12. **Orphaned Subcollection Write / Cross-User Update**: User `u2` writing `/grievances/g1/updates/u1` where `g1` belongs to `u1`, or writing to non-existent parent `g_missing` -> `PERMISSION_DENIED`.
