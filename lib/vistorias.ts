import { z } from "zod";

const medida = z.number().finite().min(-1e9).max(1e9);
export const fichaSchema = z
  .object({
    id: z.string().uuid(),
    revision: z.number().int().positive(),
    room: z.string().trim().min(1).max(120),
    subject: z.string().trim().min(1).max(200),
    measured: medida.nullable(),
    expected: medida.nullable(),
    unit: z.string().trim().min(1).max(20),
    tolerance: medida.min(0),
    reference: z.string().trim().max(240),
    page: z.string().trim().max(60),
    photoId: z.string().uuid().nullable(),
    note: z.string().trim().max(2000),
    responsible: z.string().trim().max(120),
    memberId: z.string().min(1).nullable(),
    due: z.string().date().nullable(),
  })
  .strict();
export const revisaoSchema = z
  .object({
    id: z.string().uuid(),
    photoId: z.string().uuid(),
    measured: medida,
    opinion: z.string().trim().min(5).max(2000),
  })
  .strict();
export const situacoes = { ok: "Dentro do esperado", different: "Divergente", unknown: "Inconclusivo" };
export type Ficha = z.infer<typeof fichaSchema>;
export function classificar(
  f: Pick<Ficha, "measured" | "expected" | "reference" | "page" | "photoId" | "tolerance">,
): keyof typeof situacoes {
  if (f.measured === null || f.expected === null || !f.reference.trim() || !f.page.trim() || !f.photoId)
    return "unknown";
  const eps = Number.EPSILON * Math.max(1, Math.abs(f.measured), Math.abs(f.expected)) * 2;
  return Math.abs(f.measured - f.expected) <= f.tolerance + eps ? "ok" : "different";
}
export type RegistroVistoria = {
  id: string;
  task_id: string | null;
  author_name: string;
  created_at: string;
  closed_at: string | null;
  record: Ficha & { status: keyof typeof situacoes; date: string };
  resolution: (z.infer<typeof revisaoSchema> & { reviewer: string }) | null;
};
export type ListaVistorias = { list: RegistroVistoria[]; members: { id: string; name: string }[]; canTask: boolean };
