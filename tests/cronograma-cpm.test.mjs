import assert from "node:assert/strict";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const vite = await createServer({ appType: "custom", configFile: false, root, resolve: { alias: { "@": root } }, server: { middlewareMode: true } });
const cpm = await vite.ssrLoadModule("/lib/cronograma-cpm.ts");
after(() => vite.close());

// Referência: 2026-03-02 é segunda-feira.
const SEG = "2026-03-02";

test("dia útil é de segunda a sexta, fora os feriados", () => {
  assert.equal(cpm.ehDiaUtil("2026-03-06"), true, "sexta");
  assert.equal(cpm.ehDiaUtil("2026-03-07"), false, "sábado");
  assert.equal(cpm.ehDiaUtil("2026-03-08"), false, "domingo");
  assert.equal(cpm.ehDiaUtil("2026-03-04", { feriados: ["2026-03-04"] }), false);
});

test("somar dias úteis pula fim de semana e feriado", () => {
  assert.equal(cpm.somarDiasUteis("2026-03-06", 1), "2026-03-09", "sexta + 1 = segunda");
  assert.equal(cpm.somarDiasUteis(SEG, 5), "2026-03-09");
  assert.equal(cpm.somarDiasUteis(SEG, 0), SEG);
  assert.equal(cpm.somarDiasUteis("2026-03-07", 0), "2026-03-09", "sábado vira o próximo dia útil");
  assert.equal(cpm.somarDiasUteis("2026-03-06", 1, { feriados: ["2026-03-09"] }), "2026-03-10", "segunda feriado");
  assert.equal(cpm.somarDiasUteis(SEG, 10), "2026-03-16");
  assert.equal(cpm.diasUteisEntre(SEG, "2026-03-13"), 10);
  assert.equal(cpm.diasUteisEntre(SEG, "2026-03-13", { feriados: ["2026-03-10"] }), 9);
});

test("rede em série: tudo é crítico e o término soma as durações", () => {
  // A(3) → B(2) → C(4): 9 dias úteis a partir de segunda 02/03.
  const r = cpm.calcularCpm([
    { id: "A", predecessorId: null, durationDays: 3 },
    { id: "B", predecessorId: "A", durationDays: 2 },
    { id: "C", predecessorId: "B", durationDays: 4 },
  ], { start: SEG });
  assert.equal(r.durationDays, 9);
  assert.equal(r.finish, "2026-03-12", "9º dia útil: seg-sex (5) + seg-qui (4)");
  assert.deepEqual(["A", "B", "C"].map((id) => r.tasks.get(id).critical), [true, true, true]);
  assert.deepEqual(["A", "B", "C"].map((id) => r.tasks.get(id).slackDays), [0, 0, 0]);
  assert.equal(r.tasks.get("A").earlyStart, "2026-03-02"); assert.equal(r.tasks.get("A").earlyFinish, "2026-03-04");
  assert.equal(r.tasks.get("B").earlyStart, "2026-03-05"); assert.equal(r.tasks.get("B").earlyFinish, "2026-03-06");
  assert.equal(r.tasks.get("C").earlyStart, "2026-03-09", "depois do fim de semana"); assert.equal(r.tasks.get("C").earlyFinish, "2026-03-12");
  assert.deepEqual(r.cycle, []);
});

test("rede paralela: o ramo curto tem folga e o longo é o caminho crítico", () => {
  // A(2) abre dois ramos: B(5) → D(1) e C(2). Conferido à mão:
  // A: ES0 EF2 · B: ES2 EF7 · D: ES7 EF8 · C: ES2 EF4. Fim = 8.
  // Volta: D LS7 · B LS2 · C LF8 LS6 (folga 4) · A LF = min(2, 6) = 2, LS0.
  const r = cpm.calcularCpm([
    { id: "A", predecessorId: null, durationDays: 2 },
    { id: "B", predecessorId: "A", durationDays: 5 },
    { id: "C", predecessorId: "A", durationDays: 2 },
    { id: "D", predecessorId: "B", durationDays: 1 },
  ], { start: SEG });
  assert.equal(r.durationDays, 8);
  assert.equal(r.finish, "2026-03-11");
  assert.deepEqual(["A", "B", "C", "D"].map((id) => r.tasks.get(id).slackDays), [0, 0, 4, 0]);
  assert.deepEqual(["A", "B", "C", "D"].map((id) => r.tasks.get(id).critical), [true, true, false, true]);
  const c = r.tasks.get("C");
  assert.equal(c.earlyStart, "2026-03-04"); assert.equal(c.earlyFinish, "2026-03-05");
  assert.equal(c.lateStart, "2026-03-10", "índice 6"); assert.equal(c.lateFinish, "2026-03-11", "índice 7");
  assert.equal(r.tasks.get("D").earlyStart, "2026-03-11");
});

