import ResourceList from "@/components/resource-list";

export default function AgendamentosPage() {
  return (
    <ResourceList
      title="Agendamentos"
      endpoint="agendamentos"
      fields={[
        { label: "Paciente", key: "paciente" },
        { label: "Profissional", key: "profissional" },
        { label: "Status", key: "status" },
        { label: "Início", key: "data_hora_inicio" },
      ]}
    />
  );
}
