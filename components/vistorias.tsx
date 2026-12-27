"use client";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { classificar, situacoes, type ListaVistorias, type RegistroVistoria } from "@/lib/vistorias";
import type { DiaryDetail } from "@/lib/diary";
import { toast } from "sonner";

function imprimir(d: DiaryDetail, list: RegistroVistoria[]) {
  const w = window.open("", "_blank");
  if (!w) {
    toast.error("Permita a abertura da janela de impressão.");
    return;
  }
  w.opener = null;
  const doc = w.document;
  doc.title = "Vistorias · " + d.entry.projectName;
  doc.documentElement.lang = "pt-BR";
  doc.body.style.cssText =
    "font:15px/1.45 system-ui;margin:2rem auto;padding:1rem;max-width:760px;color:#143632;white-space:pre-wrap;overflow-wrap:anywhere;";
  const node = (tag: string, value: string) => {
    const n = doc.createElement(tag);
    n.textContent = value;
    doc.body.appendChild(n);
    return n;
  };
  const jobs: Promise<void>[] = [];
  function foto(id: string | null) {
    const p = d.photos.find((p) => p.id === id);
    if (!p) return;
    const img = doc.createElement("img");
    img.style.cssText = "max-width:100%;max-height:260px";
    img.alt = p.caption || p.name;
    img.src = new URL(p.url, window.location.origin).href;
    doc.body.appendChild(img);
    jobs.push(
      img.decode().catch(() => {
        img.replaceWith("Falha ao carregar a foto · " + p.name);
      }),
    );
    node("small", "\n" + (p.caption || p.name) + " · " + p.uploadedByName);
  }
  node("h1", doc.title);
  node(
    "p",
    "Registro de campo · A classificação compara os dados informados. A conclusão técnica cabe ao profissional responsável.",
  );
  for (const row of list) {
    const f = row.record;
    node("hr", "");
    node("h2", f.room + " · " + f.subject);
    node(
      "p",
      `Diário de ${f.date} · revisão ${f.revision} · ${row.author_name}\n${situacoes[f.status]} · ${row.closed_at ? "Encerrada" : "Aberta"}\nMedido ${f.measured ?? "—"} ${f.unit} · Esperado ${f.expected ?? "—"} ± ${f.tolerance} ${f.unit}\nReferência ${f.reference || "—"} · Prancha ou página ${f.page || "—"}\n${f.note}\nResponsável ${f.responsible || "—"} · Prazo ${f.due || "—"}`,
    );
    foto(f.photoId);
    if (row.resolution) {
      node("h3", "Revisão · " + row.resolution.reviewer + " · " + row.closed_at?.slice(0, 10));
      node("p", row.resolution.measured + " " + f.unit + " · " + row.resolution.opinion);
      foto(row.resolution.photoId);
    }
  }
  void Promise.all(jobs).then(() => {
    if (!w.closed) w.print();
  });
}

