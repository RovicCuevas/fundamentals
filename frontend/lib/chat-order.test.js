import assert from "node:assert/strict";
import { test } from "node:test";

test("sorts contacts by latest conversation activity", async () => {
  const { sortContactsByLastMessage } = await import("./chat-order.ts");
  const contacts = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];

  assert.deepEqual(
    sortContactsByLastMessage(contacts, [
      { contactId: 1, lastMessageAt: "2026-11-29T10:00:00.000Z" },
      { contactId: 2, lastMessageAt: "2026-11-30T10:00:00.000Z" },
      { contactId: 3, lastMessageAt: null },
      { contactId: 4, lastMessageAt: "not-a-date" },
    ]),
    [{ id: 2 }, { id: 1 }, { id: 3 }, { id: 4 }, { id: 5 }],
  );
});
