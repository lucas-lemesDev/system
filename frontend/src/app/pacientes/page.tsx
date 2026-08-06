import ResourceList from "@/components/resource-list";

export default function PacientesPage() {
  return (
    <ResourceList
      title="Pacientes"
      endpoint="pacientes"
      fields={[
        { label: "Nome", key: "nome" },
        { label: "Telefone", key: "telefone" },
      ]}
    />
  );
}
