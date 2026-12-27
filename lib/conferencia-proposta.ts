import { proposalTotals, type ProposalItem, type ProposalContent } from "./proposals";

export type Origem = ProposalItem & { kind: string };
export function conferirProposta(rows: Origem[], draft: Pick<ProposalContent, "items" | "discountCents">) {
  const items = rows.filter((row) => row.kind === "item");
  const byId = new Map(items.map((item) => [item.id, item]));
  const used = new Set<string>();
  const reserved = new Set(draft.items.map((item) => item.id));
  const legacy = new Map<string, ProposalItem[]>();
  const key = (p: ProposalItem) => JSON.stringify([p.description.trim(), p.unit.trim()]);
  for (const item of items)
    if (!reserved.has(item.id)) {
      const group = legacy.get(key(item)) ?? [];
      group.push(item);
      legacy.set(key(item), group);
    }
  const changes: { before?: ProposalItem; after?: ProposalItem; fields: string[] }[] = [];
  for (const after of draft.items) {
    const before = used.has(after.id) ? undefined : (byId.get(after.id) ?? legacy.get(key(after))?.shift());
    if (!before) {
      changes.push({ after, fields: ["Inclusão"] });
      continue;
    }
    used.add(before.id);
    const fields = [];
    if (before.description !== after.description) fields.push("Descrição");
    if (before.unit !== after.unit) fields.push("Unidade");
    if (before.quantity !== after.quantity) fields.push("Quantidade");
    if (before.unitPriceCents !== after.unitPriceCents) fields.push("Preço");
    if (fields.length) changes.push({ before, after, fields });
  }
  for (const before of items) if (!used.has(before.id)) changes.push({ before, fields: ["Remoção"] });
  const base = proposalTotals({ items, discountCents: 0 }).totalCents;
  const { totalCents, discountCents } = proposalTotals(draft);
  return { base, totalCents, discountCents, delta: totalCents - base, changes };
}
