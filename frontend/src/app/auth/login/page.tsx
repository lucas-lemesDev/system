export default function LoginPage() {
  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
      <h1 className="text-2xl font-semibold">Autenticação</h1>
      <p className="mt-3 text-sm text-slate-600">
        Página para login e logout com JWT. A integração com o endpoint POST /auth/login será feita no backend.
      </p>
      <div className="mt-6 rounded-2xl bg-slate-50 p-4 text-sm text-slate-700">
        <p className="font-medium">Fluxo previsto</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Enviar email e senha para /auth/login</li>
          <li>Armazenar o token JWT no cliente</li>
          <li>Usar o token nas próximas chamadas autenticadas</li>
        </ul>
      </div>
    </section>
  );
}
