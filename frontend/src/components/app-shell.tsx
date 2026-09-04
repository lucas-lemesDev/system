import type { ReactNode } from "react";
import Link from "next/link";

const navigation = [
  { href: "/", label: "Dashboard" },
  { href: "/auth/login", label: "Autenticação" },
  { href: "/profissionais", label: "Profissionais" },
  { href: "/servicos", label: "Serviços" },
  { href: "/salas", label: "Salas" },
  { href: "/pacientes", label: "Pacientes" },
  { href: "/agendamentos", label: "Agendamentos" },
  { href: "/pagamentos", label: "Pagamentos" },
  { href: "/relatorios/financeiro", label: "Relatórios" },
];

export default function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 p-6 lg:flex-row">
        <aside className="w-full rounded-3xl border border-slate-200 bg-white p-6 shadow-sm lg:w-72">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.25em] text-cyan-600">
              Sistema Clínico
            </p>
            <h2 className="mt-2 text-xl font-semibold">Gestão clínica</h2>
            <p className="mt-2 text-sm text-slate-600">
              Painel administrativo com módulos prontos para integrar com o backend Django.
            </p>
          </div>

          <nav className="mt-6 space-y-2">
            {navigation.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="flex items-center rounded-2xl px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-950"
              >
                {item.label}
              </Link>
            ))}
          </nav>
        </aside>

        <main className="flex-1">{children}</main>
      </div>
    </div>
  );
}
