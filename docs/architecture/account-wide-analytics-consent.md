# Account-wide analytics consent

## Registered users
The verified account is the source of truth, independent of Web, Android and iOS. A nullable choice, revision, decision timestamp and ever-granted flag live on User. Both authenticated preference APIs use the same transactional service. Only an explicit choice can update the account. A stale revision cannot overwrite another device's newer choice. Reads never upload the device's previous setting.

A committed account refusal retires active linked Visitor credentials and prevents subsequent registered analytics attribution or writes. Essential search, authentication, provider handoffs and security records are not contingent on analytics. A later explicit grant permits new credentials; retired credentials and previously unconsented events must not be reactivated or replayed.

Updated web and native clients refresh the account preference on entry, foreground/focus and approximately every 30 seconds while active. The server enforces a committed refusal immediately; the local UI updates on refresh. Offline devices cannot commit a change until connected. Native binaries must be rebuilt and distributed to receive the new UI behavior.

## Guests
Guest choices remain browser/device scoped. An explicit choice can be recorded against an existing valid, signed operational search session, within its environment and original expiry. No separate tracking identifier, renewed session lifetime, raw token, or optional behavioral event is created by the preference report. The observation references retained search/handoff evidence and is removed if that source is deleted. Acceptance requires an eligible consented Visitor credential. An unobserved event is not a consent change.

## Migration and legacy behavior
Existing accounts start without a verified account-wide choice. Do not infer a grant or refusal from unrelated historical activity or a device-specific preference. Updated clients request an explicit account choice. Legacy clients with an individually verified grant may retain that limited scope before the first account decision; a committed account refusal overrides them. Old app builds do not automatically display the account setting and need an update.

## Administration
The compact cookie preferences box reads verified account state for a registered profile and verified Visitor/session evidence for a guest. No recorded account decision is shown as Not yet decided. Declined and Withdrawn are distinct when the history supports it. Unknown is retained for unavailable or unverified historical evidence, rather than inventing consent. Guest observations are dated, not asserted to be a live device status.

## Validation
Regression coverage includes revision conflicts, multi-device refusal, re-grant without reactivating a retired credential, independent essential activity, account switching, guest scope and expiry, and deletion of source evidence. CI, migration execution and real Web/Android/iOS end-to-end verification are required before rollout. 
