import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after, beforeEach } from "node:test";

import { createHarness, orgA, orgB, root } from "./helpers/api-harness.mjs";

// Reforços vindos da auditoria de segurança: bloqueio de login atômico, senha que não pode
// ser definida para e-mail de outra empresa, evento financeiro fora de ordem e NFS-e que
// não confunde falha do serviço com recusa.

const h = await createHarness();
after(() => h.close());
beforeEach(() => {
  h.reset();
  Object.assign(h.runtime, { SESSION_SECRET: "s".repeat(40) });
});

const tentativas = await h.load("/lib/server/login-attempts.ts");
const migracoes = await h.load("/lib/server/migrations.ts");
const auth = await h.load("/lib/server/auth.ts");
const contasRoute = await h.load("/app/api/members/contas/route.ts");
const eventos = await h.load("/lib/server/drap-events.ts");
const eventosRoute = await h.load("/app/api/integrations/drap/events/route.ts");

test("cinco falhas simultâneas bloqueiam: a contagem não se perde em paralelo", async () => {
  await migracoes.ensureLoginAttemptsTable(h.db);
  const agora = 1_000_000;
  await Promise.all(Array.from({ length: 5 }, () => tentativas.registrarFalhaDeLogin(h.db, "chave", 5, 900_000, agora)));
  const linha = h.db.sqlite.prepare("SELECT failed_count, locked_until FROM superadmin_login_attempts WHERE fingerprint = 'chave'").get();
  assert.equal(linha.failed_count, 5);
  assert.equal(linha.locked_until, agora + 900_000);
  assert.equal(await tentativas.loginBloqueado(h.db, "chave", agora + 1), true);
  assert.equal(await tentativas.loginBloqueado(h.db, "chave", agora + 900_001), false, "o bloqueio expira");
});

test("falha depois da janela recomeça a contagem em vez de somar", async () => {
  await migracoes.ensureLoginAttemptsTable(h.db);
  for (let i = 0; i < 4; i += 1) await tentativas.registrarFalhaDeLogin(h.db, "k", 5, 1000, 100);
  await tentativas.registrarFalhaDeLogin(h.db, "k", 5, 1000, 5000);
  const linha = h.db.sqlite.prepare("SELECT failed_count, window_started_at, locked_until FROM superadmin_login_attempts WHERE fingerprint = 'k'").get();
  assert.deepEqual({ ...linha }, { failed_count: 1, window_started_at: 5000, locked_until: 0 });
});

test("trocar de endereço a cada tentativa não livra a conta do bloqueio por e-mail", async () => {
  const de = (ip) => new Request("https://platform.test/api/auth/session", { method: "POST", headers: { "x-forwarded-for": ip } });
  for (let i = 0; i < 20; i += 1) {
    await assert.rejects(auth.signIn(de(`10.0.0.${i}`), "alvo@example.test", "errada"), (erro) => erro.status === 401);
  }
  await assert.rejects(auth.signIn(de("10.0.9.9"), "alvo@example.test", "errada"), (erro) => erro.status === 429 && erro.code === "sign_in_locked");
  // Outra conta, vinda do mesmo endereço novo, continua podendo tentar.
  await assert.rejects(auth.signIn(de("10.0.9.9"), "outra@example.test", "errada"), (erro) => erro.status === 401);
});

test("ninguém define a senha de um e-mail que já participa de outra empresa", async () => {
  h.member("vizinho", orgB, "Vizinho da B", "admin");
  const pedido = await contasRoute.POST(h.request("owner", "/api/members/contas", { method: "POST", json: {
    name: "Vizinho", email: "vizinho@example.test", password: "SenhaForte123", role: "member", permissions: { tasks: { view: true, edit: true } },
  } }));
  assert.equal(pedido.status, 409);
  assert.equal((await pedido.json()).code, "account_exists");
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM user_credentials WHERE email = 'vizinho@example.test'").get().n, 0);
  assert.equal(h.db.sqlite.prepare("SELECT COUNT(*) AS n FROM members WHERE lower(email) = 'vizinho@example.test' AND organization_id = ?").get(orgA).n, 0);
});

function cobranca(status) {
  h.db.sqlite.prepare(`INSERT INTO financial_charge_requests (id, organization_id, project_id, idempotency_key, description, amount_cents, due_date, status, external_charge_id)
    VALUES ('c1', ?, 'p-a', 'chave-1', 'Parcela 1', 10000, '2026-12-20', ?, 'ext-1')`).run(orgA, status);
}
function evento(id, tipo, estado = "received") {
  h.db.sqlite.prepare("INSERT INTO integration_events (id, organization_id, provider, event_type, payload, status) VALUES (?, ?, 'drap', ?, ?, ?)")
    .run(id, orgA, tipo, JSON.stringify({ data: { cobranca: { id: "ext-1" } } }), estado);
}
const situacao = () => h.db.sqlite.prepare("SELECT status FROM financial_charge_requests WHERE id = 'c1'").get().status;

test("evento de criação que chega depois do pagamento não desfaz o pagamento", async () => {
  cobranca("pending");
  evento("e-paga", "cobranca.paga");
  evento("e-criada", "cobranca.criada");
  assert.equal((await eventos.processDrapEvent(h.db, "e-paga", orgA)).status, "processed");
  assert.equal(situacao(), "paid");
  assert.equal((await eventos.processDrapEvent(h.db, "e-criada", orgA)).status, "ignored");
  assert.equal(situacao(), "paid");
  assert.equal(h.db.sqlite.prepare("SELECT error FROM integration_events WHERE id = 'e-criada'").get().error, "stale_event");
});

test("na ordem certa, criada e depois paga seguem valendo", async () => {
  cobranca("pending");
  evento("e1", "cobranca.criada");
  evento("e2", "cobranca.paga");
  await eventos.processDrapEvent(h.db, "e1", orgA);
  assert.equal(situacao(), "created");
  await eventos.processDrapEvent(h.db, "e2", orgA);
  assert.equal(situacao(), "paid");
});

test("só evento com falha pode ser reprocessado, e nunca o de outra empresa", async () => {
  cobranca("paid");
  evento("ja-aplicado", "cobranca.criada", "processed");
  evento("falhou", "cobranca.paga", "failed");
  const reprocessar = (eventId, user = "owner", org = orgA) => eventosRoute.POST(h.request(user, "/api/integrations/drap/events", { method: "POST", json: { eventId }, org }));
  const recusado = await reprocessar("ja-aplicado");
  assert.equal(recusado.status, 409);
  assert.equal(situacao(), "paid");
  assert.equal((await reprocessar("falhou", "owner-b", orgB)).status, 409, "evento da empresa A não existe para a B");
  const aceito = await reprocessar("falhou");
  assert.equal(aceito.status, 200);
  assert.equal((await aceito.json()).status, "processed");
});

test("NFS-e: só recusa 4xx vira falha definitiva; 408, 429 e 5xx ficam como não confirmada", async () => {
  const fonte = await readFile(`${root}/app/api/integrations/drap/nfse/route.ts`, "utf8");
  assert.match(fonte, /causa\.status >= 400 && causa\.status < 500 && causa\.status !== 408 && causa\.status !== 429/);
  assert.match(fonte, /recusa \? "failed" : "unknown"/);
});

test("a rota pública de saúde não devolve pedaço do segredo mal configurado", async () => {
  const fonte = await readFile(`${root}/app/api/health/route.ts`, "utf8");
  assert.doesNotMatch(fonte, /partes\[\d\]\?\.slice/);
});
