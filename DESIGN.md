# Design: fde-agent-example

## Problem

When parcels run late, an operations person looks up each order, decides on a goodwill refund, issues it and writes to the customer. It is repetitive, but it moves money and speaks for the shop.

**User:** one operations person at a small online shop.

**Goals**
- Take over the looking up and drafting.
- Keep every refund and message under human control.
- Leave a record of what happened.

**Out of scope:** talking to customers directly, accounts and permissions, and running unattended.

The shop and its data are made up. In a real engagement, this section would come from sitting with the team.

## Why an agent?

| Option | Verdict |
|---|---|
| A script that refunds 10% of every late order | Fine for the simple case. It cannot handle "refund Lena, but only write to Sam" |
| One prompt with all orders pasted in | Cannot act, and gets worse as data grows |
| An agent with tools | Fits, because the steps depend on the request |

## Decisions

### 1. Own loop instead of a framework
- **Options:** an agent framework, the SDK's tool runner, or a loop of about 40 lines.
- **Choice:** own loop.
- **Why:** the approval step is the point of the project, and it should be easy to read and test.
- **Tradeoff:** streaming and long-conversation handling are not included.

### 2. Preview first, then approve, then check again
- **Choice:** `preview` applies the rules and describes the effect. `run` applies the rules again.
- **Why:** data can change while a person is deciding.

### 3. One tool call at a time
- **Options:** run calls in parallel, or in order.
- **Choice:** in order.
- **Why:** a person can judge one approval at a time, and two refunds cannot race.
- **Tradeoff:** several lookups take longer.

### 4. A declined action is final for that request
- **Why:** asking again wears people down until they click yes.
- **How:** the tool result tells the model not to retry, and the eval checks it. Code does not block a repeat, but each one would still need approval.

### 5. Test the loop without a model
- **Choice:** the model is a function that is passed in, and tests replay scripted replies.
- **Why:** tests are fast, free and steady. They can also force rare cases, such as a reply that is cut off in the middle of a refund.

## What can go wrong

| Failure | Response |
|---|---|
| The model invents an order | The tool says there is no such order |
| The model sends a bad amount | Checked against the schema, and refused |
| A customer note contains instructions | The rules and the approval still apply |
| The model claims something it did not do | The audit log shows what ran |
| Claude is unavailable | The SDK retries, then the command fails with nothing half done in the current tool |

## Evaluation

Cases are graded on the state of the store and the audit log, not on the wording of the answer. The first live measurements to record are the pass rate over several runs per case, the number of rounds and the cost per request.
