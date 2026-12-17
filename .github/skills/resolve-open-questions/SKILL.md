---
name: resolve-open-questions
description: Apply answers to open questions (OQ-A##, OQ-B##) by updating Open_Questions.md, the consolidated requirements document and the foundation stories so they stay consistent. Use whenever a decision is made on an open question.
---

# Resolve open questions

Use this skill when the user answers, defers, or changes any question in `specs/Open_Questions.md`. The rule it enforces: **once a question is resolved, the requirements document must be updated** — and so must the foundation plan.

## Inputs

- Question IDs with answers (for example `OQ-A01: AWS, Mumbai region`, `OQ-B03: use the default`).
- The three files:
  - `specs/Open_Questions.md`
  - `specs/AI_Sales_Agent_Requirements.md`
  - `specs/Foundation_Stories.md`

## Steps

1. **Read** all three files before editing.
2. **Map each answer** to its row in `Open_Questions.md`. Note its *Recommended default*, *Blocks* and *Update on resolution*.
3. **Decide the status** per question:
   - `Resolved` — the user gave a clear answer.
   - `Defaulted` — the user accepted the recommended default.
   - `Deferred` — postponed; capture who and until when.
   - `Superseded` — replaced by another question.
   - Ambiguous or conflicting → ask a focused follow-up and keep `Open`. Never guess.
4. **Edit `Open_Questions.md`:** set Status, write the Answer / decision, add a Change log row. Keep the row.
5. **Edit `AI_Sales_Agent_Requirements.md`** in each section named under *Update on resolution*:
   - Replace "recommended", "proposed" or "to be confirmed" wording with the decision; tag it `[Decision OQ-xxx]`.
   - Adjust requirement text, phases (P0/P1/P2), acceptance criteria, stack table, risks.
   - In section 14, mark the item resolved and link the question ID.
   - Keep IDs stable; add new IDs only at the end of a group; never renumber.
   - Append a row to the Document history.
6. **Edit `Foundation_Stories.md`:**
   - Remove the resolved OQ ID from every story's *Blocked by*.
   - Update affected acceptance criteria, sizes, dependencies, wave plan, assumptions and Foundation Gate checklist.
   - Add new stories if the answer creates new foundation work.
7. **Cascade:** update other questions whose default, relevance or blockers changed; add new questions with the next free ID when an answer raises one.
8. **Verify:**
   - Each `Resolved`/`Defaulted` question is reflected everywhere listed in *Update on resolution*.
   - No story is still blocked by a resolved question.
   - Links, question IDs and requirement IDs are valid and unique.
   - The three files do not contradict one another.
9. **Report** concisely: questions and their new status, files and sections changed, stories newly unblocked, anything still open or newly raised.

## Guardrails

- Do not invent decisions, vendors, dates, costs or legal conclusions.
- A recommended default becomes a decision only when the user accepts it.
- Lowering a security or compliance protection must be recorded as an **accepted risk** with owner; never drop it silently.
- Do not edit `docs/` or the PDFs.
- Make surgical edits; do not rewrite unrelated text.

## Example

User: "OQ-A02: we use Google Workspace. OQ-A12: yes, tenant id from day one."

- OQ-A02 → `Resolved`; update Req §9.1 (portal auth: OIDC with Google Workspace), FR-ADM-2; remove OQ-A02 from FND-SEC-1 and FND-SEC-2 *Blocked by*.
- OQ-A12 → `Resolved`; update Req §2.2 (tenancy design note), §9.5, NFR-5; remove OQ-A12 from FND-GOV-2, FND-PLT-1 and FND-SEC-2.
- Append Document history and Change log rows; report the result.
