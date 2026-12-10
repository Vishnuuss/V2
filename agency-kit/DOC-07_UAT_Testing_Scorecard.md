# Pre-Launch UAT & Testing Scorecard (`DOC-07`)

**Client:** `[CLIENT NAME]`  
**Tester (Agency):** `[YOUR NAME]`  
**Tester (Client):** `[CLIENT CONTACT]`  
**Test Date:** `[DD/MM/YYYY]`

| # | Test Case | Pass? | Notes |
| :- | :--- | :-: | :--- |
| 1 | **Inbound DID Ring:** Dialing `+91` DID connects cleanly within 2 rings | [ ] Pass | |
| 2 | **Greeting & Pronunciation:** Brand name & Telugu/English phrasing sound natural | [ ] Pass | |
| 3 | **Interrupt / Barge-In:** Interrupting AI mid-sentence pauses AI cleanly | [ ] Pass | |
| 4 | **Guardrail Check:** Asking for unauthorized discount gets polite refusal | [ ] Pass | |
| 5 | **Service 1 Instant Call:** Test webhook/form submission triggers call within `<10s` | [ ] Pass | |
| 6 | **Service 3 CSV + DND:** Test upload adds `+91`, skips DND number & logs `Blocked` | [ ] Pass | |
| 7 | **TRAI Time Guard:** Outbound outside configured window holds/respects schedule | [ ] Pass | |
| 8 | **Audio & Scrubbing:** Recording plays & waveform slider seeks smoothly in Call Logs | [ ] Pass | |
| 9 | **Transcript & Summary:** Conversation turns & extracted variables save accurately | [ ] Pass | |
| 10 | **Wallet 60s Pulse Billing:** 1 completed call deducts exact `billed_minutes × ₹/min`; `no_answer` = `₹0` | [ ] Pass | |

**Client Go-Live Approval:**  
*"We have tested the AI Voice Agent above and approve enabling live production calls."*  
**Signature / WhatsApp Confirmation:** ____________________  **Date:** __________
