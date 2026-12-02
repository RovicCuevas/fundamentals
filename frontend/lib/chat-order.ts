export type ConversationActivity = {
  contactId: number;
  lastMessageAt: string | null;
};

export function sortContactsByLastMessage<T extends { id: number }>(
  contacts: T[],
  activity: ConversationActivity[],
): T[] {
  const timestampByContact = new Map<number, number>();
  for (const item of activity) {
    if (!item.lastMessageAt) continue;
    const timestamp = Date.parse(item.lastMessageAt);
    if (!Number.isNaN(timestamp)) timestampByContact.set(item.contactId, timestamp);
  }

  return contacts
    .map((contact, index) => ({ contact, index, timestamp: timestampByContact.get(contact.id) }))
    .sort((a, b) => {
      if (a.timestamp === undefined && b.timestamp !== undefined) return 1;
      if (a.timestamp !== undefined && b.timestamp === undefined) return -1;
      if (a.timestamp === undefined || b.timestamp === undefined || a.timestamp === b.timestamp) {
        return a.index - b.index;
      }
      return b.timestamp - a.timestamp;
    })
    .map(({ contact }) => contact);
}
