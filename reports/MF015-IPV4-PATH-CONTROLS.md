# Host and Android transport controls

Current direct TCP samples fail over IPv4 from both the host and the same fitted emulator for staging, Expo and neutral example.com. Expo/example IPv6 controls connect from both. The staging name had no IPv6 result through the tested system resolver. These observations concern the tested addresses and times; they do not prove every IPv4 path is unavailable or identify the underlying network cause.

Read-only checks found no explicit WinINET proxy/PAC, WinHTTP proxy, HTTP/HTTPS/ALL_PROXY environment values or Android global HTTP proxy. Both IPv4 and IPv6 default routes exist with a connected interface and configured next hop. Resolved IPv4 samples for staging, Expo, example.com and GitHub are global, not loopback/private/benchmark addresses. No raw addresses, adapter names, proxy values or customer information were recorded.

The authorized in-app browser separately reached staging config/health and the disabled diagnostic endpoint. Its successful path is not evidence that raw host or emulator sockets recovered. The existing Preview process6408 timed out its normal foreground OTA check after8027ms, and no matching Profile refresh request was observed. Cached signed-in Profile content does not establish a fresh server connection. No HTTP403 or new supplier response was observed in these tests.

The emulator remains fitted and running; no reset, reinstall, restart, data clear, forced IP family, proxy/DNS/VPN/security setting or supplier identity change was made. The private probe remains disabled. A factual owner question asks whether the normal approved IPv4 path requires a VPN/network client; no instruction to disable controls or create a new route was given. Independent CI/database work continues.

Evidence: MF015-post-7076-network-control.json, MF015-neutral-network-control.json, MF015-resolver-address-classification.json and MF015-emulator-post-7076-connectivity.json. Proxy/route results are summarized above; no automatic diagnosis of the network provider, router, VPN or firewall is claimed.
