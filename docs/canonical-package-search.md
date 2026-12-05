# Canonical Package Search

Packages is one coordinated Kurioticket product with four supported modes: Flight + Hotel, Flight + Car, Hotel + Car, and Flight + Hotel + Car.

The complete query is validated by the selected mode. Desktop and mobile web use `POST /api/packages/search` for each guided stage. iOS and Android submit the grouped search to the same endpoint and receive all included components together. Both paths use the existing canonical Flight, Hotel, and Car services.

Component failures are independent. A partial response preserves successful inventory and explicitly marks unavailable components; it never represents a complete bundle.

`packageOffers` is reserved for real provider-backed bundle offers. Until such a provider is integrated, it is empty. Client-generated combinations may coordinate separately priced component options, but they are not a bundle price, saving, discount, reservation, or checkout.

Deals merchandising may link only to a real provider offer, a complete canonical search, or Package search/results. It must not invent prices, availability, urgency, or discounts.

## Package handoff verification

Each proof-enabled guided result generation has its own uncounted product search record. The child records the verified parent and stage when the counted Package parent passed the existing ownership and session checks and has evidence of its original owner class. Older parents without that evidence retain their legacy behavior. A component retry can advance the parent’s displayed outcomes while earlier valid generations retain their original parent. Guided Flight results use the Package stage response even when the browser has a standalone Flight snapshot with the same itinerary.

- **Operational session rollover.** When replacement authorization issuance is enabled, the first eligible guided publication commits one opaque continuity anchor to the counted Package parent. The browser receives a tab-scoped signed credential paired with an HttpOnly first-party cookie for that submission. Only the original browser and known account or guest owner can use it for subsequent stages. The latest certified first-stage result deadline plus the existing plan duration bounds this invitation. An individual component still uses its own exact cache generation and deadline. A valid rollover keeps the parent’s original session while the child records its current session and immutable parent relationship. Earlier submissions lacking an anchor keep their existing behavior.
- **Opener-free tabs.** Existing guided Flight redirect and Hotel or Car details actions can transfer their exact result authorization by a same-origin, `noopener noreferrer` form POST. The server validates the selected cache generation and owner and accepts the attempt once. A restricted, uncached response restores the proof in the new tab before opening the existing destination. The exchange creates no provider activity or new checkout. The destination still validates any later provider action. Ordinary direct navigation applies when no transferable proof is available. Browser menu actions that bypass the guided click handler may have no proof in the new tab.

The grouped native Package screen continues to show component results, while Flight, Hotel, and Car provider actions follow their existing availability rules. The 60-minute mechanism remains active. Replacement issuance stays disabled until staging rollout is separately authorized. Physical device and deployed browser acceptance are still required.
