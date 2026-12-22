# Private group splits — Testnet candidate

A split invites 2–12 Pioneers by Pi username without accessing contacts. The creator enters either custom amounts (up to seven decimals) or an exact total and one username per line. Equal split distributes indivisible 0.0000001 Test-Pi units to the first names in entry order; every share is positive, and shares sum exactly to the entered total. The creator sees the breakdown. A recipient sees only their own share and its history, never other balances or the group aggregate. Authentication is verified server-side with Pi /me and membership checked by app-specific UID once the invitation is bound. Agreement links contain only a record ID and generic text; they are not access tokens.

Shares begin as proposals. An invited recipient may dispute with a private reason before accepting; proposals and disputes are excluded from accepted balances. The creator may discuss privately or cancel and issue a corrected request; the recipient may accept or decline. IIOU is not an adjudicator. Partial repayments and full repayment claims are record-only and the creditor must separately confirm; a pending partial blocks a full repayment claim. No Pi transfer is initiated.

Use **Reuse an invited group** to select a group you previously created, entering a new expense total and keeping the same participants. Weekly/monthly schedules create a new *proposed* bilateral share only after the previous share is mutually settled, independently of other participants. Each cycle requires new acceptance. Both participants have to opt in to reminders on that specific accepted share, then either can withdraw at any time. Reminders are private timeline events, at most once per sender per 72 hours; no push is dispatched.

Group creation is atomic with validated Redis key types, and retrying an identical request identifier returns its original receipt. The client preserves that identifier for retries in the open page; reloading after uncertain submission requires checking existing records before creating another.

## Suggested three-minute Pi Next demonstration (synthetic Testnet only)

1. 0:00–0:25: Sign in with Pi. As the organizer create “December shared bills”, equal total 10.0000000 Test-Pi, three invited usernames. Show 3.3333334 + 3.3333333 + 3.3333333 = 10.0000000. Do not actually transfer Test-Pi.
2. 0:25–1:05: In a second invited account, open its private link, show only its own share, tap Dispute with “Please check the rounding”. Organizer sees the dispute; demonstrate private shared note, then recipient accepts only once agreed (or decline/cancel if terms not agreed). A third uninvited account cannot open the link.
3. 1:05–1:50: Record an illustrative partial amount of 1 in an agreed synthetic share and show the no-transfer explanation. Creditor reviews and confirms it; remaining displayed balance is 2.3333334 (on first share). Show that full settlement is separate and mutual.
4. 1:50–2:40: Reuse the invited group for a new monthly bill. Show that a new share remains proposed until acceptance. In an accepted share, one opt-in is insufficient; second opt-in permits a private reminder; revoke and show reminders disabled again. No real payment or notification.
5. Explain that all records stay private, and that this is a Testnet demo, not a financial service.

The official [Pi authentication guide](https://developers.minepi.com/docs/authenticate-user/Authentication), [SDK reference](https://developers.minepi.com/docs/api-reference/SdkReference) and [Mainnet listing requirements](https://developers.minepi.com/docs/build-first-app/MainnetListing) informed this candidate; listing and formal review remain Pi’s decision.
