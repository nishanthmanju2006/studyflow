# StudyFlow Security Specification

## 1. Data Invariants
- User profiles under `/users/{userId}` contain email/PII and are strictly readable and writable only by `request.auth.uid == userId`.
- Subjects, lectures, flashcards, resources, reviews, and study plans live inside `/users/{userId}/...` so ownership is enforced both at the path wildcard level and on `resource.data.userId` / `incoming().userId`.
- Immutable ownership (`userId` / `ownerId`) and creation timestamps (`createdAt`) cannot be modified on update.
- All timestamps (`createdAt`, `updatedAt`) are verified against `request.time`.
- Document IDs match `^[a-zA-Z0-9_\-]+$` and are `<= 128` chars.
- Arrays (`keyTerms`, `segments`, `distractors`, `cards`, `weakTopics`) are strictly size-bounded.
- Shared decks (`/sharedDecks/{shareId}`) contain NO email addresses or private user PII; only the owner can create, update, or delete them.
- Study room member stats (`/studyRooms/{roomId}/stats/{memberId}`) require `memberId == request.auth.uid` on write so no member can spoof another classmate's progress.

## 2. Adversarial Payloads Blocked ("Dirty Dozen")
1. Reading another user's `/users/{otherUid}` profile -> DENIED (owner-only).
2. Creating a subject with `userId` set to another user's UID -> DENIED (identity check).
3. Updating a flashcard with an unallowed ghost field `isAdmin: true` -> DENIED (`affectedKeys().hasOnly(...)` + strict schema).
4. Setting `ease: "high"` (wrong type) on a flashcard update -> DENIED (type check).
5. Injecting a 2KB document ID into `lectureId` -> DENIED (`isValidId`).
6. Creating a review event with forged `createdAt` timestamp -> DENIED (`request.time`).
7. Deleting another user's `sharedDecks/{shareId}` -> DENIED (`existing().ownerId == request.auth.uid`).
8. Spoofing another user's `studyRooms/{roomId}/stats/{victimUid}` -> DENIED (`memberId == request.auth.uid`).
9. Creating a lecture with 500 `keyTerms` -> DENIED (`size() <= 30`).
10. Updating `ownerId` on a `sharedDecks` document -> DENIED (`incoming().ownerId == existing().ownerId`).
11. Unauthenticated write to any collection -> DENIED (`isSignedIn()`).
12. Unbounded `list` query on `/users` -> DENIED (no `list` allowed on `/users`).
