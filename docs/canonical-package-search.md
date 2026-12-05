# Canonical Package Search

Packages is one coordinated Kurioticket product with four supported modes: Flight + Hotel, Flight + Car, Hotel + Car, and Flight + Hotel + Car.

The complete query is validated by the selected mode. Desktop and mobile web use `POST /api/packages/search` for each guided stage. iOS and Android submit the grouped search to the same endpoint and receive all included components together. Both paths use the existing canonical Flight, Hotel, and Car services.

Component failures are independent. A partial response preserves successful inventory and explicitly marks unavailable components; it never represents a complete bundle.

`packageOffers` is reserved for real provider-backed bundle offers. Until such a provider is integrated, it is empty. Client-generated combinations may coordinate separately priced component options, but they are not a bundle price, saving, discount, reservation, or checkout.

Deals merchandising may link only to a real provider offer, a complete canonical search, or Package search/results. It must not invent prices, availability, urgency, or discounts.

## Package handoff verification

Each proof-enabled guided result generation has its own uncounted product search record. The child records the verified parent and stage when the counted Package parent passed the existing ownership and session checks and has evidence of its original owner class. Older parents without that evidence retain their legacy behavior. A component retry can advance the parent’s displayed outcomes while earlier valid generations retain their original parent. Guided Flight results use the Package stage response even when the browser has a standalone Flight snapshot with the same itinerary.

- **Phase 3, operational session rollover.** A Package stage can still run after the initial operational session expires. A replacement session cannot update the original counted parent or acquire a verified child relationship by resending its submission ID. The next phase needs server-verified continuation across that boundary. Test an active guided plan that crosses expiry, then confirm one counted parent, each exact child and rejection of another customer or account.
- **Phase 3, opener-free tabs.** The Handoff page opens Flight redirects and Hotel or Car details with `noopener noreferrer`. Guest proofs stored in the original tab do not reach the new tab. Phase 3 needs verified first-party continuity that keeps opener protection and avoids putting reusable proofs in URLs. Test actual desktop and mobile browser clicks, including guest selection after original session expiry.

The grouped native Package screen continues to show component results, while Flight, Hotel, and Car provider actions follow their existing availability rules. The current verification mechanism remains active until its replacement is integrated and verified.
