# Admin behavioral activity

The browser observer, ingestion endpoint, database writer and authorized history reader are integrated. The application policy source returns no approved policy in every deployed environment, so Admin behavioral collection and visibility are disabled. Customer cookie preferences, Admin authentication and existing Audit Logs permissions grant no employee behavioral access.

| Definition | Purpose and category | Required authority and identity | Data and destination | Visibility and lifecycle |
| --- | --- | --- | --- | --- |
| Admin page visit | Observe an approved Admin destination after the page renderer commits. `page_visit` | Verified Admin access, matching authenticated actor and web session, an active environment-specific employee policy and an allowed destination | Closed page template, actor account ID, Admin interface, reported web platform, environment, policy ID and occurrence UUID in the existing AnalyticsEvent table | Separate approved viewer list, actor scope, destination scope, policy window and retention read boundary |
| Admin section visit | Observe a committed reviewed tab, panel or disclosure. `section_visit` | Same authority as a page visit, with independent approval of the section key | The same fields as a page visit with a closed section identifier appended to the template | The same independent authorization and retention filters as a page visit |

## Route and control coverage

`config/activity-tracking/definitions.json` lists 56 canonical Admin pages and 10 redirect-only aliases. Each canonical route installs a marker after successful page rendering. Redirects and thrown errors produce no marker. The observer requires a mounted, visible page with a matching path, and generates a new occurrence for a genuine revisit. Prefetching, rendering refreshes and uncommitted paths create no arrivals. Dynamic route parameters serve only to match the local route commit. The request and stored row contain the closed template and event ID.

The browser integration covers 55 page-specific section entries and seven shared shell controls. The declared groups include the following mounted observations.

| Workspace | Observed selection or opening |
| --- | --- |
| Common shell and Overview | Notifications, Admin workspace search and its five search categories, and deliberate opening of Online Users and Active Bot counting information |
| Users Directory and Activity | Identity tabs on Users Directory, Device & Access and Pages Visited, enabled All Activity categories, individual activity details, About this data, and Bot Management **View details** |
| Search Activity | Referral Attribution and unlinked handoff details |
| Provider Management | Provider Health, provider attention and directory disclosures, and selected car and hotel search-record details |
| Trips and fares | Deliberate opening of the delivery-alert disclosure and expansion of a market-readiness record |
| Support and deletion requests | Ticket status tabs, request context, linked deletion preview and linked support preview |
| Content, settings and audit | Homepage CMS content families on list, creation and detail routes, CMS health disclosures, recent settings-change details, Team Access member management and Audit Logs record details |

Five section definitions have no independent runtime producer and are excluded from the runtime policy scope. The Trip Monitoring Flight status, Trip confirmations and Confirmation delivery health anchors lead to inline content. Fare Diagnostics refresh execution appears as part of its page. The Team Access member editor opens within the same Manage disclosure as member details and contributes one occurrence. The registry records these decisions individually.

Bot Management report filtering stays outside behavioral activity. The **View details** panel retains its existing section key. **Open in Search Activity** can produce a committed destination under a separately approved employee policy. The bot identity, UTC date range, decisions, activity types and search text stay outside the event payload. [Bot detail reporting change](https://github.com/Zentric-Analytics/Kurioticket.com/pull/7032)

## Authorization, delivery and storage

The observer receives a server-issued request binding only after the separate approved collection policy and canonical Admin account have been verified. The binding incorporates the account, existing web session, policy version and environment. The API requires current authentication, the matching server-derived binding, same origin and an approved destination. It validates a bounded payload, applies a per-actor rate limit and returns an explicit receipt. Deliveries use bounded first-party retries with a stable occurrence ID. The server suspends requests received with a stale account, session or policy binding. The browser cancels queued attempts when the document is left or its approved binding changes.

The writer checks the current active, verified and allowlisted Admin account and matching unrevoked web session under account and session locks, including the session version, expiry and two-factor requirement. It persists `PAGE_VIEW` rows with the separate name `admin_navigation_observed` and a distinct employee behavioral purpose. The existing unique occurrence index serializes concurrent retries. Exact replays receive acknowledgement and conflicting reuse is rejected. No schema change is required. The account session identifier and binding remain outside storage. The record excludes viewed customer IDs, raw URLs, queries, form values, search terms, support content, audit payloads and raw device data. Diagnostics omit identities and event payloads.

Authorized viewers can use **Users Directory → View Activity → View all activity**, then choose **Admin** under **Activity interface**. The **Pages visited** category accepts the Admin interface filter. It uses the actor, active policy, environment, retained period and selected destinations to project the safe occurrence label. Page destinations have no outbound links and policy metadata is excluded from the response. The existing Customer Pages Visited directory and Device & Access keep their separate read scopes.

## Activation dependency

1. Obtain separate employee-monitoring approval for `admin_workspace_navigation`. Record its purpose, employee notice and effective date, affected accounts, approved environment and destinations, named viewer permission and approved viewers, start and expiry, retention duration, and who owns deletion. Customer Analytics consent, Admin role and existing Audit Logs access grant no employee-monitoring authority.
2. Implement the authoritative policy source with versioned grants and durable revocation. Keep collection and viewing independent, and verify that an expired, unavailable, revoked or mismatched policy prevents both. Revoking a policy or the authenticated session must invalidate pending delivery. Only the approved runtime destination keys may be enabled.
3. Implement and verify disposal for the approved scope, including expiry and applicable deletion requests, the treatment of exports or backups, and evidence that the workflow completed. The current retention bound governs reads and does not remove stored rows. Approve the separate lifecycle implementation before mounting any real collector.
4. Verify roles, notice, authorization, revoke and expiry behavior, storage minimization, and physical deletion in a separately approved acceptance scope. Approve the exact environment and policy version before release. Earlier controls are not reconstructed retroactively.

Synthetic tests supply an explicit policy to the same verified runtime in an isolated app and database. The unmodified application has no environment-variable switch for this policy. Browser and database verification exercise same-origin handshake and delivery, the authorized viewer and actor scopes, route or section observations, duplicate and conflicting occurrences and environment and retention exclusions. Approvals and live activation are pending.

## Existing security audit projection

The Users Directory reuses the existing `AdminAuditLog` as a source for successful account role, suspension, reactivation, deletion and team access mutations already covered by administrative security auditing. Those existing writers include the current deployment in new eligible audit entries. This categorizes the existing `security_audit` record for incident review and access accountability. The source authenticated Admin account ID determines the actor, even when an affected account has the same email or appears in an action's URL.

Activity and All Activity apply the same active, verified and allowlisted Admin viewer check as Audit Logs. They project the closed action label, recorded timestamp, Admin interface, Administrator at occurrence, and confirmed successful outcome. This projection excludes subject IDs and emails, IP and user-agent values, reasons, raw audit metadata, untagged historical rows and actions from another deployment. Rows continue under the existing Audit Logs lifecycle and retention and consume no additional storage. Legacy rows retain their existing Audit Logs availability. Rejected and failed outcomes require source evidence and do not receive a synthetic record.
