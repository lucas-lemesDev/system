"use client";

import { useEffect, useState } from "react";
import api from "@/lib/api";

interface Field {
  label: string;
  key: string;
}

interface ResourceListProps {
  title: string;
  endpoint: string;
  fields: Field[];
}

export default function ResourceList({ title, endpoint, fields }: ResourceListProps) {
  const [data, setData] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        setError(null);
        const response = await api.get(`/${endpoint}/`);
        const results = Array.isArray(response.data)
          ? response.data
          : response.data?.results ?? [];
        setData(results);
      } catch {
        setError("Erro ao carregar dados. Verifique se o backend está rodando.");
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [endpoint]);

  return (
    <section className="rounded-3xl border border-slate-200 bg-white p-8 shadow-sm">
      <h1 className="text-2xl font-semibold">{title}</h1>

      {loading && (
        <p className="mt-4 text-sm text-slate-500">Carregando...</p>
      )}

      {error && (
        <div className="mt-4 rounded-2xl bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {!loading && !error && data.length === 0 && (
        <p className="mt-4 text-sm text-slate-500">
          Nenhum registro encontrado.
        </p>
      )}

      {!loading && !error && data.length > 0 && (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200">
                {fields.map((field) => (
                  <th
                    key={field.key}
                    className="pb-3 pr-4 font-semibold text-slate-700"
                  >
                    {field.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((item, index) => (
                <tr
                  key={(item.id as string) ?? index}
                  className="border-b border-slate-100 last:border-0"
                >
                  {fields.map((field) => (
                    <td key={field.key} className="py-3 pr-4 text-slate-600">
                      {String(item[field.key] ?? "—")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
