"use client";
import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import type { ProdutoResumido } from "./comum";

export function OpcoesProduto({
  label,
  products,
  selected,
  onChange,
  children,
}: {
  label: string;
  products: ProdutoResumido[];
  selected: string;
  onChange: (id: string) => void;
  children: ReactNode;
}) {
  const [q, setQ] = useState("");
  const found = products.filter((p) => (p.name + " " + p.code).toLowerCase().includes(q.trim().toLowerCase()));
  const displayed = found.slice(0, 60);
  const current = products.find((p) => p.id === selected);
  if (current && !displayed.includes(current)) displayed.unshift(current);
  return (
    <div className="min-w-0 space-y-1">
      {products.length > 60 && (
        <Input
          type="search"
          aria-label={"Buscar " + label}
          placeholder="Filtrar por nome ou código"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      )}
      <NativeSelect
        aria-label={label}
        className="w-full"
        value={selected}
        onChange={(e) => {
          onChange(e.target.value);
          setQ("");
        }}
      >
        {children}
        {displayed.map((p) => (
          <option key={p.id} value={p.id}>
            {p.code ? p.code + " · " : ""}
            {p.name} · {p.unit}
          </option>
        ))}
      </NativeSelect>
      {products.length > 60 && (
        <small>
          {found.length > 60
            ? "Mostrando os primeiros 60 de " + found.length + ". Refine a busca."
            : found.length + " produto(s)"}
        </small>
      )}
    </div>
  );
}
