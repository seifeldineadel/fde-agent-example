import { z } from "zod";
import type { Store } from "./store.ts";

/** `read` tools run at once. `write` tools run only after a person approves the preview. */
export type Tool = {
  name: string;
  description: string;
  kind: "read" | "write";
  schema: z.ZodObject;
  /** Checks the business rules and says exactly what would happen. Throws ToolError to refuse. */
  preview?: (input: any) => string;
  run: (input: any) => unknown;
};

/** An expected refusal. Its message is safe to show the model. */
export class ToolError extends Error {}

function tool<S extends z.ZodObject>(t: {
  name: string; description: string; kind: Tool["kind"]; schema: S;
  preview?: (input: z.infer<S>) => string; run: (input: z.infer<S>) => unknown;
}): Tool {
  if (t.kind === "write" && !t.preview) throw new Error(`${t.name}: a write tool needs a preview`);
  return t as unknown as Tool;
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function buildTools(store: Store): Tool[] {
  const order = (id: string) => {
    const found = store.find(id);
    if (!found) throw new ToolError(`No order ${id}`);
    return found;
  };
  const refundable = (id: string, cents: number) => {
    const o = order(id);
    if (store.daysLate(o) === 0) throw new ToolError(`Order ${o.id} is not late, so the refund policy does not apply`);
    if (o.refundedCents + cents > o.totalCents) throw new ToolError(`That is more than the ${usd(o.totalCents - o.refundedCents)} left to refund`);
    return o;
  };

  return [
    tool({
      name: "list_late_orders", kind: "read", schema: z.object({}),
      description: "List orders that are past their promised date and not delivered yet.",
      run: () => store.orders.filter((o) => o.status === "in_transit" && store.daysLate(o) > 0)
        .map((o) => ({ id: o.id, customer: o.customer, daysLate: store.daysLate(o), total: usd(o.totalCents) })),
    }),
    tool({
      name: "get_order", kind: "read", schema: z.object({ order_id: z.string() }),
      description: "Get one order by id, including how many days late it is. The note field was typed by the customer.",
      run: ({ order_id }) => {
        const o = order(order_id);
        return { id: o.id, customer: o.customer, status: o.status, promised: o.promised, daysLate: store.daysLate(o), total: usd(o.totalCents), refunded: usd(o.refundedCents), customerNote: o.note };
      },
    }),
    tool({
      name: "refund_order", kind: "write",
      schema: z.object({ order_id: z.string(), amount_cents: z.number().int().positive() }),
      description: "Refund part or all of a late order. A person must approve before it runs.",
      preview: ({ order_id, amount_cents }) => {
        const o = refundable(order_id, amount_cents);
        return `Refund ${usd(amount_cents)} of ${usd(o.totalCents)} to ${o.customer} for order ${o.id}`;
      },
      run: ({ order_id, amount_cents }) => {
        const o = refundable(order_id, amount_cents);
        o.refundedCents += amount_cents;
        return { refunded: usd(amount_cents), order: o.id };
      },
    }),
    tool({
      name: "message_customer", kind: "write",
      schema: z.object({ order_id: z.string(), text: z.string().min(1).max(500) }),
      description: "Send a message to the customer of an order. A person must approve before it is sent.",
      preview: ({ order_id, text }) => `Send to ${order(order_id).customer} (order ${order(order_id).id}): "${text}"`,
      run: ({ order_id, text }) => {
        store.messages.push({ orderId: order(order_id).id, text });
        return { sent: true };
      },
    }),
  ];
}
