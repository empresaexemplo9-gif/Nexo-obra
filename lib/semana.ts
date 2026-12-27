export const blocos = [
  "Avanços e conclusões",
  "Diário e ocorrências",
  "Atrasos",
  "Decisões e pendências",
  "Próximos sete dias",
  "Dados a completar",
] as const;
export type Ponto = {
  group: (typeof blocos)[number];
  source: "Diário" | "Medição" | "Compra" | "Aprovação" | "Tarefa" | "Vistoria";
  id: string;
  title: string;
  date: string | null;
  responsible: string;
  description: string;
  action: string;
  entryId?: string;
  clientText?: string;
};
export type Semana = {
  from: string;
  today: string;
  next: string;
  project: string;
  rows: Ponto[];
  gaps: string[];
  canPublish: boolean;
  canReadDiary: boolean;
};
