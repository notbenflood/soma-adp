# Pilot worksheet

Use these worksheets to implement the [skill](SKILL.md). The templates, metrics, and sample figures are implementation aids. Set thresholds from customer commitments, measured capacity, and the cost or harm of failure.

## Service and pilot brief

| Field | Record |
| --- | --- |
| Buyer and current spend | Budget owner, current internal or outsourced alternative, procurement route, volume, spend, and evidence. |
| Unit of service | Deliverable, permitted inputs, case types, starting event, completion event, acceptance checks, and accountable owner. |
| Pilot agreement | Cohort, volume cap, duration, price, service level, approvals, exceptions, rework policy, and exit terms. |
| Baseline | Comparable historical completion, quality, manual effort, total direct cost, and case mix. Record sample sizes and missing values. |
| Workflow | Per step, list required evidence, execution method, reviewer and authority, handoff, timeout, and fallback. |
| Defects | Define severity, required corrective action, customer notification where applicable, and criteria to stop intake or release. |
| Learning objective | Name the bottleneck, one proposed change, what should improve, what must remain within limits, and the evidence required. |
| Go or stop | Identify the decision owner, stakes, thresholds, and review date before the pilot begins. |

## Case record and scorecard

Keep intake, release, and customer acceptance as separate events. Use a case ID and type, workflow and model versions, timestamps, validator results, exception reason, owner, outcome, defects and severity, acceptance status, rework, model usage, and reviewer minutes. Capture references to approved evidence with access controls. Use the minimum customer data necessary for review.

Report raw counts alongside rates. Segment by customer or case type where useful and compare similar mixes over time. Keep open work and excluded cases visible so better metrics cannot come from dropping the harder work.

| Measure | Calculation or interpretation |
| --- | --- |
| First-pass acceptance | Accepted without rework ÷ cases with a first-pass decision. Report cases pending decision separately. |
| Critical defects | Count errors that would make a release unsafe, materially wrong, or out of scope. Report pre-release catches and customer escapes separately. |
| Throughput | Accepted units per period. Pair with intake and backlog so the team can see queues grow. |
| Cycle time | Elapsed time from the agreed start to accepted completion. Report median and p90 or a range for small samples. Show open age and breached deadlines separately. |
| Human effort | Total minutes per intake and per accepted unit, including triage, reviews, sign-off, escalations, and rework. Segment required judgment versus a fixable workflow gap. |
| Direct delivery cost | Total per period and per accepted unit, including spend and labor on failed, canceled, or retried work. Count inputs consistently across comparisons. |
| Customer value | Time saved, documented costs avoided, or another result the buyer accepts. Distinguish measured results from estimates. |

Before releasing a change, replay a versioned set of authorized, representative cases with known outcomes. Include routine volume, ambiguous inputs, difficult exceptions, past failures, and cases that must escalate. Use a held-out set for the decision and separate tuning cases. Compare customer acceptance and severe errors alongside time, review effort, and direct cost. Preserve required expert sign-off and check the manual fallback and stop conditions. Keep a small sample of routine cases under review after release so silent quality regressions become visible.

## Unit economics and capacity

Use the same period and units for every row. Own and trend each direct cost component. Include loaded delivery labor, including founder delivery time at an explicit replacement rate. Separate direct delivery spend from product development, sales, and administration. For a forecast, state utilization, collection and refund assumptions, and what changes at higher volume.

- **Revenue** is realized billable units × average realized price for per-unit pricing. For contingent pricing, estimate the probability, amount, and timing of payment across cohorts. Track cash receipts separately from recognized revenue and stress-test discounts, refunds, failures, and delayed payment.
- **Direct cost of delivery (COGS)** is model usage plus delivery hosting plus human delivery labor plus other directly attributable items. Do not count the same cost in COGS and operating expenses.
- **Gross profit** is revenue − COGS. **Gross margin** is gross profit ÷ revenue when revenue is positive. **Operating income** is gross profit − operating expenses. For a simplified net-income bridge, account separately for interest, tax, and other nonoperating items.
- **Available review hours** are staffed hours minus the reserve for surges and other obligations. **Required review hours** are the sum of case count × loaded reviewer minutes per case type ÷ 60. Compare at the bottleneck and at peak demand. Use accepted units per reviewer hour to check whether the operation gains capacity over time.
- At matched case mix and quality, model whether higher volume lowers cost per accepted unit or increases accepted output faster than required delivery labor. Use observed before-and-after data to revise the model. Set a budget, deadline, failure bound, and next learning milestone before taking a break-even or loss-making pilot.

### Worked example

The hypothetical service delivers approved invoice reconciliation packets at $48 per accepted packet. Every incoming case is accepted and billable in this simplified period. In a real pilot, model intake and acceptance separately. A mandatory control sends discrepancies to an authorized reviewer. The reviewer minutes below include rework. Scheduled reviewer capacity is 25 hours with a 25% reserve, leaving **18.75 hours** available.

| Per period | Base case | More exceptions |
| --- | ---: | ---: |
| Standard packets at 6 review minutes each | 80 | 65 |
| Exceptions at 30 review minutes each | 20 | 35 |
| Total review hours | 18 | 24 |
| Revenue | $4,800 | $4,800 |
| Model plus hosting | $700 | $700 |
| Delivery labor at $80/hour | $1,440 | $1,920 |
| COGS | $2,140 | $2,620 |
| Gross profit | $2,660 | $2,180 |
| Gross margin | 55.42% | 45.42% |
| Operating expenses | $1,900 | $1,900 |
| Operating income | $760 | $280 |

The base case fits by only 0.75 hours. The stress case exceeds capacity by 5.25 hours despite positive modeled operating income. Hold intake at the cap, narrow accepted case types, or reduce avoidable exception work and rerun the quality and capacity checks before admitting more volume. Keep the required discrepancy approval in place. The stress column shows economics if those units could be fulfilled, so replace its revenue and cost with realizable assumptions if capacity stays fixed.

## Decision review

Record **proceed**, **narrow**, **hold**, or **stop** with the strongest evidence for and against, the measurable gate that drove the decision, the owner, and the next action. Test the playbook on representative cases before relying on it.

| Exercise | Expected decision and evidence |
| --- | --- |
| Buyers like a demo but cannot identify how to buy a completed unit | Hold or narrow. Name the missing budget and buyer evidence and define the smallest test of willingness to pay. |
| The base-case example passes quality and timing, but the stress result misses capacity | Keep a capped pilot and protect required review. Use the 5.25-hour gap to explain what must change before scale. |
| A faster model saves reviewer time but causes a critical defect to reach the buyer | Hold release or roll back as authorized. Address the defect, verify fallback, and prove the guard works on a replay. |
| A buyer can reproduce and verify the entire service in a stronger generic model | Reassess willingness to pay and narrow to a measurable advantage, or stop. Cite evidence about what the buyer still needs, if anything. |
| Buying an existing operator appears to solve a licensing or other market access requirement | Compare a build or partner route, check the actual transfer conditions with qualified advisers, and validate repeat buying and fulfillment independently before recommending a transaction. |

To assess the skill itself, compare the same cases with and without the skill using comparable models, tools, and budgets. Check whether outputs identify the right decision and evidence, calculate economics correctly, preserve accountable human review, and produce an actionable next step. Track incorrect or omitted items, rework, elapsed time, and token cost when available. Record unmeasured values as unknown.
