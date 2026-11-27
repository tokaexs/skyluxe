# Cortex workflow execution tracking

## Current slice

Each authenticated `POST /api/v1/ai/chat` turn creates an `AgentWorkflowRun` record. The record is owned by the verified user and links to that user's conversation. The run records the selected agent, current step, start/checkpoint/finish times, sanitized failure code, approval count, and tool name/success/duration checkpoints.

It deliberately does not copy the user prompt, model messages, tool arguments, or tool results into the workflow record. Conversation content remains in the existing owner-scoped `Conversation` document. Workflow status can be queried with `GET /api/v1/ai/workflows/:id`; the lookup includes the authenticated user ID in its database predicate. Records expire after 90 days.

Statuses are `running`, `waiting_user`, `waiting_approval`, `completed`, `failed`, `cancelled`, and `timed_out`. Choice interactions and proposal approvals remain stored in conversation messages. Approval messages carry the workflow ID; the run moves from `waiting_approval` to `completed` or `failed` after the linked proposal is decided. Existing atomic approval claiming and payload revalidation remain in place.

Chat turns have a 120-second deadline. The route passes an abort signal to the model client and tools, races the workflow against the deadline, and marks a disconnected client turn as cancelled. Tool checkpoints are written as the agent proceeds. An unfinished prior `waiting_user` turn is closed as completed when its conversation receives another user turn.

## Limits and next acceptance work

This adds durable per-turn execution state and approval checkpoints; it is not yet a restartable multi-agent graph. There is no automatic job queue/replay, explicit retry endpoint, or multi-agent delegation. A tool interrupted by the route deadline may finish its read-only operation in the background; state-changing actions remain proposal-only and must pass the existing approval flow. The next orchestration slice should use one concrete workflow, such as travel planning, and add replay/retry semantics only with idempotency and evidence validation.
