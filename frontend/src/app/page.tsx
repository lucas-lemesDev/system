"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import api from "@/lib/api";

type ApiStatus = {
  message: string;
  endpoint: string;
};

const modules = [
  { href: "/profissionais", label: "Profissionais" },
  { href: "/servicos", label: "Serviços" },
  { href: "/salas", label: "Salas" },
  { href: "/pacientes", label: "Pacientes" },
  { href: "/agendamentos", label: "Agendamentos" },
  { href: "/pagamentos", label: "Pagamentos" },
];

export default function Home() {
  const [status, setStatus] = useState("Conectando à API...");
  const [details, setDetails] = useState<ApiStatus | null>(null);

  const loadData = async () => {
    setStatus("Consultando a API...");

    try {
      const response = await api.get("/");
      setDetails({
        message: response.data?.message ?? "Conexão estabelecida com a API Django.",
        endpoint: api.defaults.baseURL ?? "http://localhost:8000/api",
      });
      setStatus("Conectado");
    } catch {
      setDetails({
        message: "Ainda não há um endpoint disponível no backend Django.",
        endpoint: api.defaults.baseURL ?? "http://localhost:8000/api",
      });
      setStatus("Aguardando backend");
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  return (
    <div className="space-y-6">
      <section className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-600">
          Next.js + Tailwind + Axios
        </p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight">
          Sistema de gestão clínica
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-slate-600">
          A interface já está preparada para consumir sua API Django com uma
          configuração centralizada de requisições HTTP.
        </p>
      </section>

      <section className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
          <h2 className="text-xl font-semibold">Status da integração</h2>
          <p className="mt-3 text-sm font-medium text-cyan-700">{status}</p>
          {details && (
            <div className="mt-6 rounded-2xl bg-slate-50 p-4 text-sm text-slate-700">
              <p className="font-medium">{details.message}</p>
              <p className="mt-2">Endpoint: {details.endpoint}</p>
            </div>
          )}
          <button
            onClick={loadData}
            className="mt-6 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-slate-700"
          >
            Testar conexão
          </button>
        </div>

        <div className="rounded-3xl border border-slate-200 bg-slate-900 p-8 text-white shadow-sm">
          <h2 className="text-xl font-semibold">Módulos</h2>
          <div className="mt-4 grid gap-2">
            {modules.map((module) => (
              <Link
                key={module.href}
                href={module.href}
                className="rounded-2xl border border-white/10 px-3 py-2 text-sm text-slate-200 transition hover:bg-white/10"
              >
                {module.label}
              </Link>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