test("feriado empurra o término e a restrição de data segura o início", () => {
  const serie = [{ id: "A", predecessorId: null, durationDays: 3 }, { id: "B", predecessorId: "A", durationDays: 2 }];
  assert.equal(cpm.calcularCpm(serie, { start: SEG }).finish, "2026-03-06");
  assert.equal(cpm.calcularCpm(serie, { start: SEG, calendario: { feriados: ["2026-03-04"] } }).finish, "2026-03-09");
  // B só pode começar na segunda seguinte: A ganha folga de 2 dias (índices 3 e 4 livres).
  const r = cpm.calcularCpm([serie[0], { ...serie[1], notBefore: "2026-03-09" }], { start: SEG });
  assert.equal(r.tasks.get("B").earlyStart, "2026-03-09");
  assert.equal(r.finish, "2026-03-10");
  assert.equal(r.tasks.get("A").slackDays, 2);
  assert.equal(r.tasks.get("A").critical, false);
  assert.equal(r.tasks.get("B").critical, true);
  // Sem início informado, o projeto começa na menor restrição; sábado vira segunda.
  assert.equal(cpm.calcularCpm([{ id: "X", predecessorId: null, durationDays: 1, notBefore: "2026-03-07" }]).start, "2026-03-09");
});

test("ciclo é detectado e fica fora do cálculo; o resto continua", () => {
  const r = cpm.calcularCpm([
    { id: "A", predecessorId: "C", durationDays: 1 },
    { id: "B", predecessorId: "A", durationDays: 1 },
    { id: "C", predecessorId: "B", durationDays: 1 },
    { id: "D", predecessorId: "C", durationDays: 1 },
    { id: "E", predecessorId: null, durationDays: 2 },
    { id: "F", predecessorId: "F", durationDays: 1 },
  ], { start: SEG });
  assert.deepEqual([...r.cycle].sort(), ["A", "B", "C", "D", "F"], "D depende do ciclo e não tem data calculável");
  assert.equal(r.tasks.size, 1);
  assert.equal(r.tasks.get("E").critical, true);
  assert.equal(r.finish, "2026-03-03");
  const soCiclo = cpm.calcularCpm([{ id: "A", predecessorId: "B", durationDays: 1 }, { id: "B", predecessorId: "A", durationDays: 1 }]);
  assert.equal(soCiclo.finish, null); assert.equal(soCiclo.cycle.length, 2);
});

test("duração vem das datas, da estimativa ou do mínimo declarado", () => {
  assert.deepEqual(cpm.duracaoDaTarefa({ startDay: "2026-03-05", dueDay: "2026-03-10", estimatedMinutes: 60 }), { days: 4, source: "datas" });
  assert.deepEqual(cpm.duracaoDaTarefa({ startDay: null, dueDay: "2026-03-10", estimatedMinutes: 1000 }), { days: 3, source: "estimativa" });
  assert.deepEqual(cpm.duracaoDaTarefa({ startDay: null, dueDay: null, estimatedMinutes: 0 }), { days: 1, source: "minimo" });
  assert.equal(cpm.diaDoInstante("2026-03-03T01:30:00.000Z", "America/Sao_Paulo"), "2026-03-02", "o dia é o do fuso da empresa");
  assert.equal(cpm.diaDoInstante("2026-03-03"), "2026-03-03");
});

test("cada projeto é uma rede própria e predecessora fora da lista é ignorada", () => {
  const { tasks, projects } = cpm.cpmPorProjeto([
    { id: "a1", projectId: "p1", parentTaskId: null, startsAt: "2026-03-02", dueAt: "2026-03-04", estimatedMinutes: 0 },
    { id: "a2", projectId: "p1", parentTaskId: "a1", startsAt: null, dueAt: null, estimatedMinutes: 960 },
    { id: "a3", projectId: "p1", parentTaskId: null, startsAt: "2026-03-02", dueAt: "2026-03-02", estimatedMinutes: 0 },
    { id: "b1", projectId: "p2", parentTaskId: "a1", startsAt: "2026-03-16", dueAt: "2026-03-16", estimatedMinutes: 0 },
  ]);
  assert.equal(projects.get("p1").finish, "2026-03-06");
  assert.equal(projects.get("p1").criticalCount, 2);
  assert.equal(tasks.get("a2").earlyStart, "2026-03-05");
  assert.equal(tasks.get("a2").durationSource, "estimativa");
  assert.equal(tasks.get("a3").slackDays, 4);
  assert.equal(tasks.get("a3").critical, false);
  assert.equal(projects.get("p2").finish, "2026-03-16");
  assert.equal(tasks.get("b1").critical, true);
});
