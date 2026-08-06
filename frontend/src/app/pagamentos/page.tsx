import ResourceList from "@/components/resource-list";

export default function PagamentosPage() {
  return (
    <ResourceList
      title="Pagamentos"
      endpoint="pagamentos"
      fields={[
        { label: "Agendamento", key: "agendamento" },
        { label: "Valor", key: "valor" },
        { label: "Método", key: "metodo" },
      ]}
    />
  );
}
