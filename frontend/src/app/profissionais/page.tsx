import ResourceList from "@/components/resource-list";

export default function ProfissionaisPage() {
  return (
    <ResourceList
      title="Profissionais"
      endpoint="profissionais"
      fields={[
        { label: "Nome", key: "nome" },
        { label: "Especialidade", key: "especialidade" },
        { label: "Contato", key: "contato" },
      ]}
    />
  );
}
