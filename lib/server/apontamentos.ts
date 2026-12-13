import { isPlatformSuperAdmin, type OrganizationContext } from "@/lib/server/backend";

// Quem lê a Equipe vê as horas de todos; quem edita a Equipe aponta e apaga por outros.
export const veTodosOsApontamentos = (context: OrganizationContext) => isPlatformSuperAdmin(context) || Boolean(context.member.permissions.team?.view);
export const apontaPorOutros = (context: OrganizationContext) => isPlatformSuperAdmin(context) || Boolean(context.member.permissions.team?.edit);