const selectClass = "block min-h-10 w-full rounded-md border bg-white px-2";
const numberOrNull = (s: string) => (s === "" ? null : Number(s));
export function Vistorias({ detail, canEdit }: { detail: DiaryDetail; canEdit: boolean }) {
  const url = `/api/diary/${detail.entry.id}/vistorias`;
  const [data, setData] = useState<ListaVistorias>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({
    measured: "",
    expected: "",
    tolerance: "0",
    reference: "",
    page: "",
    photoId: "",
    memberId: "",
  });
  const [id, setId] = useState(() => crypto.randomUUID());
  const values = {
    ...draft,
    measured: numberOrNull(draft.measured),
    expected: numberOrNull(draft.expected),
    tolerance: Number(draft.tolerance),
    photoId: draft.photoId || null,
  };
  const status = classificar(values);
  useEffect(() => {
    let live = true;
    fetch(url, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || "Falha ao abrir vistorias.");
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [url, version]);
  async function submit(e: FormEvent<HTMLFormElement>, record?: RegistroVistoria) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (k: string) => String(form.get(k) ?? "");
    const payload = record
      ? { id: record.id, photoId: get("newPhoto"), measured: Number(get("reading")), opinion: get("opinion") }
      : {
          ...values,
          id,
          revision: detail.entry.revision,
          room: get("room"),
          subject: get("subject"),
          unit: get("unit"),
          note: get("note"),
          responsible: get("responsible"),
          memberId: status === "ok" ? null : draft.memberId || null,
          due: get("due") || null,
        };
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url, {
        method: record ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Revise os dados.");
      if (!record) {
        setOpen(false);
        setId(crypto.randomUUID());
        setDraft({ measured: "", expected: "", tolerance: "0", reference: "", page: "", photoId: "", memberId: "" });
      }
      setVersion((v) => v + 1);
      toast.success(record ? "Revisão registrada" : "Vistoria registrada");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const photoOptions = (except?: string | null) =>
    detail.photos
      .filter((p) => p.id !== except)
      .map((p, i) => (
        <option key={p.id} value={p.id}>
          {i + 1} · {p.caption || p.name}
        </option>
      ));
  const photoLink = (id: string | null) => {
    const p = detail.photos.find((p) => p.id === id);
    return p ? (
      <a className="underline" href={p.url} target="_blank" rel="noreferrer">
        {p.caption || p.name}
      </a>
    ) : (
      "Sem foto"
    );
  };
  return (
    <section className="grid gap-3 rounded-lg border p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mr-auto text-base font-semibold">Vistorias de campo</h3>
        {data && data.list.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => imprimir(detail, data.list)}>
            Imprimir relatório
          </Button>
        )}
        {canEdit && data && (
          <Button size="sm" variant="outline" onClick={() => setOpen(!open)}>
            {open ? "Cancelar" : "Nova vistoria"}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      {open && (
        <form onSubmit={(e) => submit(e)} className="grid gap-3 sm:grid-cols-2">
          <label>
            Ambiente
            <Input name="room" maxLength={120} required />
          </label>
          <label>
            O que foi verificado?
            <Input name="subject" maxLength={200} required />
          </label>
          {(["measured", "expected", "tolerance"] as const).map((k) => (
            <label key={k}>
              {{ measured: "Medido", expected: "Previsto", tolerance: "Tolerância (±)" }[k]}
              <Input
                type="number"
                step="any"
                required={k === "tolerance"}
                min={k === "tolerance" ? 0 : undefined}
                value={draft[k]}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
              />
            </label>
          ))}
          <label>
            Unidade
            <Input name="unit" defaultValue="cm" maxLength={20} required />
          </label>
          <label>
            Referência de projeto
            <Input
              value={draft.reference}
              maxLength={240}
              onChange={(e) => setDraft({ ...draft, reference: e.target.value })}
            />
          </label>
          <label>
            Página ou prancha
            <Input value={draft.page} maxLength={60} onChange={(e) => setDraft({ ...draft, page: e.target.value })} />
          </label>
          <label className="sm:col-span-2">
            Foto deste registro
            <select
              className={selectClass}
              value={draft.photoId}
              onChange={(e) => setDraft({ ...draft, photoId: e.target.value })}
            >
              <option value="">Sem foto · anexe na seção Fotos abaixo</option>
              {photoOptions()}
            </select>
          </label>
          <label className="sm:col-span-2">
            Observações
            <Textarea name="note" maxLength={2000} />
          </label>
          <p className="sm:col-span-2">
            <strong>{situacoes[status]}</strong> ·{" "}
            {status === "unknown"
              ? "Complete a medição, a foto e a referência com página."
              : "Confira a medida e a tolerância. A conclusão técnica cabe ao responsável."}
          </p>
          {status !== "ok" && (
            <>
              {data?.canTask && (
                <label className="sm:col-span-2">
                  Encaminhamento
                  <select
                    className={selectClass}
                    value={draft.memberId}
                    onChange={(e) => setDraft({ ...draft, memberId: e.target.value })}
                  >
                    <option value="">Acompanhar no Diário</option>
                    {data.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        Criar tarefa para {m.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!draft.memberId && (
                <label>
                  Responsável
                  <Input name="responsible" maxLength={120} required />
                </label>
              )}
              <label>
                Prazo
                <Input name="due" type="date" required />
              </label>
            </>
          )}
          <Button type="submit" disabled={busy} className="sm:col-span-2">
            Confirmar vistoria{draft.memberId && status !== "ok" ? " e criar tarefa" : ""}
          </Button>
        </form>
      )}
      {data?.list.map((row) => {
        const f = row.record;
        return (
          <details key={row.id} className="border-t pt-2">
            <summary className="cursor-pointer font-semibold">
              {f.room} · {f.subject} · {situacoes[f.status]} · {row.closed_at ? "Encerrada" : "Aberta"}
            </summary>
            <p>
              {f.date} · Rev. {f.revision} · {row.author_name} · {photoLink(f.photoId)}
            </p>
            <p>
              Medido {f.measured ?? "—"} {f.unit} · Previsto {f.expected ?? "—"} ± {f.tolerance} {f.unit} ·{" "}
              {f.reference || "Sem referência"} · {f.page || "Sem página"}
            </p>
            <p>{f.note}</p>
            {f.responsible && (
              <p>
                {f.responsible} · {f.due} {row.task_id && "· Tarefa vinculada"}
              </p>
            )}
            {row.resolution && (
              <p className="mt-2">
                Revisão de {row.resolution.reviewer} · {row.closed_at?.slice(0, 10)} · {row.resolution.measured}{" "}
                {f.unit} · {row.resolution.opinion} · {photoLink(row.resolution.photoId)}
              </p>
            )}
            {!row.closed_at && canEdit && (
              <form className="mt-3 grid gap-2" onSubmit={(e) => submit(e, row)}>
                <label>
                  Evidência da revisão
                  <select className={selectClass} name="newPhoto" required>
                    <option value="">Anexe uma nova foto em Fotos</option>
                    {photoOptions(f.photoId)}
                  </select>
                </label>
                <label>
                  Nova medição ({f.unit})<Input name="reading" type="number" step="any" required />
                </label>
                <label>
                  Parecer do responsável
                  <Textarea name="opinion" required minLength={5} maxLength={2000} />
                </label>
                <Button disabled={busy} type="submit">
                  Encerrar após revisão{row.task_id ? " e concluir tarefa" : ""}
                </Button>
              </form>
            )}
          </details>
        );
      })}
    </section>
  );
}
