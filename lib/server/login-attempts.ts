// Contagem de tentativas de login, atômica.
//
// Antes cada entrada lia a contagem, somava em memória e gravava de volta: pedidos em
// paralelo liam todos o mesmo número e passavam do limite. Aqui o incremento e o bloqueio
// acontecem num único comando, com os valores que estão no banco naquele instante.

type Banco = Pick<D1Database, "prepare">;

export async function loginBloqueado(db: Banco, chave: string, agora = Date.now()): Promise<boolean> {
  const linha = await db.prepare("SELECT locked_until FROM superadmin_login_attempts WHERE fingerprint = ?1")
    .bind(chave).first<{ locked_until: number }>();
  return Boolean(linha && linha.locked_until > agora);
}

export async function registrarFalhaDeLogin(db: Banco, chave: string, limite: number, janelaMs: number, agora = Date.now()): Promise<void> {
  await db.prepare(
    `INSERT INTO superadmin_login_attempts (fingerprint, failed_count, window_started_at, locked_until, updated_at)
     VALUES (?1, 1, ?2, 0, ?2)
     ON CONFLICT(fingerprint) DO UPDATE SET
       failed_count = CASE WHEN ?2 - window_started_at < ?3 THEN failed_count + 1 ELSE 1 END,
       window_started_at = CASE WHEN ?2 - window_started_at < ?3 THEN window_started_at ELSE ?2 END,
       locked_until = CASE WHEN (CASE WHEN ?2 - window_started_at < ?3 THEN failed_count + 1 ELSE 1 END) >= ?4 THEN ?2 + ?3 ELSE 0 END,
       updated_at = ?2`,
  ).bind(chave, agora, janelaMs, limite).run();
}

export async function limparFalhasDeLogin(db: Banco, ...chaves: string[]): Promise<void> {
  for (const chave of chaves) await db.prepare("DELETE FROM superadmin_login_attempts WHERE fingerprint = ?1").bind(chave).run();
}
