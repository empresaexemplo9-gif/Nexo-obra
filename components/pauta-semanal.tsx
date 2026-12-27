"use client";

import { useState } from "react";
import { toast } from "sonner";
import { useLiveResource } from "@/hooks/use-live-resource";
import { blocos, type Semana } from "@/lib/semana";
import type { PortalAccess } from "@/lib/portal";
import { PublishDialog } from "@/components/portal-manager";
import { DiaryRecord } from "@/components/diary-workspace";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

const dia = (d: string | null) => (d ? d.split("-").reverse().join("/") : "Sem data");
function texto(data: Semana) {
  return [
    data.project + " · Pauta interna de " + dia(data.from) + " a " + dia(data.today),
    ...data.gaps,
    ...blocos.flatMap((b) => {
      const items = data.rows.filter((r) => r.group === b);
      return items.length
        ? [
            "\n" + b,
            ...items.map((r) => `• ${dia(r.date)} · ${r.title} · ${r.responsible} · ${r.action} [${r.source} ${r.id}]`),
          ]
        : [];
    }),
  ].join("\n");
}
function imprimir(data: Semana) {
  const w = window.open("", "_blank");
  if (!w) return toast.error("Permita a abertura da janela de impressão.");
  w.opener = null;
  w.document.title = "Pauta interna · " + data.project;
  w.document.body.style.cssText =
    "white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.6 system-ui;margin:2rem;color:#173134";
  w.document.body.textContent = texto(data);
  w.print();
}

function Cliente({ projectId, data }: { projectId: string; data: Semana }) {
  const dest = useLiveResource<{ accesses: PortalAccess[] }>("/api/portal-management/access", 0);
  const [accessId, setAccessId] = useState("");
  const [preview, setPreview] = useState(false);
  const [body, setBody] = useState("");
  const contacts = (dest.data?.accesses ?? []).filter((a) => a.projectId === projectId && a.status !== "revoked");
  const access = contacts.find((a) => a.id === accessId);
  return (
    <section className="space-y-3 rounded-xl border bg-white p-5 text-sm">
      <h3 className="text-base font-semibold">Atualização para o cliente</h3>
      <p>
        Escolha os avanços que pode compartilhar. A pauta interna fica fora desta mensagem. Você poderá revisar o texto
        e escolher fotos de um registro antes de publicar.
      </p>
      {data.rows
        .filter((r) => r.clientText)
        .map((r) => (
          <button
            key={r.id}
            className="block text-left underline"
            type="button"
            onClick={() => setBody((t) => (t ? t + "\n" : "") + r.clientText)}
          >
            + {r.clientText}
          </button>
        ))}
      <Textarea
        rows={6}
        aria-label="Texto para o cliente"
        placeholder="Descreva os avanços e as próximas decisões para este cliente."
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={10000}
      />
      {dest.error ? (
        <p role="alert">{dest.error}</p>
      ) : contacts.length ? (
        <select
          aria-label="Destinatário"
          className="block min-h-10 w-full rounded-md border bg-white px-2"
          value={accessId}
          onChange={(e) => setAccessId(e.target.value)}
        >
          <option value="">Selecione o acesso ao portal</option>
          {contacts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.email}
            </option>
          ))}
        </select>
      ) : (
        <p>{dest.loading ? "Carregando…" : "Crie um acesso na aba Portal do cliente para publicar."}</p>
      )}
      <Button disabled={!access || body.trim().length < 3 || body.length > 10000} onClick={() => setPreview(true)}>
        Revisar no portal
      </Button>
      {access && preview && (
        <PublishDialog
          access={access}
          initial={{ title: "Semana de " + dia(data.from) + " a " + dia(data.today), body }}
          canReadDiary={data.canReadDiary}
          onClose={() => setPreview(false)}
          onSaved={() => {
            setPreview(false);
            setBody("");
            setAccessId("");
            toast.success("Atualização publicada no portal.");
          }}
        />
      )}
    </section>
  );
}

export function PautaSemanal({ projectId }: { projectId: string }) {
  const { data, error, refresh } = useLiveResource<Semana>(`/api/projects/${projectId}/semana`, 0);
  const [entry, setEntry] = useState("");
  if (error)
    return (
      <p role="alert">
        {error}{" "}
        <Button variant="outline" onClick={() => refresh()}>
          Tentar novamente
        </Button>
      </p>
    );
  if (!data) return <p>Reunindo registros da obra…</p>;
  return (
    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]">
      <section className="min-w-0 space-y-5 rounded-xl border bg-white p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">
              Pauta interna · {dia(data.from)} a {dia(data.today)}
            </h2>
            <p>Próximos prazos até {dia(data.next)} · Fontes disponíveis para seu acesso</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => refresh()}>
              Atualizar
            </Button>
            <Button variant="outline" size="sm" onClick={() => imprimir(data)}>
              Imprimir
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(texto(data));
                  toast.success("Pauta interna copiada");
                } catch {
                  toast.error("Não foi possível copiar. Use Imprimir.");
                }
              }}
            >
              Copiar pauta
            </Button>
          </div>
        </div>
        {data.gaps.map((g) => (
          <p key={g} className="rounded-md bg-amber-50 p-2 text-amber-900">
            {g}
          </p>
        ))}
        {!data.rows.length && <p>Nenhum evento ou pendência nas fontes disponíveis.</p>}
        {blocos.map((b) => {
          const items = data.rows.filter((r) => r.group === b);
          return (
            items.length > 0 && (
              <div key={b}>
                <h3 className="border-b pb-2 font-semibold">
                  {b} · {items.length}
                </h3>
                {items.map((r) => (
                  <details key={r.source + r.id + r.action} className="border-b py-3">
                    <summary className="cursor-pointer break-words">
                      <span className="font-medium">{r.title}</span>
                      <span className="mt-1 block text-drap-600">
                        {r.source} · {dia(r.date)} · {r.responsible || "Sem responsável"} · {r.action}
                      </span>
                    </summary>
                    <div className="mt-3 space-y-2 rounded-md bg-drap-50 p-3">
                      <p className="whitespace-pre-wrap break-words">{r.description}</p>
                      <p className="break-all text-xs">
                        {r.source} · {r.id}
                      </p>
                      {r.entryId && (
                        <Button variant="outline" size="sm" onClick={() => setEntry(r.entryId!)}>
                          Abrir registro e fotos
                        </Button>
                      )}
                      {r.source === "Compra" && (
                        <a
                          className="underline"
                          href={`/?module=purchases&pedido=${encodeURIComponent(r.id)}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Abrir pedido
                        </a>
                      )}
                    </div>
                  </details>
                ))}
              </div>
            )
          );
        })}
      </section>
      {data.canPublish && <Cliente projectId={projectId} data={data} />}
      {entry && (
        <DiaryRecord
          id={entry}
          canEdit={false}
          onClose={() => setEntry("")}
          onEdit={() => {}}
          onChanged={() => refresh()}
        />
      )}
    </div>
  );
}
